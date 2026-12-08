import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  verifiedAt: number;
}

interface ProviderOAuthSession {
  provider: 'onedrive' | 'box';
  ownerUid: string;
  accessToken: string;
  accountName: string;
  accountEmail: string;
  createdAt: number;
}

export interface ExternalMountRecord {
  id: string;
  ownerUid: string;
  label: string;
  providerType: 'webdav' | 's3-public' | 'icloud-webdav' | 'idrive-e2';
  endpointUrl: string;
  readOnly: true;
  createdAt: string;
  lastCheckedAt: string | null;
  lastStatus: string;
}

export interface ConnectorPluginRecord {
  id: string;
  ownerUid: string;
  name: string;
  category: 'storage' | 'ide' | 'adb' | 'automation' | 'ai-router';
  endpointUrl: string;
  description: string;
  enabled: boolean;
  createdAt: string;
}

export interface SmartHomeDeviceRecord {
  id: string;
  ownerUid: string;
  name: string;
  room: string;
  deviceType: 'light' | 'speaker' | 'display' | 'thermostat' | 'sensor' | 'workstation' | 'routine';
  state: 'on' | 'off' | 'idle' | 'triggered';
  latitude: number | null;
  longitude: number | null;
  webhookUrl: string | null;
  lastUpdatedAt: string;
}

export interface DnsFilterRule {
  id: string;
  ownerUid: string;
  domain: string;
  action: 'allow' | 'block';
  reason: string;
  createdAt: string;
}

export interface GatewayTelemetryEntry {
  id: string;
  ownerUid: string;
  direction: 'inbound' | 'outbound' | 'signaling' | 'doh';
  protocol: 'HTTPS' | 'WSS' | 'WebRTC-ICE' | 'DoH' | 'IRC-WS' | 'Relayd-Mesh';
  target: string;
  verdict: 'allowed' | 'blocked' | 'relayed';
  detail: string;
  timestamp: string;
}

// Strict SSRF host/IP validator (blocks loopback, private RFC1918, link-local metadata, non-HTTPS)
const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80/i,
];

const SAFE_DOMAIN_RE = /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

export function validateSafePublicHttpsUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only HTTPS URLs are allowed for external cloud connectors and plugins.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
      return { ok: false, error: 'Private, loopback, and metadata addresses are blocked by gateway policy.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, error: 'Invalid URL format.' };
  }
}

function isPrivateIpAnswer(ip: string): boolean {
  return PRIVATE_HOST_PATTERNS.some((re) => re.test(ip.trim()));
}

const verifiedCache = new Map<string, VerifiedUser>();
const cloudOAuthPending = new Map<string, { provider: 'onedrive' | 'box'; ownerUid: string; createdAt: number }>();
const cloudOAuthSessions = new Map<string, ProviderOAuthSession>();
const externalMounts = new Map<string, ExternalMountRecord>();
const connectorPlugins = new Map<string, ConnectorPluginRecord>();
const smartHomeDevices = new Map<string, SmartHomeDeviceRecord>();
const dnsRules = new Map<string, DnsFilterRule>();
const gatewayTelemetry: GatewayTelemetryEntry[] = [];

function loadFirebaseWebApiKey(rootDir: string): string {
  try {
    const raw = fs.readFileSync(path.resolve(rootDir, 'firebase-applet-config.json'), 'utf-8');
    return (JSON.parse(raw) as { apiKey?: string }).apiKey || '';
  } catch {
    return '';
  }
}

async function verifyFirebaseTokenString(
  idToken: string,
  firebaseApiKey: string
): Promise<VerifiedUser | null> {
  if (!idToken || idToken.length > 6000 || !firebaseApiKey) return null;
  const hash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedCache.get(hash);
  if (cached && Date.now() - cached.verifiedAt < 4 * 60 * 1000) {
    return cached;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
    };
    const u = json.users?.[0];
    if (!u?.localId) return null;
    const verified: VerifiedUser = {
      uid: u.localId,
      email: u.email || 'google-user',
      displayName: u.displayName || u.email || 'Operator',
      verifiedAt: Date.now(),
    };
    verifiedCache.set(hash, verified);
    return verified;
  } catch {
    return null;
  }
}

async function verifyRequestUser(
  req: Request,
  firebaseApiKey: string
): Promise<VerifiedUser | null> {
  const auth = req.header('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  return verifyFirebaseTokenString(auth.slice(7).trim(), firebaseApiKey);
}

// Live WebSocket gateway broadcast callback set when attachGatewayWebSocketServer runs
let broadcastGatewayTelemetry: ((ownerUid: string, entry: GatewayTelemetryEntry) => void) | null =
  null;

function logGatewayEvent(entry: Omit<GatewayTelemetryEntry, 'id' | 'timestamp'>) {
  const full: GatewayTelemetryEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
  gatewayTelemetry.unshift(full);
  if (gatewayTelemetry.length > 200) gatewayTelemetry.length = 200;
  if (broadcastGatewayTelemetry) {
    broadcastGatewayTelemetry(entry.ownerUid, full);
  }
}

function getUserBlockedDomains(ownerUid: string): Set<string> {
  const set = new Set<string>();
  for (const r of dnsRules.values()) {
    if (r.ownerUid === ownerUid && r.action === 'block') {
      set.add(r.domain.toLowerCase());
    }
  }
  return set;
}

function isDomainBlockedForUser(ownerUid: string, hostname: string): boolean {
  const blocked = getUserBlockedDomains(ownerUid);
  const lower = hostname.toLowerCase();
  for (const b of blocked) {
    if (lower === b || lower.endsWith(`.${b}`)) return true;
  }
  return false;
}

export function registerCloudAndGatewayRoutes(
  app: Express,
  rootDir: string,
  getAppBaseUrl: (req: Request) => string
) {
  const firebaseApiKey = loadFirebaseWebApiKey(rootDir);

  // ── 1. Multi-Provider Cloud Storage Status & 3P OAuth (OneDrive + Box) ──
  app.get('/api/cloud/status', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    const baseUrl = getAppBaseUrl(req);
    const onedriveConfigured = Boolean(
      process.env.ONEDRIVE_CLIENT_ID && process.env.ONEDRIVE_CLIENT_SECRET
    );
    const boxConfigured = Boolean(
      process.env.BOX_CLIENT_ID && process.env.BOX_CLIENT_SECRET
    );

    const activeSessions = user
      ? [...cloudOAuthSessions.entries()]
          .filter(([, s]) => s.ownerUid === user.uid)
          .map(([sessionId, s]) => ({
            sessionId,
            provider: s.provider,
            accountName: s.accountName,
            accountEmail: s.accountEmail,
          }))
      : [];

    res.json({
      providers: {
        onedrive: {
          configured: onedriveConfigured,
          callbackUrl: `${baseUrl}/auth/onedrive/callback`,
          connected: activeSessions.find((s) => s.provider === 'onedrive') ?? null,
        },
        box: {
          configured: boxConfigured,
          callbackUrl: `${baseUrl}/auth/box/callback`,
          connected: activeSessions.find((s) => s.provider === 'box') ?? null,
        },
      },
    });
  });

  app.get('/api/cloud/:provider/auth-url', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Sign in with Google first to link external cloud storage.' });
      return;
    }

    const provider = req.params.provider;
    if (provider !== 'onedrive' && provider !== 'box') {
      res.status(400).json({ error: 'Unsupported OAuth storage provider.' });
      return;
    }

    const clientId =
      provider === 'onedrive'
        ? process.env.ONEDRIVE_CLIENT_ID?.trim()
        : process.env.BOX_CLIENT_ID?.trim();
    const clientSecret =
      provider === 'onedrive'
        ? process.env.ONEDRIVE_CLIENT_SECRET?.trim()
        : process.env.BOX_CLIENT_SECRET?.trim();

    const callbackUrl = `${getAppBaseUrl(req)}/auth/${provider}/callback`;
    if (!clientId || !clientSecret) {
      res.status(400).json({
        error: `${provider === 'onedrive' ? 'OneDrive' : 'Box'} OAuth credentials are not configured in server secrets yet.`,
        callbackUrl,
      });
      return;
    }

    const state = crypto.randomBytes(24).toString('hex');
    cloudOAuthPending.set(state, { provider, ownerUid: user.uid, createdAt: Date.now() });

    const authUrl =
      provider === 'onedrive'
        ? `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: callbackUrl,
            scope: 'Files.Read User.Read',
            state,
          }).toString()}`
        : `https://account.box.com/api/oauth2/authorize?${new URLSearchParams({
            client_id: clientId,
            response_type: 'code',
            redirect_uri: callbackUrl,
            state,
          }).toString()}`;

    res.json({ url: authUrl, callbackUrl });
  });

  const handleCloudOAuthCallback = (provider: 'onedrive' | 'box') => async (
    req: Request,
    res: Response
  ) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const pending = cloudOAuthPending.get(state);

    if (!code || !state || !pending || pending.provider !== provider) {
      res.status(400).send(
        '<!doctype html><html><body><p>Invalid or expired OAuth state. Close this window and retry.</p></body></html>'
      );
      return;
    }
    cloudOAuthPending.delete(state);

    try {
      const callbackUrl = `${getAppBaseUrl(req)}/auth/${provider}/callback`;
      let accessToken = '';
      let accountName = provider === 'onedrive' ? 'OneDrive Account' : 'Box Account';
      let accountEmail = '';

      if (provider === 'onedrive') {
        const tokenRes = await fetch(
          'https://login.microsoftonline.com/common/oauth2/v2.0/token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: process.env.ONEDRIVE_CLIENT_ID!,
              client_secret: process.env.ONEDRIVE_CLIENT_SECRET!,
              code,
              redirect_uri: callbackUrl,
              grant_type: 'authorization_code',
            }),
          }
        );
        const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
        if (!tokenJson.access_token) {
          throw new Error(tokenJson.error_description || 'OneDrive token exchange failed.');
        }
        accessToken = tokenJson.access_token;
        const meRes = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (meRes.ok) {
          const me = (await meRes.json()) as { displayName?: string; mail?: string; userPrincipalName?: string };
          accountName = me.displayName || accountName;
          accountEmail = me.mail || me.userPrincipalName || '';
        }
      } else {
        const tokenRes = await fetch('https://api.box.com/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.BOX_CLIENT_ID!,
            client_secret: process.env.BOX_CLIENT_SECRET!,
            code,
            grant_type: 'authorization_code',
          }),
        });
        const tokenJson = (await tokenRes.json()) as { access_token?: string; error_description?: string };
        if (!tokenJson.access_token) {
          throw new Error(tokenJson.error_description || 'Box token exchange failed.');
        }
        accessToken = tokenJson.access_token;
        const meRes = await fetch('https://api.box.com/2.0/users/me', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (meRes.ok) {
          const me = (await meRes.json()) as { name?: string; login?: string };
          accountName = me.name || accountName;
          accountEmail = me.login || '';
        }
      }

      const sessionId = crypto.randomBytes(24).toString('hex');
      cloudOAuthSessions.set(sessionId, {
        provider,
        ownerUid: pending.ownerUid,
        accessToken,
        accountName,
        accountEmail,
        createdAt: Date.now(),
      });

      const payload = JSON.stringify({
        type: 'CLOUD_STORAGE_OAUTH_SUCCESS',
        provider,
        sessionId,
        accountName,
        accountEmail,
      }).replace(/</g, '\\u003c');

      res.send(`<!doctype html><html><body style="font-family:sans-serif;padding:24px;">
        <script>
          if (window.opener) {
            window.opener.postMessage(${payload}, '*');
            window.close();
          }
        </script>
        <p>${provider.toUpperCase()} connected. You can close this window.</p>
      </body></html>`);
    } catch (err) {
      const msg = (err instanceof Error ? err.message : 'OAuth failed').replace(/[<>&"]/g, '');
      res.status(500).send(`<!doctype html><html><body><p>${msg}</p></body></html>`);
    }
  };

  app.get(['/auth/onedrive/callback', '/auth/onedrive/callback/'], handleCloudOAuthCallback('onedrive'));
  app.get(['/auth/box/callback', '/auth/box/callback/'], handleCloudOAuthCallback('box'));

  app.get('/api/cloud/:provider/files', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const provider = req.params.provider;
    const session = [...cloudOAuthSessions.values()].find(
      (s) => s.ownerUid === user.uid && s.provider === provider
    );
    if (!session) {
      res.status(401).json({ error: `Connect ${provider} first.` });
      return;
    }

    try {
      if (provider === 'onedrive') {
        const graphRes = await fetch(
          'https://graph.microsoft.com/v1.0/me/drive/root/children?$top=40',
          { headers: { Authorization: `Bearer ${session.accessToken}` } }
        );
        if (!graphRes.ok) throw new Error(`OneDrive API returned HTTP ${graphRes.status}`);
        const json = (await graphRes.json()) as {
          value?: Array<{
            id: string;
            name: string;
            size?: number;
            lastModifiedDateTime?: string;
            webUrl?: string;
            folder?: unknown;
          }>;
        };
        logGatewayEvent({
          ownerUid: user.uid,
          direction: 'outbound',
          protocol: 'HTTPS',
          target: 'graph.microsoft.com',
          verdict: 'allowed',
          detail: `Listed ${(json.value ?? []).length} read-only OneDrive item(s).`,
        });
        res.json({
          files: (json.value ?? []).map((item) => ({
            id: item.id,
            name: item.name,
            isFolder: Boolean(item.folder),
            sizeBytes: item.size ?? 0,
            modifiedAt: item.lastModifiedDateTime || '',
            webUrl: item.webUrl || '',
            source: 'onedrive',
          })),
        });
      } else {
        const boxRes = await fetch(
          'https://api.box.com/2.0/folders/0/items?limit=40&fields=id,name,size,modified_at,type',
          { headers: { Authorization: `Bearer ${session.accessToken}` } }
        );
        if (!boxRes.ok) throw new Error(`Box API returned HTTP ${boxRes.status}`);
        const json = (await boxRes.json()) as {
          entries?: Array<{
            id: string;
            name: string;
            size?: number;
            modified_at?: string;
            type?: string;
          }>;
        };
        logGatewayEvent({
          ownerUid: user.uid,
          direction: 'outbound',
          protocol: 'HTTPS',
          target: 'api.box.com',
          verdict: 'allowed',
          detail: `Listed ${(json.entries ?? []).length} read-only Box item(s).`,
        });
        res.json({
          files: (json.entries ?? []).map((item) => ({
            id: item.id,
            name: item.name,
            isFolder: item.type === 'folder',
            sizeBytes: item.size ?? 0,
            modifiedAt: item.modified_at || '',
            webUrl: `https://app.box.com/${item.type === 'folder' ? 'folder' : 'file'}/${item.id}`,
            source: 'box',
          })),
        });
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to list files.' });
    }
  });

  // ── 2. Read-Only WebDAV / S3-Compatible (iDrive e2 / iCloud WebDAV / Nextcloud) Mounts ──
  app.get('/api/cloud/mounts', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const list = [...externalMounts.values()].filter((m) => m.ownerUid === user.uid);
    res.json({ mounts: list });
  });

  app.post('/api/cloud/mounts', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const { label, providerType, endpointUrl } = req.body as {
      label?: string;
      providerType?: ExternalMountRecord['providerType'];
      endpointUrl?: string;
    };

    const cleanLabel = (label || '').trim().slice(0, 64);
    if (cleanLabel.length < 2) {
      res.status(400).json({ error: 'Mount label must be at least 2 characters.' });
      return;
    }

    const urlCheck = validateSafePublicHttpsUrl(endpointUrl || '');
    if (urlCheck.ok === false) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    if (isDomainBlockedForUser(user.uid, urlCheck.url.hostname)) {
      logGatewayEvent({
        ownerUid: user.uid,
        direction: 'outbound',
        protocol: 'HTTPS',
        target: urlCheck.url.hostname,
        verdict: 'blocked',
        detail: 'Blocked external mount creation by user DNS filter rule.',
      });
      res.status(403).json({ error: `Domain ${urlCheck.url.hostname} is blocked by your DNS filter policy.` });
      return;
    }

    const validType: ExternalMountRecord['providerType'] =
      providerType === 's3-public' ||
      providerType === 'icloud-webdav' ||
      providerType === 'idrive-e2'
        ? providerType
        : 'webdav';

    const record: ExternalMountRecord = {
      id: crypto.randomUUID(),
      ownerUid: user.uid,
      label: cleanLabel,
      providerType: validType,
      endpointUrl: urlCheck.url.toString(),
      readOnly: true,
      createdAt: new Date().toISOString(),
      lastCheckedAt: null,
      lastStatus: 'Registered (Read-Only)',
    };
    externalMounts.set(record.id, record);
    res.status(201).json({ mount: record });
  });

  app.post('/api/cloud/mounts/:id/probe', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const mount = externalMounts.get(req.params.id);
    if (!mount || mount.ownerUid !== user.uid) {
      res.status(404).json({ error: 'External mount not found.' });
      return;
    }

    const urlCheck = validateSafePublicHttpsUrl(mount.endpointUrl);
    if (urlCheck.ok === false) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }
    if (isDomainBlockedForUser(user.uid, urlCheck.url.hostname)) {
      res.status(403).json({ error: `Blocked by DNS policy for ${urlCheck.url.hostname}.` });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const probeRes = await fetch(urlCheck.url.toString(), {
        method: 'HEAD',
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timer);
      mount.lastCheckedAt = new Date().toISOString();
      mount.lastStatus = `HTTP ${probeRes.status} (${probeRes.headers.get('content-type') || 'reachable'})`;
      logGatewayEvent({
        ownerUid: user.uid,
        direction: 'outbound',
        protocol: 'HTTPS',
        target: urlCheck.url.hostname,
        verdict: 'allowed',
        detail: `Read-only mount HEAD probe returned HTTP ${probeRes.status}.`,
      });
      res.json({ mount });
    } catch (err) {
      mount.lastCheckedAt = new Date().toISOString();
      mount.lastStatus = err instanceof Error ? err.message : 'Unreachable';
      res.json({ mount });
    }
  });

  app.delete('/api/cloud/mounts/:id', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const mount = externalMounts.get(req.params.id);
    if (!mount || mount.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Mount not found.' });
      return;
    }
    externalMounts.delete(mount.id);
    res.json({ ok: true });
  });

  // ── 3. Modular API & IDE Plugin Connector Registry ──
  app.get('/api/plugins', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const list = [...connectorPlugins.values()].filter((p) => p.ownerUid === user.uid);
    res.json({ plugins: list });
  });

  app.post('/api/plugins', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const { name, category, endpointUrl, description } = req.body as {
      name?: string;
      category?: ConnectorPluginRecord['category'];
      endpointUrl?: string;
      description?: string;
    };
    const cleanName = (name || '').trim().slice(0, 64);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Plugin name must be at least 2 characters.' });
      return;
    }
    const urlCheck = validateSafePublicHttpsUrl(endpointUrl || '');
    if (urlCheck.ok === false) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const validCat: ConnectorPluginRecord['category'] =
      category === 'storage' ||
      category === 'ide' ||
      category === 'adb' ||
      category === 'automation' ||
      category === 'ai-router'
        ? category
        : 'ide';

    const plugin: ConnectorPluginRecord = {
      id: crypto.randomUUID(),
      ownerUid: user.uid,
      name: cleanName,
      category: validCat,
      endpointUrl: urlCheck.url.toString(),
      description: (description || '').trim().slice(0, 200),
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    connectorPlugins.set(plugin.id, plugin);
    res.status(201).json({ plugin });
  });

  app.delete('/api/plugins/:id', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const plugin = connectorPlugins.get(req.params.id);
    if (!plugin || plugin.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Plugin not found.' });
      return;
    }
    connectorPlugins.delete(plugin.id);
    res.json({ ok: true });
  });

  // ── 4. Real DNS-over-HTTPS (DoH) Filter & Gateway Route Telemetry ──
  app.get('/api/gateway/rules', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const rules = [...dnsRules.values()].filter((r) => r.ownerUid === user.uid);
    const telemetry = gatewayTelemetry.filter((t) => t.ownerUid === user.uid).slice(0, 50);
    res.json({ rules, telemetry });
  });

  app.post('/api/gateway/rules', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const { domain, action, reason } = req.body as {
      domain?: string;
      action?: 'allow' | 'block';
      reason?: string;
    };
    const cleanDomain = (domain || '').trim().toLowerCase();
    if (!SAFE_DOMAIN_RE.test(cleanDomain)) {
      res.status(400).json({ error: 'Enter a valid public domain name (e.g., api.github.com).' });
      return;
    }
    const rule: DnsFilterRule = {
      id: crypto.randomUUID(),
      ownerUid: user.uid,
      domain: cleanDomain,
      action: action === 'block' ? 'block' : 'allow',
      reason: (reason || 'Operator gateway policy').trim().slice(0, 120),
      createdAt: new Date().toISOString(),
    };
    dnsRules.set(rule.id, rule);
    logGatewayEvent({
      ownerUid: user.uid,
      direction: 'doh',
      protocol: 'DoH',
      target: cleanDomain,
      verdict: rule.action === 'block' ? 'blocked' : 'allowed',
      detail: `Added DNS ${rule.action} rule (${rule.reason}).`,
    });
    res.status(201).json({ rule });
  });

  app.delete('/api/gateway/rules/:id', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const rule = dnsRules.get(req.params.id);
    if (!rule || rule.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Rule not found.' });
      return;
    }
    dnsRules.delete(rule.id);
    res.json({ ok: true });
  });

  app.post('/api/gateway/doh-check', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to run DoH policy checks.' });
      return;
    }

    const domain = String(req.body?.domain || '').trim().toLowerCase();
    if (!SAFE_DOMAIN_RE.test(domain)) {
      res.status(400).json({ error: 'Provide a valid public domain name.' });
      return;
    }

    if (isDomainBlockedForUser(user.uid, domain)) {
      logGatewayEvent({
        ownerUid: user.uid,
        direction: 'doh',
        protocol: 'DoH',
        target: domain,
        verdict: 'blocked',
        detail: 'Blocked by user DNS filter rule prior to upstream resolution.',
      });
      res.json({
        domain,
        verdict: 'blocked',
        reason: 'Matched user blocklist rule',
        answers: [],
      });
      return;
    }

    try {
      const dohRes = await fetch(
        `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`,
        { headers: { Accept: 'application/dns-json' } }
      );
      const data = (await dohRes.json()) as {
        Status?: number;
        Answer?: Array<{ name: string; type: number; TTL: number; data: string }>;
      };

      const answers = (data.Answer ?? []).map((a) => ({
        name: a.name,
        ttl: a.TTL,
        data: a.data,
        isPrivate: isPrivateIpAnswer(a.data),
      }));

      const hasPrivateAnswer = answers.some((a) => a.isPrivate);
      const verdict = hasPrivateAnswer ? 'blocked' : 'allowed';
      const reason = hasPrivateAnswer
        ? 'DNS rebinding protection: private/loopback IP answer blocked.'
        : answers.length > 0
          ? `Resolved ${answers.length} public A record(s) via Google DoH.`
          : 'No A records returned.';

      logGatewayEvent({
        ownerUid: user.uid,
        direction: 'doh',
        protocol: 'DoH',
        target: domain,
        verdict,
        detail: reason,
      });

      res.json({
        domain,
        verdict,
        reason,
        answers,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'DoH resolution failed.',
      });
    }
  });

  // ── 5. Google Home & Smart Device Automation Bridge ──
  app.get('/api/home/devices', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const list = [...smartHomeDevices.values()].filter((d) => d.ownerUid === user.uid);
    res.json({ devices: list });
  });

  app.post('/api/home/devices', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const { name, room, deviceType, latitude, longitude, webhookUrl } = req.body as {
      name?: string;
      room?: string;
      deviceType?: SmartHomeDeviceRecord['deviceType'];
      latitude?: number | null;
      longitude?: number | null;
      webhookUrl?: string | null;
    };

    const cleanName = (name || '').trim().slice(0, 60);
    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Device or routine name must be at least 2 characters.' });
      return;
    }

    let safeWebhook: string | null = null;
    if (webhookUrl?.trim()) {
      const check = validateSafePublicHttpsUrl(webhookUrl);
      if (check.ok === false) {
        res.status(400).json({ error: check.error });
        return;
      }
      safeWebhook = check.url.toString();
    }

    const allowedTypes = new Set([
      'light',
      'speaker',
      'display',
      'thermostat',
      'sensor',
      'workstation',
      'routine',
    ]);
    const validType = (
      deviceType && allowedTypes.has(deviceType) ? deviceType : 'routine'
    ) as SmartHomeDeviceRecord['deviceType'];

    const device: SmartHomeDeviceRecord = {
      id: crypto.randomUUID(),
      ownerUid: user.uid,
      name: cleanName,
      room: (room || 'Studio').trim().slice(0, 40),
      deviceType: validType,
      state: 'idle',
      latitude: typeof latitude === 'number' && Number.isFinite(latitude) ? latitude : null,
      longitude: typeof longitude === 'number' && Number.isFinite(longitude) ? longitude : null,
      webhookUrl: safeWebhook,
      lastUpdatedAt: new Date().toISOString(),
    };
    smartHomeDevices.set(device.id, device);
    res.status(201).json({ device });
  });

  app.post('/api/home/devices/:id/trigger', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const device = smartHomeDevices.get(req.params.id);
    if (!device || device.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Smart device or routine not found.' });
      return;
    }

    const nextState = (req.body?.state as SmartHomeDeviceRecord['state']) ||
      (device.state === 'on' ? 'off' : 'on');
    device.state = nextState;
    device.lastUpdatedAt = new Date().toISOString();

    let webhookResult = 'State updated in Nexus Home Registry.';
    if (device.webhookUrl) {
      const check = validateSafePublicHttpsUrl(device.webhookUrl);
      if (check.ok && !isDomainBlockedForUser(user.uid, check.url.hostname)) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const whRes = await fetch(check.url.toString(), {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              source: 'nexus-studio-google-home-bridge',
              deviceId: device.id,
              deviceName: device.name,
              room: device.room,
              state: nextState,
              timestamp: device.lastUpdatedAt,
            }),
          });
          clearTimeout(timer);
          webhookResult = `Webhook dispatched (HTTP ${whRes.status}).`;
          logGatewayEvent({
            ownerUid: user.uid,
            direction: 'outbound',
            protocol: 'HTTPS',
            target: check.url.hostname,
            verdict: 'allowed',
            detail: `Smart Home routine "${device.name}" -> ${nextState} (HTTP ${whRes.status}).`,
          });
        } catch (err) {
          webhookResult = `Webhook error: ${err instanceof Error ? err.message : 'failed'}`;
        }
      }
    }

    res.json({ device, webhookResult });
  });

  app.delete('/api/home/devices/:id', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    const device = smartHomeDevices.get(req.params.id);
    if (!device || device.ownerUid !== user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    smartHomeDevices.delete(device.id);
    res.json({ ok: true });
  });
}

// ── 6. Real-Time WebSocket Gateway (/ws/gateway): WebRTC STUN/TURN Signaling, IRC Channels, Live Telemetry ──
interface RelayDeviceInfo {
  deviceName: string;
  deviceRole: 'chromebook' | 'phone' | 'desktop' | 'tablet';
  priority: number;
  audioDuckEnabled: boolean;
  lastSeen: string;
}

interface GatewayPeer {
  peerId: string;
  ws: WebSocket;
  ownerUid: string;
  nick: string;
  rtcRoom: string | null;
  ircChannel: string;
  relayDevice: RelayDeviceInfo | null;
}

export function createGatewayWebSocketServer(rootDir: string): WebSocketServer {
  const firebaseApiKey = loadFirebaseWebApiKey(rootDir);
  const wss = new WebSocketServer({ noServer: true });
  const peers = new Map<string, GatewayPeer>();
  const ircHistory = new Map<string, Array<{ id: string; channel: string; nick: string; text: string; timestamp: string }>>();

  const sendSafe = (ws: WebSocket, payload: Record<string, unknown>) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  };

  broadcastGatewayTelemetry = (ownerUid: string, entry: GatewayTelemetryEntry) => {
    for (const peer of peers.values()) {
      if (peer.ownerUid === ownerUid) {
        sendSafe(peer.ws, { type: 'gateway:telemetry', entry });
      }
    }
  };

  const broadcastIrcPresence = (channel: string) => {
    const members = [...peers.values()]
      .filter((p) => p.ircChannel === channel)
      .map((p) => ({ peerId: p.peerId, nick: p.nick }));
    for (const p of peers.values()) {
      if (p.ircChannel === channel) {
        sendSafe(p.ws, { type: 'irc:presence', channel, members });
      }
    }
  };

  const broadcastRtcRoom = (room: string) => {
    const members = [...peers.values()]
      .filter((p) => p.rtcRoom === room)
      .map((p) => ({ peerId: p.peerId, nick: p.nick }));
    for (const p of peers.values()) {
      if (p.rtcRoom === room) {
        sendSafe(p.ws, { type: 'rtc:peers', room, members });
      }
    }
  };

  const broadcastRelayDevices = (ownerUid: string) => {
    const devices = [...peers.values()]
      .filter((p) => p.ownerUid === ownerUid && p.relayDevice)
      .map((p) => ({
        peerId: p.peerId,
        nick: p.nick,
        ...p.relayDevice!,
      }))
      .sort((a, b) => b.priority - a.priority);

    for (const p of peers.values()) {
      if (p.ownerUid === ownerUid) {
        sendSafe(p.ws, { type: 'relayd:devices', devices });
      }
    }
  };

  wss.on('connection', async (ws: WebSocket, req) => {
    const urlObj = new URL(req.url || '/ws/gateway', `http://${req.headers.host || 'localhost'}`);
    const idToken = urlObj.searchParams.get('token') || '';
    const requestedNick = (urlObj.searchParams.get('nick') || '').trim().slice(0, 28);

    const verified = idToken ? await verifyFirebaseTokenString(idToken, firebaseApiKey) : null;
    if (!verified) {
      sendSafe(ws, { type: 'gateway:error', error: 'Google sign-in required for WebSocket Gateway.' });
      ws.close(4001, 'Unauthorized');
      return;
    }

    const peerId = crypto.randomUUID().slice(0, 12);
    const peer: GatewayPeer = {
      peerId,
      ws,
      ownerUid: verified.uid,
      nick: requestedNick || verified.displayName.split(' ')[0] || 'operator',
      rtcRoom: null,
      ircChannel: '#nexus-ops',
      relayDevice: null,
    };
    peers.set(peerId, peer);

    sendSafe(ws, {
      type: 'gateway:welcome',
      peerId,
      nick: peer.nick,
      ircChannel: peer.ircChannel,
      history: ircHistory.get(peer.ircChannel) ?? [],
      telemetry: gatewayTelemetry.filter((t) => t.ownerUid === verified.uid).slice(0, 25),
    });

    logGatewayEvent({
      ownerUid: verified.uid,
      direction: 'inbound',
      protocol: 'WSS',
      target: '/ws/gateway',
      verdict: 'allowed',
      detail: `Peer ${peer.nick} (${peerId}) connected to Gateway.`,
    });

    broadcastIrcPresence(peer.ircChannel);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'irc:join') {
          const prevChannel = peer.ircChannel;
          const nextChannel = String(msg.channel || '#nexus-ops')
            .trim()
            .replace(/[^#a-zA-Z0-9_-]/g, '')
            .slice(0, 32);
          peer.ircChannel = nextChannel.startsWith('#') ? nextChannel : `#${nextChannel || 'nexus-ops'}`;
          sendSafe(ws, {
            type: 'irc:joined',
            channel: peer.ircChannel,
            history: ircHistory.get(peer.ircChannel) ?? [],
          });
          broadcastIrcPresence(prevChannel);
          broadcastIrcPresence(peer.ircChannel);
          return;
        }

        if (type === 'irc:msg') {
          const text = String(msg.text || '').trim().slice(0, 800);
          if (!text) return;
          const id = typeof msg.id === 'string' && msg.id ? msg.id : crypto.randomUUID();
          const item = {
            id,
            channel: peer.ircChannel,
            nick: peer.nick,
            text,
            timestamp: new Date().toISOString(),
          };
          const hist = ircHistory.get(peer.ircChannel) ?? [];
          if (!hist.some((h) => h.id === id)) {
            hist.push(item);
            if (hist.length > 60) hist.shift();
            ircHistory.set(peer.ircChannel, hist);
          }
          for (const p of peers.values()) {
            if (p.ircChannel === peer.ircChannel) {
              sendSafe(p.ws, { type: 'irc:msg', message: item });
            }
          }
          logGatewayEvent({
            ownerUid: peer.ownerUid,
            direction: 'inbound',
            protocol: 'IRC-WS',
            target: peer.ircChannel,
            verdict: 'relayed',
            detail: `IRC message from ${peer.nick} (${text.length} chars).`,
          });
          return;
        }

        if (type === 'rtc:join') {
          const prevRoom = peer.rtcRoom;
          const room = String(msg.room || 'studio-p2p')
            .trim()
            .replace(/[^a-zA-Z0-9_-]/g, '')
            .slice(0, 36);
          peer.rtcRoom = room || 'studio-p2p';
          if (prevRoom && prevRoom !== peer.rtcRoom) broadcastRtcRoom(prevRoom);
          broadcastRtcRoom(peer.rtcRoom);
          logGatewayEvent({
            ownerUid: peer.ownerUid,
            direction: 'signaling',
            protocol: 'WebRTC-ICE',
            target: `room:${peer.rtcRoom}`,
            verdict: 'relayed',
            detail: `${peer.nick} joined WebRTC STUN/TURN signaling room.`,
          });
          return;
        }

        if (type === 'rtc:leave') {
          const prevRoom = peer.rtcRoom;
          peer.rtcRoom = null;
          if (prevRoom) broadcastRtcRoom(prevRoom);
          return;
        }

        if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
          if (!peer.rtcRoom) return;
          const targetPeerId = typeof msg.targetPeerId === 'string' ? msg.targetPeerId : null;
          for (const other of peers.values()) {
            if (other.peerId === peer.peerId) continue;
            if (other.rtcRoom !== peer.rtcRoom) continue;
            if (targetPeerId && other.peerId !== targetPeerId) continue;
            sendSafe(other.ws, {
              type,
              fromPeerId: peer.peerId,
              fromNick: peer.nick,
              payload: msg.payload,
            });
          }
          return;
        }

        if (type === 'relayd:register') {
          const validRoles = new Set(['chromebook', 'phone', 'desktop', 'tablet']);
          const rawRole = String(msg.deviceRole || 'desktop');
          const deviceRole = (
            validRoles.has(rawRole) ? rawRole : 'desktop'
          ) as RelayDeviceInfo['deviceRole'];
          const deviceName = String(msg.deviceName || `${peer.nick}-${deviceRole}`)
            .trim()
            .slice(0, 64);
          const priority = Math.max(1, Math.min(100, Math.round(Number(msg.priority ?? 50))));
          peer.relayDevice = {
            deviceName: deviceName || 'Active Browser Device',
            deviceRole,
            priority,
            audioDuckEnabled: msg.audioDuckEnabled !== false,
            lastSeen: new Date().toISOString(),
          };
          broadcastRelayDevices(peer.ownerUid);
          logGatewayEvent({
            ownerUid: peer.ownerUid,
            direction: 'inbound',
            protocol: 'Relayd-Mesh',
            target: `${peer.relayDevice.deviceName} (${deviceRole})`,
            verdict: 'allowed',
            detail: `Registered active audio-ducking mesh device (priority ${priority}).`,
          });
          return;
        }

        if (type === 'relayd:list') {
          broadcastRelayDevices(peer.ownerUid);
          return;
        }

        if (type === 'relayd:alert') {
          const message = String(msg.message || '').trim().slice(0, 400);
          if (!message) return;
          const severity =
            msg.severity === 'sos' || msg.severity === 'priority' ? msg.severity : 'info';
          const duckGain = Math.max(0.05, Math.min(1, Number(msg.duckGain ?? 0.2)));
          const requestedTargetId =
            typeof msg.targetPeerId === 'string' && msg.targetPeerId.trim()
              ? msg.targetPeerId.trim()
              : null;

          const ownerDevices = [...peers.values()]
            .filter((p) => p.ownerUid === peer.ownerUid && p.relayDevice)
            .sort((a, b) => (b.relayDevice?.priority ?? 0) - (a.relayDevice?.priority ?? 0));

          const primaryTarget = requestedTargetId
            ? ownerDevices.find((p) => p.peerId === requestedTargetId) ?? ownerDevices[0]
            : ownerDevices[0] ?? peer;

          const alertId = crypto.randomUUID();
          const timestamp = new Date().toISOString();

          for (const target of peers.values()) {
            if (target.ownerUid !== peer.ownerUid) continue;
            sendSafe(target.ws, {
              type: 'relayd:alert',
              alertId,
              fromPeerId: peer.peerId,
              fromDevice: peer.relayDevice?.deviceName || peer.nick,
              primaryTargetPeerId: primaryTarget.peerId,
              primaryTargetName: primaryTarget.relayDevice?.deviceName || primaryTarget.nick,
              isPrimaryTarget: target.peerId === primaryTarget.peerId,
              severity,
              duckGain,
              message,
              timestamp,
            });
          }

          logGatewayEvent({
            ownerUid: peer.ownerUid,
            direction: 'outbound',
            protocol: 'Relayd-Mesh',
            target: primaryTarget.relayDevice?.deviceName || primaryTarget.nick,
            verdict: 'relayed',
            detail: `Dispatched ${severity.toUpperCase()} audio-duck (${Math.round(duckGain * 100)}% gain) alert to nearest active device.`,
          });
          return;
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      const prevChannel = peer.ircChannel;
      const prevRoom = peer.rtcRoom;
      const hadRelay = Boolean(peer.relayDevice);
      const ownerUid = peer.ownerUid;
      peers.delete(peerId);
      broadcastIrcPresence(prevChannel);
      if (prevRoom) broadcastRtcRoom(prevRoom);
      if (hadRelay) broadcastRelayDevices(ownerUid);
    });
  });

  return wss;
}
