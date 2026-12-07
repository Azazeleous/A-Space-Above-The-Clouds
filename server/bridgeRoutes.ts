import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
  verifiedAt: number;
}

interface VirtualFileEntry {
  id: string;
  ownerUid: string;
  filename: string;
  mimeType: string;
  category: 'bundle' | 'notebook' | 'manifest' | 'extension' | 'doc';
  content: string;
  sizeBytes: number;
  sha256: string;
  publishedAt: string;
}

export interface PairedDeviceRecord {
  uuid: string;
  ownerUid: string;
  ownerEmail: string;
  deviceLabel: string;
  platform: 'android' | 'macos' | 'ios' | 'linux' | 'chromeos';
  lanHost: string;
  adbPort: number;
  pairingPort: number;
  verificationCode: string;
  status: 'pending_consent' | 'approved' | 'revoked';
  createdAt: string;
  consentedAt: string | null;
  lastHeartbeatAt: string | null;
  revokedAt: string | null;
  adbCommands: {
    pair: string;
    connect: string;
    installApk: string;
    mountUrl: string;
  };
}

export interface DeviceAuditEvent {
  id: string;
  ownerUid: string;
  deviceUuid: string;
  action: 'PAIR_REQUESTED' | 'CONSENT_APPROVED' | 'HEARTBEAT' | 'REVOKED' | 'VFS_PUBLISHED' | 'VFS_DELETED';
  actor: string;
  summary: string;
  timestamp: string;
}

const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]{1,120}$/;
const SAFE_HOST_RE = /^[A-Za-z0-9.-]{1,120}$/;
const ALLOWED_MIME_TYPES = new Set([
  'application/json',
  'text/plain',
  'text/markdown',
  'text/html',
  'text/x-python',
  'application/x-ipynb+json',
  'application/javascript',
  'application/xml',
]);
const ALLOWED_CATEGORIES = new Set(['bundle', 'notebook', 'manifest', 'extension', 'doc']);
const ALLOWED_PLATFORMS = new Set(['android', 'macos', 'ios', 'linux', 'chromeos']);

// Short-lived cache of verified Firebase ID tokens (keyed by SHA-256 hash of token, never storing raw token)
const verifiedTokenCache = new Map<string, VerifiedFirebaseUser>();
const virtualFiles = new Map<string, VirtualFileEntry>();
const pairedDevices = new Map<string, PairedDeviceRecord>();
const auditEvents: DeviceAuditEvent[] = [];

function loadFirebaseWebApiKey(rootDir: string): string {
  try {
    const configPath = path.resolve(rootDir, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { apiKey?: string };
    return parsed.apiKey || '';
  } catch {
    return '';
  }
}

async function verifyFirebaseBearer(
  req: Request,
  firebaseApiKey: string
): Promise<VerifiedFirebaseUser | null> {
  const authHeader = req.header('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 6000) return null;

  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && Date.now() - cached.verifiedAt < 4 * 60 * 1000) {
    return cached;
  }

  if (!firebaseApiKey) return null;

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) {
      verifiedTokenCache.delete(tokenHash);
      return null;
    }

    const json = (await lookupRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        displayName?: string;
      }>;
    };

    const user = json.users?.[0];
    if (!user?.localId) return null;

    const verified: VerifiedFirebaseUser = {
      uid: user.localId,
      email: user.email || 'google-user',
      displayName: user.displayName || user.email || 'Google Operator',
      verifiedAt: Date.now(),
    };
    verifiedTokenCache.set(tokenHash, verified);

    // Keep cache bounded
    if (verifiedTokenCache.size > 200) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }
    return verified;
  } catch {
    return null;
  }
}

function recordAudit(event: Omit<DeviceAuditEvent, 'id' | 'timestamp'>) {
  auditEvents.unshift({
    ...event,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  });
  if (auditEvents.length > 250) {
    auditEvents.length = 250;
  }
}

export function registerBridgeRoutes(
  app: Express,
  rootDir: string,
  getAppBaseUrl: (req: Request) => string
) {
  const firebaseApiKey = loadFirebaseWebApiKey(rootDir);

  // ── 1. Sandboxed Virtual Mount (HTTPFS) — strictly in-memory user-published bundles, ZERO host FS access ──
  app.get('/api/vfs/manifest', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to access your sandboxed Virtual Cloud Mount.' });
      return;
    }

    const baseUrl = getAppBaseUrl(req);
    const owned = [...virtualFiles.values()]
      .filter((f) => f.ownerUid === user.uid)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .map((f) => ({
        id: f.id,
        filename: f.filename,
        mimeType: f.mimeType,
        category: f.category,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        publishedAt: f.publishedAt,
        mountUrl: `${baseUrl}/api/vfs/files/${f.id}`,
      }));

    res.json({
      owner: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
      },
      mountRoot: `${baseUrl}/api/vfs/manifest`,
      sandboxMode: 'virtual-memory-only',
      totalFiles: owned.length,
      files: owned,
    });
  });

  app.post('/api/vfs/publish', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to publish files to the Virtual Cloud Mount.' });
      return;
    }

    const { filename, content, mimeType, category } = req.body as {
      filename?: string;
      content?: string;
      mimeType?: string;
      category?: string;
    };

    const cleanName = (filename || '').trim();
    if (!SAFE_FILENAME_RE.test(cleanName)) {
      res.status(400).json({
        error: 'Filename must use only letters, digits, dots, underscores, or hyphens (max 120 chars).',
      });
      return;
    }

    if (typeof content !== 'string' || content.length === 0) {
      res.status(400).json({ error: 'Non-empty file content is required.' });
      return;
    }

    const byteSize = Buffer.byteLength(content, 'utf-8');
    if (byteSize > 2 * 1024 * 1024) {
      res.status(413).json({ error: 'Virtual mount file exceeds 2 MB limit.' });
      return;
    }

    const safeMime =
      mimeType && ALLOWED_MIME_TYPES.has(mimeType) ? mimeType : 'text/plain';
    const safeCategory = (
      category && ALLOWED_CATEGORIES.has(category) ? category : 'bundle'
    ) as VirtualFileEntry['category'];

    // Enforce max 30 virtual files per user
    const userFiles = [...virtualFiles.values()].filter((f) => f.ownerUid === user.uid);
    if (userFiles.length >= 30) {
      const oldest = userFiles.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt))[0];
      if (oldest) virtualFiles.delete(oldest.id);
    }

    const id = crypto.randomUUID();
    const sha256 = crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
    const publishedAt = new Date().toISOString();

    virtualFiles.set(id, {
      id,
      ownerUid: user.uid,
      filename: cleanName,
      mimeType: safeMime,
      category: safeCategory,
      content,
      sizeBytes: byteSize,
      sha256,
      publishedAt,
    });

    recordAudit({
      ownerUid: user.uid,
      deviceUuid: 'vfs-mount',
      action: 'VFS_PUBLISHED',
      actor: user.email,
      summary: `Published ${cleanName} (${byteSize} bytes, sha256:${sha256.slice(0, 12)}) to sandboxed HTTPFS mount.`,
    });

    res.status(201).json({
      id,
      filename: cleanName,
      mimeType: safeMime,
      category: safeCategory,
      sizeBytes: byteSize,
      sha256,
      publishedAt,
      mountUrl: `${getAppBaseUrl(req)}/api/vfs/files/${id}`,
    });
  });

  app.get('/api/vfs/files/:id', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }

    const entry = virtualFiles.get(req.params.id);
    if (!entry || entry.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Virtual file not found.' });
      return;
    }

    res.setHeader('Content-Type', `${entry.mimeType}; charset=utf-8`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.send(entry.content);
  });

  app.delete('/api/vfs/files/:id', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }

    const entry = virtualFiles.get(req.params.id);
    if (!entry || entry.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Virtual file not found.' });
      return;
    }

    virtualFiles.delete(entry.id);
    recordAudit({
      ownerUid: user.uid,
      deviceUuid: 'vfs-mount',
      action: 'VFS_DELETED',
      actor: user.email,
      summary: `Removed ${entry.filename} from sandboxed HTTPFS mount.`,
    });
    res.json({ ok: true, id: entry.id });
  });

  // ── 2. Consent-Gated UUID Device Pairing & Wireless ADB Supervision Bridge ──
  app.get('/api/devices/list', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to inspect paired devices.' });
      return;
    }

    const devices = [...pairedDevices.values()]
      .filter((d) => d.ownerUid === user.uid)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const logs = auditEvents.filter((e) => e.ownerUid === user.uid).slice(0, 40);

    res.json({
      owner: {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
      },
      devices,
      auditLog: logs,
    });
  });

  app.post('/api/devices/pair', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to issue a device pairing UUID.' });
      return;
    }

    const { deviceLabel, platform, lanHost, adbPort, pairingPort } = req.body as {
      deviceLabel?: string;
      platform?: string;
      lanHost?: string;
      adbPort?: number;
      pairingPort?: number;
    };

    const cleanLabel = (deviceLabel || '').trim().slice(0, 60);
    if (cleanLabel.length < 2) {
      res.status(400).json({ error: 'Device label must be at least 2 characters.' });
      return;
    }

    const safePlatform = (
      platform && ALLOWED_PLATFORMS.has(platform) ? platform : 'android'
    ) as PairedDeviceRecord['platform'];

    const cleanHost = (lanHost || '192.168.1.50').trim();
    if (!SAFE_HOST_RE.test(cleanHost)) {
      res.status(400).json({ error: 'Invalid LAN host or IP address format.' });
      return;
    }

    const safeAdbPort =
      typeof adbPort === 'number' && adbPort >= 1024 && adbPort <= 65535
        ? Math.trunc(adbPort)
        : 5555;
    const safePairingPort =
      typeof pairingPort === 'number' && pairingPort >= 1024 && pairingPort <= 65535
        ? Math.trunc(pairingPort)
        : 37411;

    const uuid = crypto.randomUUID();
    const verificationCode = String(crypto.randomInt(100000, 999999));
    const baseUrl = getAppBaseUrl(req);

    const record: PairedDeviceRecord = {
      uuid,
      ownerUid: user.uid,
      ownerEmail: user.email,
      deviceLabel: cleanLabel,
      platform: safePlatform,
      lanHost: cleanHost,
      adbPort: safeAdbPort,
      pairingPort: safePairingPort,
      verificationCode,
      status: 'pending_consent',
      createdAt: new Date().toISOString(),
      consentedAt: null,
      lastHeartbeatAt: null,
      revokedAt: null,
      adbCommands: {
        pair: `adb pair ${cleanHost}:${safePairingPort} ${verificationCode}`,
        connect: `adb connect ${cleanHost}:${safeAdbPort}`,
        installApk: `adb -s ${cleanHost}:${safeAdbPort} install -r NexusStudio-release.apk`,
        mountUrl: `${baseUrl}/api/vfs/manifest`,
      },
    };

    pairedDevices.set(uuid, record);
    recordAudit({
      ownerUid: user.uid,
      deviceUuid: uuid,
      action: 'PAIR_REQUESTED',
      actor: user.email,
      summary: `Issued UUID ${uuid} for ${cleanLabel} (${safePlatform}) awaiting explicit mutual consent.`,
    });

    res.status(201).json({ device: record });
  });

  app.post('/api/devices/:uuid/consent', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }

    const record = pairedDevices.get(req.params.uuid);
    if (!record || record.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Paired device UUID not found.' });
      return;
    }

    if (record.status === 'revoked') {
      res.status(400).json({ error: 'This pairing UUID was revoked. Create a fresh pairing request.' });
      return;
    }

    const { consentConfirmed, verificationCode } = req.body as {
      consentConfirmed?: boolean;
      verificationCode?: string;
    };

    if (!consentConfirmed) {
      res.status(400).json({ error: 'Explicit mutual consent confirmation is required.' });
      return;
    }

    if (String(verificationCode || '').trim() !== record.verificationCode) {
      res.status(400).json({ error: '6-digit verification code does not match.' });
      return;
    }

    record.status = 'approved';
    record.consentedAt = new Date().toISOString();
    record.lastHeartbeatAt = record.consentedAt;

    recordAudit({
      ownerUid: user.uid,
      deviceUuid: record.uuid,
      action: 'CONSENT_APPROVED',
      actor: user.email,
      summary: `Mutual consent verified for ${record.deviceLabel} (${record.uuid.slice(0, 8)}). Supervised wireless bridge active.`,
    });

    res.json({ device: record });
  });

  app.post('/api/devices/:uuid/heartbeat', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }

    const record = pairedDevices.get(req.params.uuid);
    if (!record || record.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Paired device UUID not found.' });
      return;
    }

    if (record.status !== 'approved') {
      res.status(400).json({ error: 'Device must have active mutual consent before sending heartbeats.' });
      return;
    }

    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 140) : 'Supervised check-in';
    record.lastHeartbeatAt = new Date().toISOString();
    recordAudit({
      ownerUid: user.uid,
      deviceUuid: record.uuid,
      action: 'HEARTBEAT',
      actor: user.email,
      summary: `${record.deviceLabel}: ${note}`,
    });

    res.json({ device: record });
  });

  app.post('/api/devices/:uuid/revoke', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }

    const record = pairedDevices.get(req.params.uuid);
    if (!record || record.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Paired device UUID not found.' });
      return;
    }

    record.status = 'revoked';
    record.revokedAt = new Date().toISOString();

    recordAudit({
      ownerUid: user.uid,
      deviceUuid: record.uuid,
      action: 'REVOKED',
      actor: user.email,
      summary: `Revoked pairing UUID for ${record.deviceLabel}.`,
    });

    res.json({ device: record });
  });
}
