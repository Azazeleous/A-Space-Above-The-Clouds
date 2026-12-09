import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';

interface VerifiedOperator {
  uid: string;
  email: string;
  displayName: string;
}

interface MinerJob {
  id: string;
  ownerUid: string;
  operation: 'mainnet_template_audit';
  network: 'main';
  status: 'queued' | 'running' | 'completed' | 'failed';
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  nodeId: string | null;
  result: Record<string, unknown> | null;
}

interface MinerHeartbeat {
  nodeId: string;
  platform: string;
  pythonVersion: string;
  agentVersion: string;
  receivedAt: string;
}

const jobs = new Map<string, MinerJob>();
const replayNonces = new Map<string, number>();
let heartbeat: MinerHeartbeat | null = null;
let lastNodeError: string | null = null;
let firebaseApiKeyCache: string | null = null;

function loadFirebaseApiKey(rootDir: string): string {
  if (firebaseApiKeyCache !== null) return firebaseApiKeyCache;
  try {
    const config = JSON.parse(
      fs.readFileSync(path.resolve(rootDir, 'firebase-applet-config.json'), 'utf-8')
    ) as { apiKey?: string };
    firebaseApiKeyCache = config.apiKey || '';
  } catch {
    firebaseApiKeyCache = '';
  }
  return firebaseApiKeyCache;
}

async function verifyFirebaseBearer(
  req: Request,
  firebaseApiKey: string
): Promise<VerifiedOperator | null> {
  const auth = req.header('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const idToken = auth.slice(7).trim();
  if (!idToken || idToken.length > 6000 || !firebaseApiKey) return null;

  try {
    const response = await fetch(
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' +
        encodeURIComponent(firebaseApiKey),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
    };
    const user = payload.users?.[0];
    if (!user?.localId || !user.email) return null;
    return {
      uid: user.localId,
      email: user.email,
      displayName: user.displayName || user.email,
    };
  } catch {
    return null;
  }
}

function operatorAllowed(user: VerifiedOperator): boolean {
  const emails = (process.env.MINER_OPERATOR_EMAILS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const uids = (process.env.MINER_OPERATOR_UIDS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (emails.length === 0 && uids.length === 0) return false;
  return emails.includes(user.email.toLowerCase()) || uids.includes(user.uid);
}

async function requireOperator(
  req: Request,
  res: Response,
  firebaseApiKey: string
): Promise<VerifiedOperator | null> {
  if (!firebaseApiKey) {
    res.status(503).json({ error: 'Firebase server verification is not configured.' });
    return null;
  }
  const user = await verifyFirebaseBearer(req, firebaseApiKey);
  if (!user) {
    res.status(401).json({ error: 'A valid Google/Firebase sign-in is required.' });
    return null;
  }
  if (!operatorAllowed(user)) {
    res.status(403).json({ error: 'This Firebase identity is not on the miner operator allowlist.' });
    return null;
  }
  return user;
}

function constantTimeHexEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyAgentRequest(req: Request): boolean {
  const secret = process.env.MINER_AGENT_HMAC_SECRET || '';
  if (secret.length < 32) return false;

  const timestampText = req.header('x-miner-timestamp') || '';
  const nonce = req.header('x-miner-nonce') || '';
  const signature = req.header('x-miner-signature') || '';
  const nodeId = req.header('x-miner-node-id') || '';

  if (!/^\d{13}$/.test(timestampText)) return false;
  if (!/^[A-Za-z0-9_-]{16,96}$/.test(nonce)) return false;
  if (!/^[A-Za-z0-9._:-]{3,96}$/.test(nodeId)) return false;

  const timestamp = Number(timestampText);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 120_000) {
    return false;
  }

  const now = Date.now();
  for (const [key, expiresAt] of replayNonces.entries()) {
    if (expiresAt <= now) replayNonces.delete(key);
  }
  const replayKey = nodeId + ':' + nonce;
  if (replayNonces.has(replayKey)) return false;

  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody || Buffer.alloc(0);
  const bodyHash = crypto.createHash('sha256').update(rawBody).digest('hex');
  const canonical = [
    req.method.toUpperCase(),
    req.originalUrl,
    timestampText,
    nonce,
    bodyHash,
  ].join('\n');
  const expected = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
  if (!constantTimeHexEqual(signature, expected)) return false;

  replayNonces.set(replayKey, now + 5 * 60_000);
  if (replayNonces.size > 10_000) {
    const first = replayNonces.keys().next().value;
    if (first) replayNonces.delete(first);
  }
  return true;
}

function requireAgent(req: Request, res: Response): string | null {
  if (!process.env.MINER_AGENT_HMAC_SECRET || process.env.MINER_AGENT_HMAC_SECRET.length < 32) {
    res.status(503).json({ error: 'Miner agent authentication secret is not configured.' });
    return null;
  }
  if (!verifyAgentRequest(req)) {
    res.status(401).json({ error: 'Miner agent request signature is invalid or expired.' });
    return null;
  }
  return req.header('x-miner-node-id') || null;
}

function activeJob(): MinerJob | null {
  return [...jobs.values()].find((job) => job.status === 'queued' || job.status === 'running') || null;
}

function publicJob(job: MinerJob): Record<string, unknown> {
  return {
    id: job.id,
    operation: job.operation,
    network: job.network,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    nodeId: job.nodeId,
    result: job.result,
  };
}

export function registerBitcoinMinerRoutes(app: Express, rootDir: string) {
  const firebaseApiKey = loadFirebaseApiKey(rootDir);

  app.get('/api/miner/status', async (req: Request, res: Response) => {
    const operator = await requireOperator(req, res, firebaseApiKey);
    if (!operator) return;

    const currentHeartbeat =
      heartbeat && Date.now() - Date.parse(heartbeat.receivedAt) < 90_000
        ? heartbeat
        : null;
    const recentJobs = [...jobs.values()]
      .filter((job) => job.ownerUid === operator.uid)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 10)
      .map(publicJob);
    const currentJob = activeJob();

    res.json({
      service: 'Nexus Bitcoin Miner Node Bridge',
      controlPlane: 'authenticated',
      operator: { email: operator.email, uid: operator.uid },
      agentConfigured: (process.env.MINER_AGENT_HMAC_SECRET || '').length >= 32,
      agentConnected: Boolean(currentHeartbeat),
      agent: currentHeartbeat,
      activeJob: currentJob ? publicJob(currentJob) : null,
      recentJobs,
      lastNodeError,
      policy: {
        enabled: true,
        allowedOperation: 'mainnet_template_audit',
        network: 'main',
        nonceScanningEnabled: false,
        blockSubmissionEnabled: false,
        walletKeyAccess: false,
      },
    });
  });

  app.post('/api/miner/jobs/mainnet-audit', async (req: Request, res: Response) => {
    const operator = await requireOperator(req, res, firebaseApiKey);
    if (!operator) return;

    if (!process.env.MINER_AGENT_HMAC_SECRET || process.env.MINER_AGENT_HMAC_SECRET.length < 32) {
      res.status(503).json({ error: 'Configure MINER_AGENT_HMAC_SECRET before enrolling a miner node.' });
      return;
    }

    if (!heartbeat || Date.now() - Date.parse(heartbeat.receivedAt) > 90_000) {
      res.status(409).json({ error: 'No authenticated miner-node heartbeat is currently online.' });
      return;
    }

    const current = activeJob();
    if (current) {
      res.status(409).json({ error: 'A miner job is already queued or running.', job: publicJob(current) });
      return;
    }

    const job: MinerJob = {
      id: crypto.randomUUID(),
      ownerUid: operator.uid,
      operation: 'mainnet_template_audit',
      network: 'main',
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      nodeId: null,
      result: null,
    };
    jobs.set(job.id, job);
    if (jobs.size > 500) {
      for (const [id, oldJob] of jobs.entries()) {
        if (oldJob.status === 'completed' || oldJob.status === 'failed') jobs.delete(id);
        if (jobs.size <= 400) break;
      }
    }
    res.status(202).json({ accepted: true, job: publicJob(job) });
  });

  app.get('/api/miner/agent/next-job', (req: Request, res: Response) => {
    const nodeId = requireAgent(req, res);
    if (!nodeId) return;

    const queued = [...jobs.values()]
      .filter((job) => job.status === 'queued')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];

    if (!queued) {
      res.json({ job: null });
      return;
    }

    queued.status = 'running';
    queued.startedAt = new Date().toISOString();
    queued.nodeId = nodeId;
    res.json({
      job: {
        id: queued.id,
        operation: queued.operation,
        network: queued.network,
      },
    });
  });

  app.post('/api/miner/agent/heartbeat', (req: Request, res: Response) => {
    const nodeId = requireAgent(req, res);
    if (!nodeId) return;

    const body = req.body as Record<string, unknown>;
    const platform = String(body.platform || '').slice(0, 80);
    const pythonVersion = String(body.pythonVersion || '').slice(0, 40);
    const agentVersion = String(body.agentVersion || '').slice(0, 40);
    if (!platform || !pythonVersion || !agentVersion) {
      res.status(400).json({ error: 'platform, pythonVersion, and agentVersion are required.' });
      return;
    }

    heartbeat = {
      nodeId,
      platform,
      pythonVersion,
      agentVersion,
      receivedAt: new Date().toISOString(),
    };
    res.json({ accepted: true, receivedAt: heartbeat.receivedAt });
  });

  app.post('/api/miner/agent/result', (req: Request, res: Response) => {
    const nodeId = requireAgent(req, res);
    if (!nodeId) return;

    const body = req.body as {
      jobId?: string;
      success?: boolean;
      audit?: Record<string, unknown>;
      error?: string;
    };
    const job = body.jobId ? jobs.get(body.jobId) : null;
    if (!job || job.status !== 'running' || job.nodeId !== nodeId) {
      res.status(404).json({ error: 'No active job matches this node and job ID.' });
      return;
    }

    const encoded = JSON.stringify(body.audit || {});
    if (encoded.length > 64_000) {
      res.status(413).json({ error: 'Audit report exceeds the 64 KB limit.' });
      return;
    }

    job.status = body.success === true ? 'completed' : 'failed';
    job.completedAt = new Date().toISOString();
    job.result = body.audit ? JSON.parse(encoded) as Record<string, unknown> : {};
    lastNodeError = body.success === true ? null : String(body.error || 'Mainnet audit failed').slice(0, 500);
    res.json({ accepted: true, job: publicJob(job) });
  });
}
