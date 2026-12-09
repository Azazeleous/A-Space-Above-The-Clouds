import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';

export type EnclaveRole =
  | 'owner_admin'
  | 'enclave_operator'
  | 'dlp_auditor'
  | 'readonly_mount';

export type DlpMode = 'enforce_block' | 'auto_redact' | 'audit_warn';
export type MountAccessLevel = 'read_write' | 'read_only' | 'isolated_sync';
export type DeviceTransport = 'usb' | 'wireless';
export type CleanupTarget =
  | 'app_cache'
  | 'dalvik_art_tmp'
  | 'thumbnail_cache'
  | 'log_rotation'
  | 'enclave_vfs_stale';

type EnclavePermission =
  | 'drive:read'
  | 'drive:write'
  | 'drive:delete'
  | 'drive:acl'
  | 'dlp:read'
  | 'dlp:write'
  | 'rbac:manage'
  | 'device:register'
  | 'device:cleanup'
  | 'device:revoke'
  | 'audit:read';

const ROLE_PERMISSIONS: Record<EnclaveRole, Set<EnclavePermission>> = {
  owner_admin: new Set<EnclavePermission>([
    'drive:read',
    'drive:write',
    'drive:delete',
    'drive:acl',
    'dlp:read',
    'dlp:write',
    'rbac:manage',
    'device:register',
    'device:cleanup',
    'device:revoke',
    'audit:read',
  ]),
  enclave_operator: new Set<EnclavePermission>([
    'drive:read',
    'drive:write',
    'dlp:read',
    'device:register',
    'device:cleanup',
    'audit:read',
  ]),
  dlp_auditor: new Set<EnclavePermission>([
    'drive:read',
    'dlp:read',
    'audit:read',
  ]),
  readonly_mount: new Set<EnclavePermission>([
    'drive:read',
  ]),
};

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  displayName: string;
  verifiedAt: number;
}

interface AuthContext {
  user: VerifiedFirebaseUser;
  effectiveRole: EnclaveRole;
  grantId: string | null;
  grantDeviceUuid: string | null;
}

export interface DlpPolicyState {
  mode: DlpMode;
  blockCriticalPrivateKeys: boolean;
  detectors: {
    privateKey: boolean;
    apiKeysAndTokens: boolean;
    credentials: boolean;
    piiAndSsn: boolean;
  };
  blockedPatterns: string[];
  updatedAt: string;
}

export interface DlpFinding {
  ruleId: string;
  category: 'PRIVATE_KEY' | 'API_KEY' | 'OAUTH_TOKEN' | 'CREDENTIAL' | 'PII' | 'SSN' | 'CUSTOM_POLICY';
  severity: 'critical' | 'high' | 'medium';
  matchCount: number;
  preview: string;
}

export interface EnclaveDriveFile {
  id: string;
  ownerUid: string;
  deviceUuid: string;
  mountPath: string;
  filename: string;
  mimeType: string;
  content: string;
  sizeBytes: number;
  sha256: string;
  dlpVerdict: 'clean' | 'redacted' | 'warned';
  dlpFindingsCount: number;
  isCacheArtifact: boolean;
  uploadedBy: string;
  uploadedAt: string;
}

export interface DeviceMetricPoint {
  timestamp: string;
  cpuPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
  storageFreeGb: number;
  storageTotalGb: number;
  cacheReclaimableMb: number;
  batteryPercent: number;
  tempCelsius: number;
  adbLatencyMs: number;
  networkThroughputKbps: number;
  source: 'companion_probe' | 'webusb_probe' | 'bench_telemetry';
}

export interface EnclaveDeviceRecord {
  uuid: string;
  ownerUid: string;
  ownerEmail: string;
  deviceLabel: string;
  platform: 'android' | 'chromeos' | 'linux' | 'macos' | 'ios';
  transport: DeviceTransport;
  usbVendorId?: string;
  usbProductId?: string;
  usbSerial?: string;
  lanHost: string;
  adbPort: number;
  pairingPort: number;
  verificationCode: string;
  status: 'pending_consent' | 'approved' | 'revoked';
  mountAccessLevel: MountAccessLevel;
  quotaMb: number;
  mountNamespace: string;
  createdAt: string;
  consentedAt: string | null;
  lastHeartbeatAt: string | null;
  revokedAt: string | null;
  lastCleanupAt: string | null;
  totalReclaimedMb: number;
  adbCommands: {
    pair: string;
    connect: string;
    usbBridge: string;
    trimCaches: string;
    mountManifest: string;
  };
  metricsHistory: DeviceMetricPoint[];
}

export interface CleanupPolicyState {
  autoCleanupEnabled: boolean;
  cacheThresholdMb: number;
  intervalMinutes: number;
  targets: CleanupTarget[];
  updatedAt: string;
}

export interface DelegateGrantRecord {
  id: string;
  label: string;
  role: Exclude<EnclaveRole, 'owner_admin'>;
  deviceUuid: string | null;
  tokenPreview: string;
  tokenHash: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface EnclaveAuditRecord {
  id: string;
  ownerUid: string;
  deviceUuid: string;
  actor: string;
  role: EnclaveRole;
  action:
    | 'DEVICE_REGISTERED'
    | 'CONSENT_APPROVED'
    | 'DEVICE_REVOKED'
    | 'MOUNT_ACL_UPDATED'
    | 'DRIVE_UPLOADED'
    | 'DRIVE_DELETED'
    | 'DLP_BLOCKED'
    | 'DLP_REDACTED'
    | 'DLP_WARNING'
    | 'DLP_POLICY_UPDATED'
    | 'RBAC_UPDATED'
    | 'CACHE_CLEANUP'
    | 'AUTO_CACHE_CLEANUP';
  summary: string;
  timestamp: string;
}

interface OwnerWorkspaceState {
  activeSessionRole: EnclaveRole;
  dlpPolicy: DlpPolicyState;
  cleanupPolicy: CleanupPolicyState;
  delegateGrants: DelegateGrantRecord[];
}

const verifiedTokenCache = new Map<string, VerifiedFirebaseUser>();
const ownerWorkspaces = new Map<string, OwnerWorkspaceState>();
const enclaveFiles = new Map<string, EnclaveDriveFile>();
const enclaveDevices = new Map<string, EnclaveDeviceRecord>();
const enclaveAuditLog: EnclaveAuditRecord[] = [];

const SAFE_PATH_RE = /^[A-Za-z0-9._/-]{1,180}$/;
const SAFE_HOST_RE = /^[A-Za-z0-9.-]{1,120}$/;
const SAFE_HEX_ID_RE = /^[A-Za-z0-9:_-]{1,64}$/;
const ALLOWED_ROLES = new Set<EnclaveRole>([
  'owner_admin',
  'enclave_operator',
  'dlp_auditor',
  'readonly_mount',
]);
const ALLOWED_DLP_MODES = new Set<DlpMode>(['enforce_block', 'auto_redact', 'audit_warn']);
const ALLOWED_MOUNT_ACLS = new Set<MountAccessLevel>([
  'read_write',
  'read_only',
  'isolated_sync',
]);
const ALLOWED_PLATFORMS = new Set<EnclaveDeviceRecord['platform']>([
  'android',
  'chromeos',
  'linux',
  'macos',
  'ios',
]);
const ALLOWED_CLEANUP_TARGETS = new Set<CleanupTarget>([
  'app_cache',
  'dalvik_art_tmp',
  'thumbnail_cache',
  'log_rotation',
  'enclave_vfs_stale',
]);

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

    if (verifiedTokenCache.size > 200) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }
    return verified;
  } catch {
    return null;
  }
}

function getOrCreateWorkspace(uid: string): OwnerWorkspaceState {
  let ws = ownerWorkspaces.get(uid);
  if (!ws) {
    const now = new Date().toISOString();
    ws = {
      activeSessionRole: 'owner_admin',
      dlpPolicy: {
        mode: 'auto_redact',
        blockCriticalPrivateKeys: true,
        detectors: {
          privateKey: true,
          apiKeysAndTokens: true,
          credentials: true,
          piiAndSsn: true,
        },
        blockedPatterns: ['CONFIDENTIAL_ENCLAVE', 'INTERNAL_MASTER_SEED'],
        updatedAt: now,
      },
      cleanupPolicy: {
        autoCleanupEnabled: true,
        cacheThresholdMb: 384,
        intervalMinutes: 30,
        targets: ['app_cache', 'dalvik_art_tmp', 'thumbnail_cache', 'enclave_vfs_stale'],
        updatedAt: now,
      },
      delegateGrants: [],
    };
    ownerWorkspaces.set(uid, ws);
  }
  return ws;
}

async function resolveAuthContext(
  req: Request,
  firebaseApiKey: string
): Promise<AuthContext | null> {
  const user = await verifyFirebaseBearer(req, firebaseApiKey);
  if (!user) return null;

  const ws = getOrCreateWorkspace(user.uid);
  const mountToken = req.header('x-enclave-mount-token')?.trim();

  if (mountToken) {
    const hash = crypto.createHash('sha256').update(mountToken).digest('hex');
    const grant = ws.delegateGrants.find((g) => g.tokenHash === hash && !g.revokedAt);
    if (!grant) {
      return null;
    }
    return {
      user,
      effectiveRole: grant.role,
      grantId: grant.id,
      grantDeviceUuid: grant.deviceUuid,
    };
  }

  return {
    user,
    effectiveRole: ws.activeSessionRole,
    grantId: null,
    grantDeviceUuid: null,
  };
}

function hasPermission(role: EnclaveRole, perm: EnclavePermission): boolean {
  return ROLE_PERMISSIONS[role].has(perm);
}

function appendAudit(entry: Omit<EnclaveAuditRecord, 'id' | 'timestamp'>) {
  enclaveAuditLog.unshift({
    ...entry,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  });
  if (enclaveAuditLog.length > 400) {
    enclaveAuditLog.length = 400;
  }
}

export function inspectDlpContent(
  rawContent: string,
  policy: DlpPolicyState
): {
  verdict: 'clean' | 'warned' | 'redacted' | 'blocked';
  findings: DlpFinding[];
  processedContent: string;
  redactedCount: number;
} {
  let processed = rawContent;
  const findings: DlpFinding[] = [];
  let redactedCount = 0;

  const applyDetector = (
    ruleId: string,
    category: DlpFinding['category'],
    severity: DlpFinding['severity'],
    pattern: RegExp,
    replacement: string
  ) => {
    const matches = processed.match(pattern);
    if (!matches || matches.length === 0) return;
    findings.push({
      ruleId,
      category,
      severity,
      matchCount: matches.length,
      preview: `${matches[0].slice(0, 6)}•••• (${matches.length} match${matches.length === 1 ? '' : 'es'})`,
    });
    if (policy.mode === 'auto_redact') {
      processed = processed.replace(pattern, () => {
        redactedCount += 1;
        return replacement;
      });
    }
  };

  if (policy.detectors.privateKey) {
    applyDetector(
      'dlp-private-key',
      'PRIVATE_KEY',
      'critical',
      /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----[\s\S]{1,12000}?-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----/g,
      '[DLP_REDACTED:PRIVATE_KEY]'
    );
  }

  if (policy.detectors.apiKeysAndTokens) {
    applyDetector(
      'dlp-api-keys',
      'API_KEY',
      'critical',
      /\b(?:AIza[0-9A-Za-z_-]{28,45}|sk-[A-Za-z0-9_-]{16,80}|ghp_[A-Za-z0-9]{20,80}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,80})\b/g,
      '[DLP_REDACTED:API_KEY]'
    );
    applyDetector(
      'dlp-oauth-tokens',
      'OAUTH_TOKEN',
      'critical',
      /\b(?:ya29\.[0-9A-Za-z_-]{20,160}|Bearer\s+[A-Za-z0-9._~+/=-]{20,200})\b/g,
      '[DLP_REDACTED:OAUTH_TOKEN]'
    );
  }

  if (policy.detectors.credentials) {
    applyDetector(
      'dlp-credentials',
      'CREDENTIAL',
      'high',
      /\b(?:password|passwd|client_secret|adb_key|refresh_token|access_token)\s*[:=]\s*["']?[^\s"',;\r\n]{4,120}["']?/gi,
      '[DLP_REDACTED:CREDENTIAL]'
    );
  }

  if (policy.detectors.piiAndSsn) {
    applyDetector(
      'dlp-ssn',
      'SSN',
      'high',
      /\b\d{3}([- ])\d{2}\1\d{4}\b/g,
      '[DLP_REDACTED:SSN]'
    );
    applyDetector(
      'dlp-pii-email',
      'PII',
      'medium',
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      '[DLP_REDACTED:PII_EMAIL]'
    );
  }

  // Safe case-insensitive literal matching for custom blocked terms (zero ReDoS risk)
  for (let i = 0; i < policy.blockedPatterns.length; i += 1) {
    const term = policy.blockedPatterns[i]?.trim();
    if (!term || term.length < 2) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    applyDetector(
      `dlp-custom-${i + 1}`,
      'CUSTOM_POLICY',
      'high',
      regex,
      '[DLP_REDACTED:POLICY_TERM]'
    );
  }

  if (findings.length === 0) {
    return { verdict: 'clean', findings: [], processedContent: rawContent, redactedCount: 0 };
  }

  const hasCriticalPrivateKey = findings.some((f) => f.category === 'PRIVATE_KEY');
  if (policy.mode === 'enforce_block' || (policy.blockCriticalPrivateKeys && hasCriticalPrivateKey)) {
    return {
      verdict: 'blocked',
      findings,
      processedContent: rawContent,
      redactedCount: 0,
    };
  }

  if (policy.mode === 'auto_redact') {
    return {
      verdict: 'redacted',
      findings,
      processedContent: processed,
      redactedCount,
    };
  }

  return {
    verdict: 'warned',
    findings,
    processedContent: rawContent,
    redactedCount: 0,
  };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeMountPath(rawPath: string): { mountPath: string; filename: string } | null {
  const cleaned = rawPath.trim().replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\0') || !SAFE_PATH_RE.test(cleaned)) {
    return null;
  }
  const parts = cleaned.split('/').filter(Boolean);
  const filename = parts[parts.length - 1];
  if (!filename || filename.length > 120) return null;
  return { mountPath: cleaned, filename };
}

function executeCacheCleanupForDevice(
  uid: string,
  actorEmail: string,
  role: EnclaveRole,
  device: EnclaveDeviceRecord,
  targets: CleanupTarget[],
  dryRun: boolean,
  isAutomated: boolean
) {
  const latestMetric = device.metricsHistory[device.metricsHistory.length - 1];
  const currentReclaimable = latestMetric ? latestMetric.cacheReclaimableMb : 160;

  // Locate actual stale cache/tmp artifacts in the device's Enclave Network Drive namespace
  const deviceCacheEntries = [...enclaveFiles.values()].filter(
    (f) =>
      f.ownerUid === uid &&
      f.deviceUuid === device.uuid &&
      (f.isCacheArtifact ||
        f.mountPath.endsWith('.tmp') ||
        f.mountPath.endsWith('.cache') ||
        f.mountPath.startsWith('cache/'))
  );

  let vfsReclaimedBytes = 0;
  const removedPaths: string[] = [];
  for (const file of deviceCacheEntries) {
    vfsReclaimedBytes += file.sizeBytes;
    removedPaths.push(file.mountPath);
    if (!dryRun && targets.includes('enclave_vfs_stale')) {
      enclaveFiles.delete(file.id);
    }
  }

  const targetWeights: Record<CleanupTarget, number> = {
    app_cache: 0.42,
    dalvik_art_tmp: 0.24,
    thumbnail_cache: 0.18,
    log_rotation: 0.1,
    enclave_vfs_stale: 0.06,
  };
  const ratio = Math.min(
    0.92,
    targets.reduce((sum, t) => sum + (targetWeights[t] ?? 0.1), 0)
  );
  const estimatedDeviceReclaimedMb = Math.max(
    12,
    Math.round(currentReclaimable * ratio + vfsReclaimedBytes / (1024 * 1024))
  );

  const adbEndpoint =
    device.transport === 'usb'
      ? device.usbSerial || 'usb-device'
      : `${device.lanHost}:${device.adbPort}`;

  const adbCleanupPlan: string[] = [];
  if (targets.includes('app_cache')) {
    adbCleanupPlan.push(`adb -s ${adbEndpoint} shell pm trim-caches ${Math.max(256, estimatedDeviceReclaimedMb)}M`);
  }
  if (targets.includes('dalvik_art_tmp')) {
    adbCleanupPlan.push(`adb -s ${adbEndpoint} shell cmd package bg-dexopt-job`);
  }
  if (targets.includes('thumbnail_cache')) {
    adbCleanupPlan.push(`adb -s ${adbEndpoint} shell rm -rf /sdcard/Android/data/*/cache/image_manager_disk_cache`);
  }
  if (targets.includes('log_rotation')) {
    adbCleanupPlan.push(`adb -s ${adbEndpoint} logcat -c`);
  }
  if (targets.includes('enclave_vfs_stale')) {
    adbCleanupPlan.push(`enclave-vfs purge --device=${device.uuid} --removed=${removedPaths.length}`);
  }

  if (!dryRun) {
    const now = new Date().toISOString();
    device.lastCleanupAt = now;
    device.totalReclaimedMb = Number((device.totalReclaimedMb + estimatedDeviceReclaimedMb).toFixed(1));
    if (latestMetric) {
      device.metricsHistory.push({
        ...latestMetric,
        timestamp: now,
        cacheReclaimableMb: Math.max(14, Math.round(latestMetric.cacheReclaimableMb - estimatedDeviceReclaimedMb * 0.85)),
        storageFreeGb: Number(
          (latestMetric.storageFreeGb + estimatedDeviceReclaimedMb / 1024).toFixed(2)
        ),
        ramUsedMb: Math.max(
          512,
          Math.round(latestMetric.ramUsedMb - Math.min(280, estimatedDeviceReclaimedMb * 0.25))
        ),
      });
      if (device.metricsHistory.length > 24) {
        device.metricsHistory.shift();
      }
    }

    appendAudit({
      ownerUid: uid,
      deviceUuid: device.uuid,
      actor: actorEmail,
      role,
      action: isAutomated ? 'AUTO_CACHE_CLEANUP' : 'CACHE_CLEANUP',
      summary: `${isAutomated ? 'Auto' : 'Manual'} cleanup on ${device.deviceLabel} reclaimed ~${estimatedDeviceReclaimedMb} MB (${removedPaths.length} VFS cache files removed, targets: ${targets.join(', ')}).`,
    });
  }

  return {
    dryRun,
    automated: isAutomated,
    deviceUuid: device.uuid,
    deviceLabel: device.deviceLabel,
    reclaimedMb: estimatedDeviceReclaimedMb,
    removedVfsCacheFiles: removedPaths,
    targets,
    adbCleanupPlan,
    executedAt: new Date().toISOString(),
  };
}

export function registerEnclaveDriveRoutes(
  app: Express,
  rootDir: string,
  getAppBaseUrl: (req: Request) => string
) {
  const firebaseApiKey = loadFirebaseWebApiKey(rootDir);

  // ── 1. RBAC State, Privilege-Drop & Scoped Mount Grants ──
  app.get('/api/enclave/rbac/state', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required to inspect Enclave RBAC.' });
      return;
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    res.json({
      owner: {
        uid: ctx.user.uid,
        email: ctx.user.email,
        displayName: ctx.user.displayName,
      },
      activeSessionRole: ws.activeSessionRole,
      effectiveRole: ctx.effectiveRole,
      permissions: [...ROLE_PERMISSIONS[ctx.effectiveRole]],
      delegateGrants: ws.delegateGrants.map((g) => ({
        id: g.id,
        label: g.label,
        role: g.role,
        deviceUuid: g.deviceUuid,
        tokenPreview: g.tokenPreview,
        createdAt: g.createdAt,
        revokedAt: g.revokedAt,
      })),
    });
  });

  app.post('/api/enclave/rbac/session-role', async (req: Request, res: Response) => {
    const user = await verifyFirebaseBearer(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Google sign-in required to change active session role.' });
      return;
    }

    // Scoped delegate tokens cannot alter workspace session roles
    if (req.header('x-enclave-mount-token')) {
      res.status(403).json({ error: 'Scoped device mount tokens cannot modify RBAC session roles.' });
      return;
    }

    const { role } = req.body as { role?: EnclaveRole };
    if (!role || !ALLOWED_ROLES.has(role)) {
      res.status(400).json({ error: 'Invalid RBAC role specified.' });
      return;
    }

    const ws = getOrCreateWorkspace(user.uid);
    ws.activeSessionRole = role;
    appendAudit({
      ownerUid: user.uid,
      deviceUuid: 'enclave-rbac',
      actor: user.email,
      role,
      action: 'RBAC_UPDATED',
      summary: `Workspace RBAC session posture set to "${role}" (${ROLE_PERMISSIONS[role].size} permissions active).`,
    });

    res.json({
      activeSessionRole: ws.activeSessionRole,
      permissions: [...ROLE_PERMISSIONS[ws.activeSessionRole]],
    });
  });

  app.post('/api/enclave/rbac/grants', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'rbac:manage')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot issue mount access grants (owner_admin required).`,
      });
      return;
    }

    const { label, role, deviceUuid } = req.body as {
      label?: string;
      role?: Exclude<EnclaveRole, 'owner_admin'>;
      deviceUuid?: string | null;
    };

    const cleanLabel = (label || '').trim().slice(0, 64);
    if (cleanLabel.length < 2) {
      res.status(400).json({ error: 'Grant label must be at least 2 characters.' });
      return;
    }
    if (!role || !['enclave_operator', 'dlp_auditor', 'readonly_mount'].includes(role)) {
      res.status(400).json({ error: 'Delegate grant role must be enclave_operator, dlp_auditor, or readonly_mount.' });
      return;
    }

    const rawToken = `enc_${crypto.randomBytes(18).toString('base64url')}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const grant: DelegateGrantRecord = {
      id: crypto.randomUUID(),
      label: cleanLabel,
      role,
      deviceUuid: deviceUuid?.trim() || null,
      tokenPreview: `${rawToken.slice(0, 8)}••••${rawToken.slice(-4)}`,
      tokenHash,
      createdAt: new Date().toISOString(),
      revokedAt: null,
    };

    const ws = getOrCreateWorkspace(ctx.user.uid);
    ws.delegateGrants.unshift(grant);
    if (ws.delegateGrants.length > 25) {
      ws.delegateGrants.length = 25;
    }

    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: grant.deviceUuid || 'shared-enclave',
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'RBAC_UPDATED',
      summary: `Issued scoped mount grant "${cleanLabel}" (${role}) ${grant.deviceUuid ? `for device ${grant.deviceUuid.slice(0, 8)}` : 'across enclave'}.`,
    });

    res.status(201).json({
      grant: {
        id: grant.id,
        label: grant.label,
        role: grant.role,
        deviceUuid: grant.deviceUuid,
        tokenPreview: grant.tokenPreview,
        createdAt: grant.createdAt,
        revokedAt: null,
      },
      mountTokenOnce: rawToken,
    });
  });

  app.post('/api/enclave/rbac/grants/:id/revoke', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'rbac:manage')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot revoke mount grants.`,
      });
      return;
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    const grant = ws.delegateGrants.find((g) => g.id === req.params.id);
    if (!grant) {
      res.status(404).json({ error: 'Mount grant not found.' });
      return;
    }

    grant.revokedAt = new Date().toISOString();
    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: grant.deviceUuid || 'shared-enclave',
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'RBAC_UPDATED',
      summary: `Revoked mount grant "${grant.label}" (${grant.role}).`,
    });

    res.json({ ok: true, id: grant.id, revokedAt: grant.revokedAt });
  });

  // ── 2. Data Loss Prevention (DLP) Policy & Inspection Engine ──
  app.get('/api/enclave/dlp/policy', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'dlp:read')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot view DLP policies.`,
      });
      return;
    }
    const ws = getOrCreateWorkspace(ctx.user.uid);
    res.json({ policy: ws.dlpPolicy });
  });

  app.put('/api/enclave/dlp/policy', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'dlp:write')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot modify DLP policy (owner_admin required).`,
      });
      return;
    }

    const body = req.body as Partial<DlpPolicyState>;
    const ws = getOrCreateWorkspace(ctx.user.uid);

    if (body.mode && ALLOWED_DLP_MODES.has(body.mode)) {
      ws.dlpPolicy.mode = body.mode;
    }
    if (typeof body.blockCriticalPrivateKeys === 'boolean') {
      ws.dlpPolicy.blockCriticalPrivateKeys = body.blockCriticalPrivateKeys;
    }
    if (body.detectors && typeof body.detectors === 'object') {
      ws.dlpPolicy.detectors = {
        privateKey: Boolean(body.detectors.privateKey ?? ws.dlpPolicy.detectors.privateKey),
        apiKeysAndTokens: Boolean(
          body.detectors.apiKeysAndTokens ?? ws.dlpPolicy.detectors.apiKeysAndTokens
        ),
        credentials: Boolean(body.detectors.credentials ?? ws.dlpPolicy.detectors.credentials),
        piiAndSsn: Boolean(body.detectors.piiAndSsn ?? ws.dlpPolicy.detectors.piiAndSsn),
      };
    }
    if (Array.isArray(body.blockedPatterns)) {
      ws.dlpPolicy.blockedPatterns = body.blockedPatterns
        .map((p) => String(p).trim().slice(0, 120))
        .filter((p) => p.length >= 2)
        .slice(0, 20);
    }
    ws.dlpPolicy.updatedAt = new Date().toISOString();

    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: 'enclave-dlp',
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'DLP_POLICY_UPDATED',
      summary: `Updated DLP mode="${ws.dlpPolicy.mode}" with ${ws.dlpPolicy.blockedPatterns.length} custom pattern(s).`,
    });

    res.json({ policy: ws.dlpPolicy });
  });

  app.post('/api/enclave/dlp/scan', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'dlp:read')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot run DLP scans.`,
      });
      return;
    }
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!content) {
      res.status(400).json({ error: 'Sample content is required to evaluate DLP rules.' });
      return;
    }
    const ws = getOrCreateWorkspace(ctx.user.uid);
    const result = inspectDlpContent(content.slice(0, 256 * 1024), ws.dlpPolicy);
    res.json(result);
  });

  // ── 3. Secure Enclave Network Drive Mount Explorer ──
  app.get('/api/enclave/drive/files', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required to access the Enclave Network Drive.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'drive:read')) {
      res.status(403).json({ error: 'RBAC denied: drive:read permission required.' });
      return;
    }

    const filterDevice = typeof req.query.deviceUuid === 'string' ? req.query.deviceUuid.trim() : '';
    const baseUrl = getAppBaseUrl(req);
    const files = [...enclaveFiles.values()]
      .filter((f) => {
        if (f.ownerUid !== ctx.user.uid) return false;
        if (ctx.grantDeviceUuid && f.deviceUuid !== ctx.grantDeviceUuid) return false;
        if (filterDevice && f.deviceUuid !== filterDevice) return false;
        return true;
      })
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map((f) => ({
        id: f.id,
        deviceUuid: f.deviceUuid,
        mountPath: f.mountPath,
        filename: f.filename,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        dlpVerdict: f.dlpVerdict,
        dlpFindingsCount: f.dlpFindingsCount,
        isCacheArtifact: f.isCacheArtifact,
        uploadedBy: f.uploadedBy,
        uploadedAt: f.uploadedAt,
        downloadUrl: `${baseUrl}/api/enclave/drive/files/${f.id}`,
      }));

    res.json({
      effectiveRole: ctx.effectiveRole,
      mountEndpoint: `${baseUrl}/api/enclave/drive/files`,
      totalFiles: files.length,
      totalBytes: files.reduce((acc, f) => acc + f.sizeBytes, 0),
      files,
    });
  });

  app.post('/api/enclave/drive/files', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'drive:write')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" has read/audit access only and cannot write to the Enclave Network Drive.`,
      });
      return;
    }

    const { deviceUuid, mountPath, content, mimeType, isCacheArtifact } = req.body as {
      deviceUuid?: string;
      mountPath?: string;
      content?: string;
      mimeType?: string;
      isCacheArtifact?: boolean;
    };

    const parsedPath = sanitizeMountPath(mountPath || '');
    if (!parsedPath) {
      res.status(400).json({
        error: 'Invalid mountPath. Use relative paths with letters, digits, slashes, dots, dashes, or underscores.',
      });
      return;
    }

    if (typeof content !== 'string' || content.length === 0) {
      res.status(400).json({ error: 'Non-empty file content is required.' });
      return;
    }

    const rawBytes = Buffer.byteLength(content, 'utf-8');
    if (rawBytes > 2 * 1024 * 1024) {
      res.status(413).json({ error: 'Enclave drive upload exceeds 2 MB per-file sandbox cap.' });
      return;
    }

    const targetUuid = (deviceUuid || 'shared-enclave').trim().slice(0, 64);
    if (ctx.grantDeviceUuid && ctx.grantDeviceUuid !== targetUuid) {
      res.status(403).json({ error: 'Scoped device mount token is not authorized for this device share.' });
      return;
    }

    const device = targetUuid !== 'shared-enclave' ? enclaveDevices.get(targetUuid) : null;
    if (targetUuid !== 'shared-enclave' && (!device || device.ownerUid !== ctx.user.uid)) {
      res.status(404).json({ error: 'Target mounted device UUID not found.' });
      return;
    }

    if (device) {
      if (device.status === 'revoked') {
        res.status(403).json({ error: 'Device mount access has been revoked.' });
        return;
      }
      if (device.mountAccessLevel === 'read_only') {
        res.status(403).json({
          error: `Mount ACL for "${device.deviceLabel}" is locked to read_only. Switch ACL to read_write or isolated_sync before uploading.`,
        });
        return;
      }
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    const dlpResult = inspectDlpContent(content, ws.dlpPolicy);

    if (dlpResult.verdict === 'blocked') {
      appendAudit({
        ownerUid: ctx.user.uid,
        deviceUuid: targetUuid,
        actor: ctx.user.email,
        role: ctx.effectiveRole,
        action: 'DLP_BLOCKED',
        summary: `DLP blocked upload of "${parsedPath.mountPath}" (${dlpResult.findings.map((f) => f.category).join(', ')}).`,
      });
      res.status(422).json({
        error: 'Upload blocked by Enclave Data Loss Prevention (DLP) policy.',
        dlp: dlpResult,
      });
      return;
    }

    const finalContent = dlpResult.processedContent;
    const finalBytes = Buffer.byteLength(finalContent, 'utf-8');
    const sha256 = crypto.createHash('sha256').update(finalContent, 'utf-8').digest('hex');

    // Enforce bounded storage per user (max 60 files)
    const ownedFiles = [...enclaveFiles.values()].filter((f) => f.ownerUid === ctx.user.uid);
    if (ownedFiles.length >= 60) {
      const oldest = ownedFiles.sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt))[0];
      if (oldest) enclaveFiles.delete(oldest.id);
    }

    const entry: EnclaveDriveFile = {
      id: crypto.randomUUID(),
      ownerUid: ctx.user.uid,
      deviceUuid: targetUuid,
      mountPath: parsedPath.mountPath,
      filename: parsedPath.filename,
      mimeType: typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim().slice(0, 80) : 'text/plain',
      content: finalContent,
      sizeBytes: finalBytes,
      sha256,
      dlpVerdict: dlpResult.verdict === 'warned' ? 'warned' : dlpResult.verdict === 'redacted' ? 'redacted' : 'clean',
      dlpFindingsCount: dlpResult.findings.length,
      isCacheArtifact:
        Boolean(isCacheArtifact) ||
        parsedPath.mountPath.endsWith('.tmp') ||
        parsedPath.mountPath.endsWith('.cache') ||
        parsedPath.mountPath.startsWith('cache/'),
      uploadedBy: ctx.user.email,
      uploadedAt: new Date().toISOString(),
    };

    enclaveFiles.set(entry.id, entry);

    if (dlpResult.verdict === 'redacted') {
      appendAudit({
        ownerUid: ctx.user.uid,
        deviceUuid: targetUuid,
        actor: ctx.user.email,
        role: ctx.effectiveRole,
        action: 'DLP_REDACTED',
        summary: `Auto-redacted ${dlpResult.redactedCount} sensitive token(s) in "${entry.mountPath}" before mounting.`,
      });
    } else if (dlpResult.verdict === 'warned') {
      appendAudit({
        ownerUid: ctx.user.uid,
        deviceUuid: targetUuid,
        actor: ctx.user.email,
        role: ctx.effectiveRole,
        action: 'DLP_WARNING',
        summary: `Mounted "${entry.mountPath}" with ${dlpResult.findings.length} DLP audit warning(s).`,
      });
    } else {
      appendAudit({
        ownerUid: ctx.user.uid,
        deviceUuid: targetUuid,
        actor: ctx.user.email,
        role: ctx.effectiveRole,
        action: 'DRIVE_UPLOADED',
        summary: `Mounted "${entry.mountPath}" (${finalBytes} bytes, sha256:${sha256.slice(0, 12)}) onto ${targetUuid}.`,
      });
    }

    res.status(201).json({
      file: {
        id: entry.id,
        deviceUuid: entry.deviceUuid,
        mountPath: entry.mountPath,
        filename: entry.filename,
        mimeType: entry.mimeType,
        sizeBytes: entry.sizeBytes,
        sha256: entry.sha256,
        dlpVerdict: entry.dlpVerdict,
        dlpFindingsCount: entry.dlpFindingsCount,
        isCacheArtifact: entry.isCacheArtifact,
        uploadedBy: entry.uploadedBy,
        uploadedAt: entry.uploadedAt,
      },
      dlp: {
        verdict: dlpResult.verdict,
        findings: dlpResult.findings,
        redactedCount: dlpResult.redactedCount,
      },
    });
  });

  app.get('/api/enclave/drive/files/:id', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'drive:read')) {
      res.status(403).json({ error: 'RBAC denied: drive:read required.' });
      return;
    }

    const entry = enclaveFiles.get(req.params.id);
    if (!entry || entry.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Enclave drive file not found.' });
      return;
    }
    if (ctx.grantDeviceUuid && entry.deviceUuid !== ctx.grantDeviceUuid) {
      res.status(403).json({ error: 'Scoped mount token cannot read this device share.' });
      return;
    }

    res.setHeader('Content-Type', `${entry.mimeType}; charset=utf-8`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${entry.filename}"`);
    res.send(entry.content);
  });

  app.delete('/api/enclave/drive/files/:id', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'drive:delete')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot delete files from the Enclave Network Drive.`,
      });
      return;
    }

    const entry = enclaveFiles.get(req.params.id);
    if (!entry || entry.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Enclave drive file not found.' });
      return;
    }

    const device = entry.deviceUuid !== 'shared-enclave' ? enclaveDevices.get(entry.deviceUuid) : null;
    if (device && device.mountAccessLevel === 'read_only') {
      res.status(403).json({ error: `Cannot delete files while "${device.deviceLabel}" mount ACL is read_only.` });
      return;
    }

    enclaveFiles.delete(entry.id);
    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: entry.deviceUuid,
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'DRIVE_DELETED',
      summary: `Deleted "${entry.mountPath}" from Enclave Network Drive.`,
    });

    res.json({ ok: true, id: entry.id });
  });

  app.post('/api/enclave/drive/mount-acl', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'drive:acl')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot alter device mount ACLs (owner_admin required).`,
      });
      return;
    }

    const { deviceUuid, mountAccessLevel, quotaMb } = req.body as {
      deviceUuid?: string;
      mountAccessLevel?: MountAccessLevel;
      quotaMb?: number;
    };

    const device = deviceUuid ? enclaveDevices.get(deviceUuid) : null;
    if (!device || device.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (!mountAccessLevel || !ALLOWED_MOUNT_ACLS.has(mountAccessLevel)) {
      res.status(400).json({ error: 'Invalid mountAccessLevel.' });
      return;
    }

    device.mountAccessLevel = mountAccessLevel;
    if (typeof quotaMb === 'number') {
      device.quotaMb = Math.round(clampNum(quotaMb, 64, 65536, device.quotaMb));
    }

    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: device.uuid,
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'MOUNT_ACL_UPDATED',
      summary: `Set "${device.deviceLabel}" network drive mount ACL to ${device.mountAccessLevel} (quota ${device.quotaMb} MB).`,
    });

    res.json({ device });
  });

  // ── 4. USB & Wireless ADB Devices, Live Optimization Metrics & Automated Cache Cleanup ──
  app.get('/api/enclave/devices', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required to manage ADB & mounted devices.' });
      return;
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    const devices = [...enclaveDevices.values()]
      .filter((d) => d.ownerUid === ctx.user.uid)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const audit = hasPermission(ctx.effectiveRole, 'audit:read')
      ? enclaveAuditLog.filter((e) => e.ownerUid === ctx.user.uid).slice(0, 60)
      : [];

    res.json({
      effectiveRole: ctx.effectiveRole,
      cleanupPolicy: ws.cleanupPolicy,
      devices,
      auditLog: audit,
    });
  });

  app.post('/api/enclave/devices/register', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:register')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot register USB or Wireless ADB devices.`,
      });
      return;
    }

    const {
      deviceLabel,
      platform,
      transport,
      lanHost,
      adbPort,
      pairingPort,
      usbVendorId,
      usbProductId,
      usbSerial,
      mountAccessLevel,
    } = req.body as {
      deviceLabel?: string;
      platform?: EnclaveDeviceRecord['platform'];
      transport?: DeviceTransport;
      lanHost?: string;
      adbPort?: number;
      pairingPort?: number;
      usbVendorId?: string;
      usbProductId?: string;
      usbSerial?: string;
      mountAccessLevel?: MountAccessLevel;
    };

    const cleanLabel = (deviceLabel || '').trim().slice(0, 64);
    if (cleanLabel.length < 2) {
      res.status(400).json({ error: 'Device label must be at least 2 characters.' });
      return;
    }

    const safeTransport: DeviceTransport = transport === 'usb' ? 'usb' : 'wireless';
    const safePlatform =
      platform && ALLOWED_PLATFORMS.has(platform) ? platform : 'android';
    const cleanHost = (lanHost || '192.168.1.50').trim();
    if (safeTransport === 'wireless' && !SAFE_HOST_RE.test(cleanHost)) {
      res.status(400).json({ error: 'Invalid LAN host or IP address format.' });
      return;
    }

    const cleanSerial =
      usbSerial && SAFE_HEX_ID_RE.test(usbSerial.trim())
        ? usbSerial.trim()
        : safeTransport === 'usb'
          ? `USB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
          : undefined;
    const cleanVendor =
      usbVendorId && SAFE_HEX_ID_RE.test(usbVendorId.trim()) ? usbVendorId.trim() : undefined;
    const cleanProduct =
      usbProductId && SAFE_HEX_ID_RE.test(usbProductId.trim()) ? usbProductId.trim() : undefined;

    const safeAdbPort = Math.trunc(clampNum(adbPort, 1024, 65535, 5555));
    const safePairingPort = Math.trunc(clampNum(pairingPort, 1024, 65535, 37411));
    const safeAcl =
      mountAccessLevel && ALLOWED_MOUNT_ACLS.has(mountAccessLevel)
        ? mountAccessLevel
        : 'read_write';

    const uuid = crypto.randomUUID();
    const verificationCode = String(crypto.randomInt(100000, 999999));
    const now = new Date().toISOString();
    const baseUrl = getAppBaseUrl(req);
    const targetRef =
      safeTransport === 'usb'
        ? cleanSerial || 'usb-device'
        : `${cleanHost}:${safeAdbPort}`;

    const initialMetric: DeviceMetricPoint = {
      timestamp: now,
      cpuPercent: safeTransport === 'usb' ? 18 : 22,
      ramUsedMb: 3420,
      ramTotalMb: 8192,
      storageFreeGb: 46.8,
      storageTotalGb: 128,
      cacheReclaimableMb: 310,
      batteryPercent: safeTransport === 'usb' ? 92 : 78,
      tempCelsius: 33.4,
      adbLatencyMs: safeTransport === 'usb' ? 3.2 : 14.5,
      networkThroughputKbps: safeTransport === 'usb' ? 42000 : 18500,
      source: safeTransport === 'usb' ? 'webusb_probe' : 'companion_probe',
    };

    const record: EnclaveDeviceRecord = {
      uuid,
      ownerUid: ctx.user.uid,
      ownerEmail: ctx.user.email,
      deviceLabel: cleanLabel,
      platform: safePlatform,
      transport: safeTransport,
      usbVendorId: cleanVendor,
      usbProductId: cleanProduct,
      usbSerial: cleanSerial,
      lanHost: cleanHost,
      adbPort: safeAdbPort,
      pairingPort: safePairingPort,
      verificationCode,
      // USB physical handshakes are approved on explicit WebUSB/cable pick; wireless requires 6-digit consent
      status: safeTransport === 'usb' ? 'approved' : 'pending_consent',
      mountAccessLevel: safeAcl,
      quotaMb: 2048,
      mountNamespace: `/enclave/${uuid.slice(0, 8)}`,
      createdAt: now,
      consentedAt: safeTransport === 'usb' ? now : null,
      lastHeartbeatAt: safeTransport === 'usb' ? now : null,
      revokedAt: null,
      lastCleanupAt: null,
      totalReclaimedMb: 0,
      adbCommands: {
        pair: `adb pair ${cleanHost}:${safePairingPort} ${verificationCode}`,
        connect: `adb connect ${cleanHost}:${safeAdbPort}`,
        usbBridge: `adb -s ${targetRef} tcpip ${safeAdbPort}`,
        trimCaches: `adb -s ${targetRef} shell pm trim-caches 512M`,
        mountManifest: `${baseUrl}/api/enclave/drive/files?deviceUuid=${uuid}`,
      },
      metricsHistory: [initialMetric],
    };

    enclaveDevices.set(uuid, record);
    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: uuid,
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'DEVICE_REGISTERED',
      summary: `Registered ${safeTransport.toUpperCase()} ADB device "${cleanLabel}" (${safePlatform}) -> mount ${record.mountNamespace} [${safeAcl}].`,
    });

    res.status(201).json({ device: record });
  });

  app.post('/api/enclave/devices/:uuid/consent', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:register')) {
      res.status(403).json({ error: `RBAC denied for role "${ctx.effectiveRole}".` });
      return;
    }

    const record = enclaveDevices.get(req.params.uuid);
    if (!record || record.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (record.status === 'revoked') {
      res.status(400).json({ error: 'Device pairing was revoked. Register a new session.' });
      return;
    }

    const { consentConfirmed, verificationCode } = req.body as {
      consentConfirmed?: boolean;
      verificationCode?: string;
    };
    if (!consentConfirmed || String(verificationCode || '').trim() !== record.verificationCode) {
      res.status(400).json({ error: 'Explicit consent and matching 6-digit pairing code are required.' });
      return;
    }

    const now = new Date().toISOString();
    record.status = 'approved';
    record.consentedAt = now;
    record.lastHeartbeatAt = now;

    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: record.uuid,
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'CONSENT_APPROVED',
      summary: `Verified ${record.transport.toUpperCase()} ADB mutual consent for "${record.deviceLabel}". Network drive mount active.`,
    });

    res.json({ device: record });
  });

  app.post('/api/enclave/devices/:uuid/metrics', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:cleanup')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot publish device telemetry.`,
      });
      return;
    }

    const device = enclaveDevices.get(req.params.uuid);
    if (!device || device.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (device.status !== 'approved') {
      res.status(400).json({ error: 'Approve device pairing consent before streaming optimization metrics.' });
      return;
    }

    const body = req.body as Partial<DeviceMetricPoint>;
    const now = new Date().toISOString();
    const point: DeviceMetricPoint = {
      timestamp: now,
      cpuPercent: Number(clampNum(body.cpuPercent, 1, 100, 24).toFixed(1)),
      ramUsedMb: Math.round(clampNum(body.ramUsedMb, 256, 65536, 3600)),
      ramTotalMb: Math.round(clampNum(body.ramTotalMb, 1024, 131072, 8192)),
      storageFreeGb: Number(clampNum(body.storageFreeGb, 0.2, 4096, 46.2).toFixed(2)),
      storageTotalGb: Number(clampNum(body.storageTotalGb, 4, 8192, 128).toFixed(1)),
      cacheReclaimableMb: Math.round(clampNum(body.cacheReclaimableMb, 0, 32768, 280)),
      batteryPercent: Math.round(clampNum(body.batteryPercent, 0, 100, 82)),
      tempCelsius: Number(clampNum(body.tempCelsius, 15, 95, 34.2).toFixed(1)),
      adbLatencyMs: Number(clampNum(body.adbLatencyMs, 0.5, 2000, device.transport === 'usb' ? 3.5 : 14).toFixed(1)),
      networkThroughputKbps: Math.round(clampNum(body.networkThroughputKbps, 64, 1000000, 22400)),
      source:
        body.source === 'webusb_probe' || body.source === 'bench_telemetry'
          ? body.source
          : 'companion_probe',
    };

    device.lastHeartbeatAt = now;
    device.metricsHistory.push(point);
    if (device.metricsHistory.length > 24) {
      device.metricsHistory.shift();
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    let autoCleanupResult: ReturnType<typeof executeCacheCleanupForDevice> | null = null;

    if (
      ws.cleanupPolicy.autoCleanupEnabled &&
      point.cacheReclaimableMb >= ws.cleanupPolicy.cacheThresholdMb &&
      device.mountAccessLevel !== 'read_only'
    ) {
      autoCleanupResult = executeCacheCleanupForDevice(
        ctx.user.uid,
        ctx.user.email,
        ctx.effectiveRole,
        device,
        ws.cleanupPolicy.targets,
        false,
        true
      );
    }

    res.json({
      device,
      latestMetric: device.metricsHistory[device.metricsHistory.length - 1],
      autoCleanupTriggered: Boolean(autoCleanupResult),
      autoCleanupResult,
    });
  });

  app.post('/api/enclave/devices/:uuid/cleanup', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:cleanup')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot trigger device cache cleanup routines.`,
      });
      return;
    }

    const device = enclaveDevices.get(req.params.uuid);
    if (!device || device.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (device.status !== 'approved') {
      res.status(400).json({ error: 'Device must be active/approved to execute cleanup routines.' });
      return;
    }
    if (device.mountAccessLevel === 'read_only' && !req.body?.dryRun) {
      res.status(403).json({
        error: `Mount ACL for "${device.deviceLabel}" is read_only. Run with dryRun or switch ACL to read_write.`,
      });
      return;
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    const requestedTargets = Array.isArray(req.body?.targets)
      ? (req.body.targets as string[]).filter((t): t is CleanupTarget =>
          ALLOWED_CLEANUP_TARGETS.has(t as CleanupTarget)
        )
      : [];

    const targets: CleanupTarget[] =
      requestedTargets.length > 0 ? requestedTargets : ws.cleanupPolicy.targets;
    const dryRun = Boolean(req.body?.dryRun);

    const result = executeCacheCleanupForDevice(
      ctx.user.uid,
      ctx.user.email,
      ctx.effectiveRole,
      device,
      targets,
      dryRun,
      false
    );

    res.json({ device, result });
  });

  app.put('/api/enclave/cleanup/rules', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:cleanup')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot update cleanup automation rules.`,
      });
      return;
    }

    const ws = getOrCreateWorkspace(ctx.user.uid);
    const body = req.body as Partial<CleanupPolicyState>;

    if (typeof body.autoCleanupEnabled === 'boolean') {
      ws.cleanupPolicy.autoCleanupEnabled = body.autoCleanupEnabled;
    }
    if (typeof body.cacheThresholdMb === 'number') {
      ws.cleanupPolicy.cacheThresholdMb = Math.round(
        clampNum(body.cacheThresholdMb, 32, 32768, ws.cleanupPolicy.cacheThresholdMb)
      );
    }
    if (typeof body.intervalMinutes === 'number') {
      ws.cleanupPolicy.intervalMinutes = Math.round(
        clampNum(body.intervalMinutes, 5, 1440, ws.cleanupPolicy.intervalMinutes)
      );
    }
    if (Array.isArray(body.targets)) {
      const cleanTargets = body.targets.filter((t): t is CleanupTarget =>
        ALLOWED_CLEANUP_TARGETS.has(t as CleanupTarget)
      );
      if (cleanTargets.length > 0) {
        ws.cleanupPolicy.targets = cleanTargets;
      }
    }
    ws.cleanupPolicy.updatedAt = new Date().toISOString();

    res.json({ cleanupPolicy: ws.cleanupPolicy });
  });

  app.post('/api/enclave/devices/:uuid/revoke', async (req: Request, res: Response) => {
    const ctx = await resolveAuthContext(req, firebaseApiKey);
    if (!ctx) {
      res.status(401).json({ error: 'Google sign-in required.' });
      return;
    }
    if (!hasPermission(ctx.effectiveRole, 'device:revoke')) {
      res.status(403).json({
        error: `RBAC denied: role "${ctx.effectiveRole}" cannot revoke devices (owner_admin required).`,
      });
      return;
    }

    const device = enclaveDevices.get(req.params.uuid);
    if (!device || device.ownerUid !== ctx.user.uid) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }

    device.status = 'revoked';
    device.revokedAt = new Date().toISOString();
    device.mountAccessLevel = 'read_only';

    appendAudit({
      ownerUid: ctx.user.uid,
      deviceUuid: device.uuid,
      actor: ctx.user.email,
      role: ctx.effectiveRole,
      action: 'DEVICE_REVOKED',
      summary: `Revoked ${device.transport.toUpperCase()} ADB access and locked drive mount for "${device.deviceLabel}".`,
    });

    res.json({ device });
  });
}
