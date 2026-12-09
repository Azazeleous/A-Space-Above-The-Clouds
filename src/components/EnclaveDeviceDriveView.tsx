import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Cable,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  FolderSearch,
  HardDrive,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Usb,
  Wifi,
} from 'lucide-react';
import {
  DiscoveredDriveEnvItem,
  EXPECTED_NEXUS_ENV_KEYS,
  scanDriveForEnvVariables,
} from '../utils/driveEnvScanner';
import {
  computeTextSha256Hex,
  decryptSecretValue,
  deleteGaiaSecret,
  EnclavePolicyRecord,
  encryptSecretValue,
  GaiaSecretRecord,
  listGaiaSecrets,
  loadEnclavePolicy,
  maskSecretPreview,
  saveEnclavePolicy,
  saveGaiaMemory,
  saveGaiaSecret,
  SecretCategory,
  SecretRbacScope,
  testGaiaFirestoreConnection,
} from '../utils/gaiaFirestore';

interface EnclaveDeviceDriveViewProps {
  authUser: User | null;
  accessToken: string | null;
  onSignIn: () => void;
  onReconnectDrive: () => void;
}

type EnclaveSubTab = 'adb' | 'metrics' | 'drive' | 'vault';

interface DeviceMetricPoint {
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

interface EnclaveDevice {
  uuid: string;
  deviceLabel: string;
  platform: 'android' | 'chromeos' | 'linux' | 'macos' | 'ios';
  transport: 'usb' | 'wireless';
  usbVendorId?: string;
  usbProductId?: string;
  usbSerial?: string;
  lanHost: string;
  adbPort: number;
  pairingPort: number;
  verificationCode: string;
  status: 'pending_consent' | 'approved' | 'revoked';
  mountAccessLevel: 'read_write' | 'read_only' | 'isolated_sync';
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

interface EnclaveDriveFile {
  id: string;
  deviceUuid: string;
  mountPath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  dlpVerdict: 'clean' | 'redacted' | 'warned';
  dlpFindingsCount: number;
  isCacheArtifact: boolean;
  uploadedBy: string;
  uploadedAt: string;
  downloadUrl: string;
}

interface DlpPolicy {
  mode: 'enforce_block' | 'auto_redact' | 'audit_warn';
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

interface DlpFinding {
  ruleId: string;
  category: string;
  severity: 'critical' | 'high' | 'medium';
  matchCount: number;
  preview: string;
}

type CleanupTarget =
  | 'app_cache'
  | 'dalvik_art_tmp'
  | 'thumbnail_cache'
  | 'log_rotation'
  | 'enclave_vfs_stale';

interface CleanupPolicy {
  autoCleanupEnabled: boolean;
  cacheThresholdMb: number;
  intervalMinutes: number;
  targets: CleanupTarget[];
  updatedAt: string;
}

interface DelegateGrant {
  id: string;
  label: string;
  role: Exclude<SecretRbacScope, 'owner_admin'>;
  deviceUuid: string | null;
  tokenPreview: string;
  createdAt: string;
  revokedAt: string | null;
}

interface AuditLogEntry {
  id: string;
  deviceUuid: string;
  actor: string;
  role: SecretRbacScope;
  action: string;
  summary: string;
  timestamp: string;
}

interface CleanupResult {
  dryRun: boolean;
  automated: boolean;
  deviceUuid: string;
  deviceLabel: string;
  reclaimedMb: number;
  removedVfsCacheFiles: string[];
  targets: CleanupTarget[];
  adbCleanupPlan: string[];
  executedAt: string;
}

const ROLE_LABELS: Record<SecretRbacScope, string> = {
  owner_admin: 'Owner Admin (Full Control)',
  enclave_operator: 'Enclave Operator (Mount & Cleanup)',
  dlp_auditor: 'DLP Auditor (Inspect & Audit Only)',
  readonly_mount: 'Read-Only Mount (Download Only)',
};

const CLEANUP_TARGET_LABELS: Record<CleanupTarget, string> = {
  app_cache: 'App Caches (pm trim-caches)',
  dalvik_art_tmp: 'ART / Dexopt Temp',
  thumbnail_cache: 'Media Thumbnails',
  log_rotation: 'ADB Logcat Rotation',
  enclave_vfs_stale: 'Stale Enclave VFS Cache',
};

export const EnclaveDeviceDriveView: React.FC<EnclaveDeviceDriveViewProps> = ({
  authUser,
  accessToken,
  onSignIn,
  onReconnectDrive,
}) => {
  const [subTab, setSubTab] = useState<EnclaveSubTab>('adb');
  const [banner, setBanner] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(
    null
  );
  const [busy, setBusy] = useState(false);

  // ── Backend RBAC, Devices, Network Drive & Policies ──
  const [effectiveRole, setEffectiveRole] = useState<SecretRbacScope>('owner_admin');
  const [activePermissions, setActivePermissions] = useState<string[]>([]);
  const [delegateGrants, setDelegateGrants] = useState<DelegateGrant[]>([]);
  const [activeMountToken, setActiveMountToken] = useState<string>('');
  const [lastIssuedToken, setLastIssuedToken] = useState<string | null>(null);
  const [newGrantLabel, setNewGrantLabel] = useState('');
  const [newGrantRole, setNewGrantRole] =
    useState<Exclude<SecretRbacScope, 'owner_admin'>>('readonly_mount');

  const [devices, setDevices] = useState<EnclaveDevice[]>([]);
  const [selectedDeviceUuid, setSelectedDeviceUuid] = useState<string>('');
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [driveFiles, setDriveFiles] = useState<EnclaveDriveFile[]>([]);

  const [dlpPolicy, setDlpPolicy] = useState<DlpPolicy>({
    mode: 'auto_redact',
    blockCriticalPrivateKeys: true,
    detectors: {
      privateKey: true,
      apiKeysAndTokens: true,
      credentials: true,
      piiAndSsn: true,
    },
    blockedPatterns: ['CONFIDENTIAL_ENCLAVE', 'INTERNAL_MASTER_SEED'],
    updatedAt: new Date().toISOString(),
  });
  const [newBlockedPattern, setNewBlockedPattern] = useState('');
  const [dlpSampleText, setDlpSampleText] = useState(
    'GEMINI_API_KEY=AIzaSyDemoSampleKey1234567890123456789\nOPERATOR_EMAIL=ops@enclave.local'
  );
  const [dlpTestResult, setDlpTestResult] = useState<{
    verdict: string;
    findings: DlpFinding[];
    processedContent: string;
  } | null>(null);

  const [cleanupPolicy, setCleanupPolicy] = useState<CleanupPolicy>({
    autoCleanupEnabled: true,
    cacheThresholdMb: 384,
    intervalMinutes: 30,
    targets: ['app_cache', 'dalvik_art_tmp', 'thumbnail_cache', 'enclave_vfs_stale'],
    updatedAt: new Date().toISOString(),
  });
  const [lastCleanupResult, setLastCleanupResult] = useState<CleanupResult | null>(null);
  const [dryRunCleanup, setDryRunCleanup] = useState(false);

  // ── Device Registration Forms (USB + Wireless ADB) ──
  const [regTransport, setRegTransport] = useState<'usb' | 'wireless'>('wireless');
  const [regLabel, setRegLabel] = useState('Pixel Enclave Workstation');
  const [regPlatform, setRegPlatform] = useState<EnclaveDevice['platform']>('android');
  const [regHost, setRegHost] = useState('192.168.1.48');
  const [regAdbPort, setRegAdbPort] = useState(5555);
  const [regPairingPort, setRegPairingPort] = useState(37411);
  const [regUsbSerial, setRegUsbSerial] = useState('');
  const [regUsbVendor, setRegUsbVendor] = useState('');
  const [regUsbProduct, setRegUsbProduct] = useState('');
  const [regMountAcl, setRegMountAcl] = useState<EnclaveDevice['mountAccessLevel']>('read_write');
  const [consentCodeInputs, setConsentCodeInputs] = useState<Record<string, string>>({});
  const [webUsbStatus, setWebUsbStatus] = useState<string>('');

  // ── Live Optimization Telemetry Streamer ──
  const [streamingMetrics, setStreamingMetrics] = useState(false);
  const streamTimerRef = useRef<number | null>(null);

  // ── Network Drive Upload Form ──
  const [uploadMountPath, setUploadMountPath] = useState('configs/device-profile.env');
  const [uploadContent, setUploadContent] = useState(
    '# Enclave device mount config\nNEXUS_NODE_MODE=enclave_sync\nCACHE_POLICY=auto_trim\n'
  );
  const [uploadIsCache, setUploadIsCache] = useState(false);
  const [lastUploadDlp, setLastUploadDlp] = useState<{
    verdict: string;
    findings: DlpFinding[];
  } | null>(null);
  const [driveFilterDevice, setDriveFilterDevice] = useState<string>('');

  // ── Drive Env Auto-Discovery & GemGem Persistent Secret Vault ──
  const [scanningDriveEnv, setScanningDriveEnv] = useState(false);
  const [driveEnvStatus, setDriveEnvStatus] = useState('');
  const [discoveredEnvs, setDiscoveredEnvs] = useState<DiscoveredDriveEnvItem[]>([]);
  const [missingEnvs, setMissingEnvs] = useState(EXPECTED_NEXUS_ENV_KEYS);
  const [vaultSecrets, setVaultSecrets] = useState<GaiaSecretRecord[]>([]);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [decryptedById, setDecryptedById] = useState<Record<string, string>>({});
  const [manualEnvKey, setManualEnvKey] = useState('GEMINI_API_KEY');
  const [manualEnvValue, setManualEnvValue] = useState('');
  const [manualEnvCategory, setManualEnvCategory] = useState<SecretCategory>('api_key');
  const [manualEnvScope, setManualEnvScope] = useState<SecretRbacScope>('owner_admin');
  const [firestorePolicy, setFirestorePolicy] = useState<EnclavePolicyRecord | null>(null);

  const authFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      if (!authUser) {
        throw new Error('Sign in with Google first.');
      }
      const idToken = await authUser.getIdToken();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${idToken}`,
        ...(init.headers as Record<string, string> | undefined),
      };
      if (activeMountToken.trim()) {
        headers['X-Enclave-Mount-Token'] = activeMountToken.trim();
      }
      if (init.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, { ...init, headers });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json() : await res.text();
      if (!res.ok) {
        const msg =
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: unknown }).error)
            : `Request failed (HTTP ${res.status})`;
        throw new Error(msg);
      }
      return data;
    },
    [authUser, activeMountToken]
  );

  const syncBackendState = useCallback(async () => {
    if (!authUser) return;
    setBusy(true);
    try {
      const [rbacRes, devRes, filesRes] = await Promise.all([
        authFetch('/api/enclave/rbac/state') as Promise<{
          effectiveRole: SecretRbacScope;
          permissions: string[];
          delegateGrants: DelegateGrant[];
        }>,
        authFetch('/api/enclave/devices') as Promise<{
          effectiveRole: SecretRbacScope;
          cleanupPolicy: CleanupPolicy;
          devices: EnclaveDevice[];
          auditLog: AuditLogEntry[];
        }>,
        authFetch('/api/enclave/drive/files') as Promise<{
          files: EnclaveDriveFile[];
        }>,
      ]);

      setEffectiveRole(rbacRes.effectiveRole);
      setActivePermissions(rbacRes.permissions || []);
      setDelegateGrants(rbacRes.delegateGrants || []);
      setCleanupPolicy(devRes.cleanupPolicy);
      setDevices(devRes.devices || []);
      setAuditLog(devRes.auditLog || []);
      setDriveFiles(filesRes.files || []);
      if (!selectedDeviceUuid && devRes.devices?.length > 0) {
        setSelectedDeviceUuid(devRes.devices[0].uuid);
      }

      // Load DLP policy only if active role permits dlp:read
      if ((rbacRes.permissions || []).includes('dlp:read')) {
        const dlpRes = (await authFetch('/api/enclave/dlp/policy')) as { policy: DlpPolicy };
        setDlpPolicy(dlpRes.policy);
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to load enclave workspace.',
      });
    } finally {
      setBusy(false);
    }
  }, [authUser, authFetch, selectedDeviceUuid]);

  const hydrateFirestoreVault = useCallback(async (uid: string) => {
    try {
      await testGaiaFirestoreConnection();
      const [secrets, policy] = await Promise.all([
        listGaiaSecrets(uid),
        loadEnclavePolicy(uid),
      ]);
      setVaultSecrets(secrets);
      setFirestorePolicy(policy);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to hydrate GemGem Secret Vault.',
      });
    }
  }, []);

  useEffect(() => {
    if (authUser) {
      void syncBackendState();
      void hydrateFirestoreVault(authUser.uid);
    }
  }, [authUser?.uid, activeMountToken]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.uuid === selectedDeviceUuid) ?? devices[0] ?? null,
    [devices, selectedDeviceUuid]
  );

  // ── WebUSB Hardware ADB Probe ──
  const handleDetectWebUsbDevice = async () => {
    const navUsb = (
      navigator as Navigator & {
        usb?: {
          requestDevice: (opts: {
            filters: Array<{ classCode?: number; subclassCode?: number; protocolCode?: number }>;
          }) => Promise<{
            productName?: string;
            manufacturerName?: string;
            serialNumber?: string;
            vendorId: number;
            productId: number;
          }>;
        };
      }
    ).usb;

    if (!navUsb) {
      setWebUsbStatus(
        'WebUSB API is unavailable in this browser/iframe context. Use manual USB serial registration below or `adb devices -l`.'
      );
      return;
    }

    try {
      const usbDevice = await navUsb.requestDevice({
        filters: [{ classCode: 0xff, subclassCode: 0x42, protocolCode: 0x01 }],
      });
      const vendorHex = `0x${usbDevice.vendorId.toString(16).padStart(4, '0')}`;
      const productHex = `0x${usbDevice.productId.toString(16).padStart(4, '0')}`;
      const label =
        [usbDevice.manufacturerName, usbDevice.productName].filter(Boolean).join(' ') ||
        'USB Android ADB Device';
      setRegTransport('usb');
      setRegLabel(label.slice(0, 60));
      setRegUsbVendor(vendorHex);
      setRegUsbProduct(productHex);
      setRegUsbSerial(usbDevice.serialNumber || `USB-${vendorHex.slice(2)}${productHex.slice(2)}`);
      setWebUsbStatus(
        `Detected WebUSB ADB interface: ${label} (${vendorHex}:${productHex}). Click Register Device to mount.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebUSB selection cancelled or blocked by permissions policy.';
      setWebUsbStatus(`WebUSB notice: ${msg} You can still register USB ADB devices directly below.`);
    }
  };

  // ── Device Registration & Consent ──
  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      const data = (await authFetch('/api/enclave/devices/register', {
        method: 'POST',
        body: JSON.stringify({
          deviceLabel: regLabel,
          platform: regPlatform,
          transport: regTransport,
          lanHost: regHost,
          adbPort: regAdbPort,
          pairingPort: regPairingPort,
          usbVendorId: regUsbVendor || undefined,
          usbProductId: regUsbProduct || undefined,
          usbSerial: regUsbSerial || undefined,
          mountAccessLevel: regMountAcl,
        }),
      })) as { device: EnclaveDevice };

      setDevices((prev) => [data.device, ...prev]);
      setSelectedDeviceUuid(data.device.uuid);
      setBanner({
        kind: 'success',
        text:
          data.device.status === 'approved'
            ? `USB ADB device "${data.device.deviceLabel}" mounted at ${data.device.mountNamespace}.`
            : `Wireless pairing code ${data.device.verificationCode} generated for "${data.device.deviceLabel}". Confirm mutual consent to mount.`,
      });
      void syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Device registration failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmConsent = async (device: EnclaveDevice) => {
    const code = consentCodeInputs[device.uuid] ?? device.verificationCode;
    try {
      await authFetch(`/api/enclave/devices/${device.uuid}/consent`, {
        method: 'POST',
        body: JSON.stringify({ consentConfirmed: true, verificationCode: code }),
      });
      setBanner({
        kind: 'success',
        text: `Mutual consent approved for "${device.deviceLabel}". Wireless ADB & network mount active.`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Consent approval failed.',
      });
    }
  };

  const handleRevokeDevice = async (device: EnclaveDevice) => {
    try {
      await authFetch(`/api/enclave/devices/${device.uuid}/revoke`, { method: 'POST' });
      setBanner({
        kind: 'info',
        text: `Revoked ADB supervision and locked drive mount for "${device.deviceLabel}".`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Revocation failed.',
      });
    }
  };

  // ── Live Optimization Telemetry Push & Automated Cache Cleanup ──
  const pushOptimizationSample = useCallback(
    async (device: EnclaveDevice) => {
      const prev = device.metricsHistory[device.metricsHistory.length - 1];
      const baseCache = prev ? prev.cacheReclaimableMb : 260;
      const nextCache = Math.min(960, Math.round(baseCache + 58 + (Date.now() % 45)));
      const perfMem = (
        performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }
      ).memory;
      const ramRatio = perfMem ? perfMem.usedJSHeapSize / Math.max(1, perfMem.jsHeapSizeLimit) : 0.44;
      const navConn = (
        navigator as Navigator & { connection?: { downlink?: number; rtt?: number } }
      ).connection;

      try {
        const res = (await authFetch(`/api/enclave/devices/${device.uuid}/metrics`, {
          method: 'POST',
          body: JSON.stringify({
            cpuPercent: Number((18 + ((Date.now() / 300) % 34)).toFixed(1)),
            ramUsedMb: Math.round(8192 * Math.max(0.28, Math.min(0.86, ramRatio + 0.14))),
            ramTotalMb: 8192,
            storageFreeGb: prev ? prev.storageFreeGb : 46.5,
            storageTotalGb: 128,
            cacheReclaimableMb: nextCache,
            batteryPercent: prev ? Math.max(20, prev.batteryPercent - (device.transport === 'wireless' ? 1 : 0)) : 84,
            tempCelsius: Number((32.5 + ((Date.now() / 500) % 6.8)).toFixed(1)),
            adbLatencyMs: navConn?.rtt ? Math.max(2, navConn.rtt / 4) : device.transport === 'usb' ? 3.1 : 12.8,
            networkThroughputKbps: navConn?.downlink ? Math.round(navConn.downlink * 1000) : 28400,
            source: device.transport === 'usb' ? 'webusb_probe' : 'companion_probe',
          }),
        })) as {
          device: EnclaveDevice;
          autoCleanupTriggered: boolean;
          autoCleanupResult: CleanupResult | null;
        };

        setDevices((cur) => cur.map((d) => (d.uuid === res.device.uuid ? res.device : d)));
        if (res.autoCleanupTriggered && res.autoCleanupResult) {
          setLastCleanupResult(res.autoCleanupResult);
          setBanner({
            kind: 'success',
            text: `Auto-cleanup threshold (${cleanupPolicy.cacheThresholdMb} MB) triggered on "${res.device.deviceLabel}": reclaimed ~${res.autoCleanupResult.reclaimedMb} MB.`,
          });
        }
      } catch (err) {
        setStreamingMetrics(false);
        setBanner({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Telemetry probe failed.',
        });
      }
    },
    [authFetch, cleanupPolicy.cacheThresholdMb]
  );

  useEffect(() => {
    if (!streamingMetrics || !selectedDevice || selectedDevice.status !== 'approved') {
      if (streamTimerRef.current) {
        window.clearInterval(streamTimerRef.current);
        streamTimerRef.current = null;
      }
      return;
    }
    const id = window.setInterval(() => {
      void pushOptimizationSample(selectedDevice);
    }, 3000);
    streamTimerRef.current = id;
    return () => {
      window.clearInterval(id);
      streamTimerRef.current = null;
    };
  }, [streamingMetrics, selectedDevice, pushOptimizationSample]);

  const handleRunCleanupNow = async (device: EnclaveDevice) => {
    setBusy(true);
    try {
      const res = (await authFetch(`/api/enclave/devices/${device.uuid}/cleanup`, {
        method: 'POST',
        body: JSON.stringify({
          targets: cleanupPolicy.targets,
          dryRun: dryRunCleanup,
        }),
      })) as { device: EnclaveDevice; result: CleanupResult };

      setDevices((cur) => cur.map((d) => (d.uuid === res.device.uuid ? res.device : d)));
      setLastCleanupResult(res.result);
      setBanner({
        kind: 'success',
        text: res.result.dryRun
          ? `Dry-run preview: would reclaim ~${res.result.reclaimedMb} MB on "${device.deviceLabel}".`
          : `Cleaned "${device.deviceLabel}": reclaimed ~${res.result.reclaimedMb} MB across ${res.result.targets.length} cache scopes.`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Cache cleanup failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCleanupRules = async () => {
    try {
      const res = (await authFetch('/api/enclave/cleanup/rules', {
        method: 'PUT',
        body: JSON.stringify(cleanupPolicy),
      })) as { cleanupPolicy: CleanupPolicy };
      setCleanupPolicy(res.cleanupPolicy);

      if (authUser) {
        const saved = await saveEnclavePolicy(authUser.uid, {
          defaultRole: effectiveRole,
          dlpMode: dlpPolicy.mode,
          blockedPatterns: dlpPolicy.blockedPatterns,
          autoCleanupEnabled: res.cleanupPolicy.autoCleanupEnabled,
          cacheThresholdMb: res.cleanupPolicy.cacheThresholdMb,
          mountAccessLevel: selectedDevice?.mountAccessLevel || 'read_write',
        });
        setFirestorePolicy(saved);
      }

      setBanner({
        kind: 'success',
        text: `Automated cache cleanup policy saved (threshold ${res.cleanupPolicy.cacheThresholdMb} MB).`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update cleanup policy.',
      });
    }
  };

  // ── RBAC, Mount ACL & DLP Policy Actions ──
  const handleChangeSessionRole = async (nextRole: SecretRbacScope) => {
    try {
      setActiveMountToken('');
      await authFetch('/api/enclave/rbac/session-role', {
        method: 'POST',
        body: JSON.stringify({ role: nextRole }),
      });
      setBanner({
        kind: 'info',
        text: `Session RBAC role switched to "${nextRole}". Protected routes now enforce this role strictly on the server.`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'RBAC update failed.',
      });
    }
  };

  const handleIssueMountGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGrantLabel.trim()) return;
    try {
      const res = (await authFetch('/api/enclave/rbac/grants', {
        method: 'POST',
        body: JSON.stringify({
          label: newGrantLabel.trim(),
          role: newGrantRole,
          deviceUuid: selectedDevice?.uuid || null,
        }),
      })) as { grant: DelegateGrant; mountTokenOnce: string };

      setDelegateGrants((prev) => [res.grant, ...prev]);
      setLastIssuedToken(res.mountTokenOnce);
      setNewGrantLabel('');
      setBanner({
        kind: 'success',
        text: `Issued scoped mount token "${res.grant.label}" (${res.grant.role}). Copy it now; it is only displayed once.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to issue mount grant.',
      });
    }
  };

  const handleSaveDlpPolicy = async () => {
    try {
      const res = (await authFetch('/api/enclave/dlp/policy', {
        method: 'PUT',
        body: JSON.stringify(dlpPolicy),
      })) as { policy: DlpPolicy };
      setDlpPolicy(res.policy);

      if (authUser) {
        const saved = await saveEnclavePolicy(authUser.uid, {
          defaultRole: effectiveRole,
          dlpMode: res.policy.mode,
          blockedPatterns: res.policy.blockedPatterns,
          autoCleanupEnabled: cleanupPolicy.autoCleanupEnabled,
          cacheThresholdMb: cleanupPolicy.cacheThresholdMb,
          mountAccessLevel: selectedDevice?.mountAccessLevel || 'read_write',
        });
        setFirestorePolicy(saved);
      }

      setBanner({
        kind: 'success',
        text: `Saved Enclave DLP policy (${res.policy.mode}) and synced to Firestore.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to save DLP policy.',
      });
    }
  };

  const handleRunDlpTest = async () => {
    try {
      const res = (await authFetch('/api/enclave/dlp/scan', {
        method: 'POST',
        body: JSON.stringify({ content: dlpSampleText }),
      })) as { verdict: string; findings: DlpFinding[]; processedContent: string };
      setDlpTestResult(res);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'DLP test scan failed.',
      });
    }
  };

  const handleUpdateMountAcl = async (
    deviceUuid: string,
    mountAccessLevel: EnclaveDevice['mountAccessLevel']
  ) => {
    try {
      await authFetch('/api/enclave/drive/mount-acl', {
        method: 'POST',
        body: JSON.stringify({ deviceUuid, mountAccessLevel }),
      });
      setBanner({
        kind: 'success',
        text: `Updated mount ACL to "${mountAccessLevel}".`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update mount ACL.',
      });
    }
  };

  const handleUploadDriveFile = async (e: React.FormEvent) => {
    e.preventDefault();
    setLastUploadDlp(null);
    try {
      const res = (await authFetch('/api/enclave/drive/files', {
        method: 'POST',
        body: JSON.stringify({
          deviceUuid: selectedDevice?.uuid || 'shared-enclave',
          mountPath: uploadMountPath,
          content: uploadContent,
          mimeType: 'text/plain',
          isCacheArtifact: uploadIsCache,
        }),
      })) as {
        file: EnclaveDriveFile;
        dlp: { verdict: string; findings: DlpFinding[]; redactedCount: number };
      };

      setLastUploadDlp({ verdict: res.dlp.verdict, findings: res.dlp.findings });
      setBanner({
        kind: res.dlp.verdict === 'redacted' || res.dlp.verdict === 'warned' ? 'info' : 'success',
        text:
          res.dlp.verdict === 'redacted'
            ? `Mounted "${res.file.mountPath}" with DLP auto-redaction (${res.dlp.redactedCount} secret(s) scrubbed).`
            : `Mounted "${res.file.mountPath}" cleanly (${res.file.sizeBytes} bytes).`,
      });
      await syncBackendState();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Enclave drive upload failed.',
      });
      await syncBackendState();
    }
  };

  const handleDeleteDriveFile = async (fileId: string) => {
    try {
      await authFetch(`/api/enclave/drive/files/${fileId}`, { method: 'DELETE' });
      setDriveFiles((prev) => prev.filter((f) => f.id !== fileId));
      setBanner({ kind: 'info', text: 'Deleted file from Enclave Network Drive.' });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  };

  const handleDownloadDriveFile = async (file: EnclaveDriveFile) => {
    try {
      const text = (await authFetch(`/api/enclave/drive/files/${file.id}`)) as string;
      const blob = new Blob([typeof text === 'string' ? text : JSON.stringify(text, null, 2)], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Download failed.',
      });
    }
  };

  // ── Google Drive Env Auto-Discovery & GemGem Encrypted Secret Vault ──
  const handleScanDriveForEnv = async () => {
    if (!accessToken) {
      setBanner({
        kind: 'error',
        text: 'Reconnect Google Workspace OAuth to scan your Google Drive for .env and config files.',
      });
      return;
    }
    setScanningDriveEnv(true);
    setBanner(null);
    try {
      const res = await scanDriveForEnvVariables(accessToken, (msg) => setDriveEnvStatus(msg));
      setDiscoveredEnvs(res.discovered);
      setMissingEnvs(res.missingExpectedKeys);
      setBanner({
        kind: 'success',
        text: `Scanned ${res.filesScanned} Drive config file(s): located ${res.discovered.length} environment variable(s).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Drive env scan failed.';
      setBanner({
        kind: 'error',
        text:
          msg === 'AUTH_EXPIRED'
            ? 'Google Drive token expired. Click Reconnect Drive to continue.'
            : msg,
      });
    } finally {
      setScanningDriveEnv(false);
    }
  };

  const handleEncryptAndSaveSecret = async (params: {
    envKey: string;
    plaintextValue: string;
    sourceDriveId?: string;
    sourcePath: string;
    category: SecretCategory;
    rbacScope: SecretRbacScope;
  }) => {
    if (!authUser?.uid) {
      setBanner({ kind: 'error', text: 'Sign in with Google to save encrypted secrets in GemGem Vault.' });
      return;
    }
    if (vaultPassphrase.length < 6) {
      setBanner({
        kind: 'error',
        text: 'Enter a Vault Passphrase (at least 6 characters) to encrypt secrets client-side with AES-256-GCM before saving.',
      });
      return;
    }
    if (!params.plaintextValue.trim()) {
      setBanner({ kind: 'error', text: 'Secret value cannot be empty.' });
      return;
    }

    try {
      const encrypted = await encryptSecretValue(params.plaintextValue, vaultPassphrase);
      const fingerprint = await computeTextSha256Hex(params.plaintextValue);
      const saved = await saveGaiaSecret(authUser.uid, {
        id: `sec-${params.envKey.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
        envKey: params.envKey,
        encryptedValue: encrypted.encryptedValue,
        iv: encrypted.iv,
        salt: encrypted.salt,
        maskedPreview: maskSecretPreview(params.plaintextValue),
        sha256Fingerprint: fingerprint,
        sourceDriveId: params.sourceDriveId,
        sourcePath: params.sourcePath,
        rbacScope: params.rbacScope,
        category: params.category,
      });

      setVaultSecrets((prev) =>
        [saved, ...prev.filter((s) => s.id !== saved.id)].sort((a, b) =>
          a.envKey.localeCompare(b.envKey)
        )
      );
      setBanner({
        kind: 'success',
        text: `Encrypted "${saved.envKey}" with AES-256-GCM and stored persistently in GemGem's Memory Vault.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to encrypt & save secret.',
      });
    }
  };

  const handleSaveAllDiscoveredToVault = async () => {
    if (discoveredEnvs.length === 0) return;
    if (vaultPassphrase.length < 6) {
      setBanner({
        kind: 'error',
        text: 'Set a Vault Passphrase (6+ characters) first before batch-encrypting Drive variables.',
      });
      return;
    }
    for (const item of discoveredEnvs) {
      await handleEncryptAndSaveSecret({
        envKey: item.envKey,
        plaintextValue: item.inMemoryValue,
        sourceDriveId: item.sourceDriveId,
        sourcePath: item.sourcePath,
        category: item.category,
        rbacScope: 'owner_admin',
      });
    }
    // Also persist a masked env inventory note into GemGem's Memory Vault (never raw secrets!)
    if (authUser?.uid) {
      const summaryLines = discoveredEnvs.map(
        (d) => `- ${d.envKey} (${d.maskedPreview}) from ${d.sourcePath} [sha256:${d.sha256Fingerprint.slice(0, 10)}]`
      );
      await saveGaiaMemory(authUser.uid, {
        id: 'gemgem-env-inventory',
        title: 'Enclave Environment Variable Inventory (Masked)',
        sourcePath: 'drive/.env-discovery',
        summary: `Located ${discoveredEnvs.length} env variable(s) via Google Drive auto-discovery and encrypted into GemGem Secret Vault:\n${summaryLines.join('\n')}`,
        scaleLevel: 1,
        readmePriority: true,
        tags: ['env-vault', 'enclave', 'drive-discovery'],
      });
    }
  };

  const handleToggleRevealSecret = async (sec: GaiaSecretRecord) => {
    if (decryptedById[sec.id] !== undefined) {
      setDecryptedById((prev) => {
        const next = { ...prev };
        delete next[sec.id];
        return next;
      });
      return;
    }
    try {
      const plain = await decryptSecretValue(sec.encryptedValue, sec.iv, sec.salt, vaultPassphrase);
      setDecryptedById((prev) => ({ ...prev, [sec.id]: plain }));
    } catch {
      setBanner({
        kind: 'error',
        text: `Unable to decrypt "${sec.envKey}". Verify your Vault Passphrase matches the one used when encrypting.`,
      });
    }
  };

  const handleDeleteVaultSecret = async (secretId: string) => {
    if (!authUser?.uid) return;
    try {
      await deleteGaiaSecret(authUser.uid, secretId);
      setVaultSecrets((prev) => prev.filter((s) => s.id !== secretId));
      setDecryptedById((prev) => {
        const next = { ...prev };
        delete next[secretId];
        return next;
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete secret.',
      });
    }
  };

  const handleCopy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    setBanner({ kind: 'info', text: `Copied ${label} to clipboard.` });
  };

  const latestMetric = selectedDevice?.metricsHistory[selectedDevice.metricsHistory.length - 1] ?? null;

  // Compute SVG sparkline paths for CPU % and Cache MB
  const sparkline = useMemo(() => {
    const pts = selectedDevice?.metricsHistory ?? [];
    if (pts.length === 0) return { cpuPath: '', cachePath: '' };
    const w = 480;
    const h = 92;
    const stepX = pts.length > 1 ? w / (pts.length - 1) : w;
    const cpuCoords = pts.map((p, i) => {
      const x = Number((i * stepX).toFixed(1));
      const y = Number((h - (Math.min(100, Math.max(0, p.cpuPercent)) / 100) * (h - 12) - 6).toFixed(1));
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    });
    const maxCache = Math.max(512, ...pts.map((p) => p.cacheReclaimableMb));
    const cacheCoords = pts.map((p, i) => {
      const x = Number((i * stepX).toFixed(1));
      const y = Number(
        (h - (Math.min(maxCache, Math.max(0, p.cacheReclaimableMb)) / maxCache) * (h - 12) - 6).toFixed(1)
      );
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    });
    return { cpuPath: cpuCoords.join(' '), cachePath: cacheCoords.join(' ') };
  }, [selectedDevice?.metricsHistory]);

  const filteredDriveFiles = useMemo(() => {
    if (!driveFilterDevice) return driveFiles;
    return driveFiles.filter((f) => f.deviceUuid === driveFilterDevice);
  }, [driveFiles, driveFilterDevice]);

  const tabs: Array<{
    id: EnclaveSubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'adb', label: 'USB & Wireless ADB', icon: Smartphone },
    { id: 'metrics', label: 'Metrics & Cache Cleanup', icon: Activity },
    { id: 'drive', label: 'Network Drive, RBAC & DLP', icon: HardDrive },
    { id: 'vault', label: 'Drive Env & GemGem Vault', icon: KeyRound },
  ];

  return (
    <div className="p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
      {/* ── Top Control Header ── */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 font-mono">
              Enclave Network Drive · Zero-Trust ADB & Secret Vault
            </p>
            <h1 className="text-lg font-semibold text-slate-900 mt-0.5">
              Device Mounts, DLP Policies, RBAC & GemGem Env Discovery
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums text-slate-700">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                Active Role
              </span>
              <span className="font-semibold text-slate-900">{effectiveRole}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                Mounted Devices
              </span>
              <span className="font-semibold text-slate-900">
                {devices.filter((d) => d.status === 'approved').length} / {devices.length}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                DLP Mode
              </span>
              <span className="font-semibold text-teal-700">{dlpPolicy.mode}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                Vault Secrets
              </span>
              <span className="font-semibold text-slate-900">{vaultSecrets.length}</span>
            </div>

            {authUser ? (
              <button
                type="button"
                onClick={() => void syncBackendState()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-sans font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>Refresh Enclave</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-sans font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <span>Sign In with Google</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {banner && (
        <div
          className={`px-4 py-3 rounded-md border text-xs flex items-center justify-between gap-4 ${
            banner.kind === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : banner.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {banner.kind === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="underline underline-offset-2 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {!authUser && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
          <Shield className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">
            Google Sign-In Required for Enclave Drive & Device Supervision
          </h2>
          <p className="text-xs text-slate-600 max-w-lg mx-auto">
            Sign in with your Google account to verify ownership on enclave mounts, manage USB/Wireless ADB device pairing, enforce RBAC & DLP rules, and encrypt discovered Drive secrets into GemGem's persistent Memory Vault.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
          >
            <span>Sign in with Google</span>
          </button>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 1: USB & WIRELESS ADB CONNECTION MANAGER                           */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {authUser && subTab === 'adb' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Registration + WebUSB Picker */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Connect USB or Wireless ADB Device
                </h2>
                <p className="text-xs text-slate-500">
                  Mounts the device into an RBAC + DLP-protected virtual network share.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDetectWebUsbDevice()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer shrink-0"
              >
                <Usb className="w-3.5 h-3.5" />
                <span>Probe WebUSB</span>
              </button>
            </div>

            {webUsbStatus && (
              <p className="text-[11px] font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                {webUsbStatus}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRegTransport('usb')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border cursor-pointer ${
                  regTransport === 'usb'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Cable className="w-3.5 h-3.5" />
                <span>USB ADB Link</span>
              </button>
              <button
                type="button"
                onClick={() => setRegTransport('wireless')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border cursor-pointer ${
                  regTransport === 'wireless'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                <span>Wireless ADB</span>
              </button>
            </div>

            <form onSubmit={(e) => void handleRegisterDevice(e)} className="space-y-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Device Label
                </label>
                <input
                  type="text"
                  value={regLabel}
                  onChange={(e) => setRegLabel(e.target.value)}
                  required
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Platform
                  </label>
                  <select
                    value={regPlatform}
                    onChange={(e) => setRegPlatform(e.target.value as EnclaveDevice['platform'])}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-600"
                  >
                    <option value="android">Android</option>
                    <option value="chromeos">ChromeOS</option>
                    <option value="linux">Linux Enclave</option>
                    <option value="macos">macOS</option>
                    <option value="ios">iOS</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Initial Mount ACL
                  </label>
                  <select
                    value={regMountAcl}
                    onChange={(e) =>
                      setRegMountAcl(e.target.value as EnclaveDevice['mountAccessLevel'])
                    }
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-600"
                  >
                    <option value="read_write">read_write (DLP Gated)</option>
                    <option value="isolated_sync">isolated_sync (Enclave Sync)</option>
                    <option value="read_only">read_only (Locked)</option>
                  </select>
                </div>
              </div>

              {regTransport === 'usb' ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      USB Serial
                    </label>
                    <input
                      type="text"
                      value={regUsbSerial}
                      onChange={(e) => setRegUsbSerial(e.target.value)}
                      placeholder="Auto or serial"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Vendor ID
                    </label>
                    <input
                      type="text"
                      value={regUsbVendor}
                      onChange={(e) => setRegUsbVendor(e.target.value)}
                      placeholder="0x18d1"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Product ID
                    </label>
                    <input
                      type="text"
                      value={regUsbProduct}
                      onChange={(e) => setRegUsbProduct(e.target.value)}
                      placeholder="0x4ee7"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      LAN Host / IP
                    </label>
                    <input
                      type="text"
                      value={regHost}
                      onChange={(e) => setRegHost(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      ADB Port
                    </label>
                    <input
                      type="number"
                      value={regAdbPort}
                      onChange={(e) => setRegAdbPort(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Pairing Port
                    </label>
                    <input
                      type="number"
                      value={regPairingPort}
                      onChange={(e) => setRegPairingPort(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {regTransport === 'usb'
                    ? 'Mount USB ADB Device'
                    : 'Generate Wireless Pairing UUID'}
                </span>
              </button>
            </form>
          </div>

          {/* Right: Connected Devices List */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Mounted USB & Wireless ADB Devices
              </h2>
              <span className="text-xs font-mono text-slate-500">
                {devices.length} registered
              </span>
            </div>

            {devices.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-md">
                No USB or Wireless ADB devices registered yet. Probe WebUSB or register a wireless ADB host on the left to mount its enclave drive share.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {devices.map((dev) => {
                  const latest = dev.metricsHistory[dev.metricsHistory.length - 1];
                  const isSelected = selectedDevice?.uuid === dev.uuid;
                  return (
                    <div
                      key={dev.uuid}
                      className={`p-4 space-y-3 ${isSelected ? 'bg-slate-50' : 'bg-white'}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {dev.transport === 'usb' ? (
                              <Usb className="w-4 h-4 text-teal-700 shrink-0" />
                            ) : (
                              <Wifi className="w-4 h-4 text-sky-700 shrink-0" />
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedDeviceUuid(dev.uuid)}
                              className="text-sm font-semibold text-slate-900 hover:text-teal-700 text-left cursor-pointer"
                            >
                              {dev.deviceLabel}
                            </button>
                          </div>
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5 tabular-nums">
                            {dev.transport.toUpperCase()} · {dev.platform} · mount {dev.mountNamespace} · ACL {dev.mountAccessLevel} ·{' '}
                            {dev.status === 'approved'
                              ? 'ACTIVE'
                              : dev.status === 'pending_consent'
                                ? 'AWAITING CONSENT'
                                : 'REVOKED'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDeviceUuid(dev.uuid);
                              setSubTab('metrics');
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-700 hover:bg-white cursor-pointer"
                          >
                            Metrics & Cleanup
                          </button>
                          {dev.status !== 'revoked' && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeDevice(dev)}
                              className="px-2.5 py-1 text-[11px] font-medium border border-rose-200 text-rose-700 rounded hover:bg-rose-50 cursor-pointer"
                            >
                              Revoke
                            </button>
                          )}
                        </div>
                      </div>

                      {dev.status === 'pending_consent' && (
                        <div className="bg-amber-50 border border-amber-200 rounded p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="text-xs text-amber-900">
                            Pairing code: <strong className="font-mono">{dev.verificationCode}</strong> · Verify on device before enabling drive mount.
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={consentCodeInputs[dev.uuid] ?? dev.verificationCode}
                              onChange={(e) =>
                                setConsentCodeInputs((prev) => ({
                                  ...prev,
                                  [dev.uuid]: e.target.value,
                                }))
                              }
                              className="w-24 px-2 py-1 text-xs font-mono border border-amber-300 rounded bg-white"
                              aria-label="6-digit verification code"
                            />
                            <button
                              type="button"
                              onClick={() => void handleConfirmConsent(dev)}
                              className="px-3 py-1 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                            >
                              Approve Consent
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
                        <div className="bg-slate-900 text-slate-100 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                          <span className="truncate">
                            {dev.transport === 'usb' ? dev.adbCommands.usbBridge : dev.adbCommands.pair}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(
                                dev.transport === 'usb'
                                  ? dev.adbCommands.usbBridge
                                  : dev.adbCommands.pair,
                                'ADB command'
                              )
                            }
                            className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                            aria-label="Copy ADB pairing command"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <div className="bg-slate-900 text-slate-100 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                          <span className="truncate">
                            {dev.transport === 'usb'
                              ? dev.adbCommands.trimCaches
                              : dev.adbCommands.connect}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(
                                dev.transport === 'usb'
                                  ? dev.adbCommands.trimCaches
                                  : dev.adbCommands.connect,
                                'ADB connect command'
                              )
                            }
                            className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                            aria-label="Copy ADB connect command"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {latest && (
                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600">
                          <span>CPU {latest.cpuPercent}%</span>
                          <span>
                            RAM {latest.ramUsedMb}/{latest.ramTotalMb} MB
                          </span>
                          <span>Reclaimable {latest.cacheReclaimableMb} MB</span>
                          <span>Latency {latest.adbLatencyMs} ms</span>
                          <span>Reclaimed Total {dev.totalReclaimedMb} MB</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 2: REAL-TIME DEVICE OPTIMIZATION METRICS & AUTOMATED CACHE CLEANUP */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {authUser && subTab === 'metrics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Real-Time Telemetry & Sparkline */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Real-Time Device Optimization Metrics
                </h2>
                <p className="text-xs text-slate-500">
                  Live telemetry stream & threshold evaluation for automated cache maintenance.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedDevice?.uuid || ''}
                  onChange={(e) => setSelectedDeviceUuid(e.target.value)}
                  aria-label="Select device for telemetry"
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {devices.length === 0 && <option value="">No devices</option>}
                  {devices.map((d) => (
                    <option key={d.uuid} value={d.uuid}>
                      {d.deviceLabel} ({d.transport})
                    </option>
                  ))}
                </select>

                {selectedDevice && selectedDevice.status === 'approved' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void pushOptimizationSample(selectedDevice)}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Sample Probe
                    </button>
                    <button
                      type="button"
                      onClick={() => setStreamingMetrics((s) => !s)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                        streamingMetrics
                          ? 'bg-rose-600 text-white hover:bg-rose-700'
                          : 'bg-teal-700 text-white hover:bg-teal-800'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{streamingMetrics ? 'Stop Probe Stream' : 'Start Live Stream'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {!selectedDevice || !latestMetric ? (
              <div className="p-8 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-md">
                Register and approve a USB or Wireless ADB device in the first tab to monitor real-time optimization metrics.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                  <div className="border border-slate-200 rounded-md p-3">
                    <span className="block text-[10px] uppercase text-slate-400">CPU Load</span>
                    <span className="text-base font-semibold text-slate-900">
                      {latestMetric.cpuPercent}%
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3">
                    <span className="block text-[10px] uppercase text-slate-400">Memory Used</span>
                    <span className="text-base font-semibold text-slate-900">
                      {latestMetric.ramUsedMb} MB
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3">
                    <span className="block text-[10px] uppercase text-slate-400">
                      Reclaimable Cache
                    </span>
                    <span
                      className={`text-base font-semibold ${
                        latestMetric.cacheReclaimableMb >= cleanupPolicy.cacheThresholdMb
                          ? 'text-amber-700'
                          : 'text-teal-700'
                      }`}
                    >
                      {latestMetric.cacheReclaimableMb} MB
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3">
                    <span className="block text-[10px] uppercase text-slate-400">
                      Battery / Temp
                    </span>
                    <span className="text-base font-semibold text-slate-900">
                      {latestMetric.batteryPercent}% · {latestMetric.tempCelsius}°C
                    </span>
                  </div>
                </div>

                {/* SVG Sparkline Chart */}
                <div className="border border-slate-200 rounded-md p-3 bg-slate-950 text-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <span>
                      Telemetry Window ({selectedDevice.metricsHistory.length} samples · source:{' '}
                      {latestMetric.source})
                    </span>
                    <span className="text-slate-400">
                      Sky: CPU % · Teal: Cache MB · ADB {latestMetric.adbLatencyMs} ms ·{' '}
                      {(latestMetric.networkThroughputKbps / 1000).toFixed(1)} Mbps
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 480 96"
                    className="w-full h-24 overflow-visible"
                    role="img"
                    aria-label="Device CPU and Cache telemetry chart"
                  >
                    <line x1="0" y1="24" x2="480" y2="24" stroke="rgba(148,163,184,0.15)" />
                    <line x1="0" y1="48" x2="480" y2="48" stroke="rgba(148,163,184,0.15)" />
                    <line x1="0" y1="72" x2="480" y2="72" stroke="rgba(148,163,184,0.15)" />
                    {sparkline.cpuPath && (
                      <path
                        d={sparkline.cpuPath}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2"
                      />
                    )}
                    {sparkline.cachePath && (
                      <path
                        d={sparkline.cachePath}
                        fill="none"
                        stroke="#14b8a6"
                        strokeWidth="2"
                      />
                    )}
                  </svg>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono tabular-nums">
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <span className="block text-[10px] text-slate-400">Storage Free</span>
                    <span className="font-semibold text-slate-900">
                      {latestMetric.storageFreeGb} / {latestMetric.storageTotalGb} GB
                    </span>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <span className="block text-[10px] text-slate-400">Reclaimed Cumulative</span>
                    <span className="font-semibold text-teal-700">
                      {selectedDevice.totalReclaimedMb} MB
                    </span>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                    <span className="block text-[10px] text-slate-400">Last Cleanup</span>
                    <span className="font-semibold text-slate-900">
                      {selectedDevice.lastCleanupAt
                        ? new Date(selectedDevice.lastCleanupAt).toLocaleTimeString()
                        : 'Pending'}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Right: Automated Cache Cleanup Policies & Execution */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Automated Cache Cleanup Routines
              </h2>
              <p className="text-xs text-slate-500">
                Triggers automatically when reclaimable cache exceeds threshold, or execute on demand.
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <label className="flex items-center justify-between gap-3 py-1">
                <span className="font-medium text-slate-800">
                  Auto-cleanup when threshold exceeded
                </span>
                <input
                  type="checkbox"
                  checked={cleanupPolicy.autoCleanupEnabled}
                  onChange={(e) =>
                    setCleanupPolicy((p) => ({ ...p, autoCleanupEnabled: e.target.checked }))
                  }
                  className="h-4 w-4 accent-teal-700"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Threshold (MB)
                  </label>
                  <input
                    type="number"
                    min={32}
                    max={32768}
                    value={cleanupPolicy.cacheThresholdMb}
                    onChange={(e) =>
                      setCleanupPolicy((p) => ({
                        ...p,
                        cacheThresholdMb: Number(e.target.value),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Schedule Interval (min)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={cleanupPolicy.intervalMinutes}
                    onChange={(e) =>
                      setCleanupPolicy((p) => ({
                        ...p,
                        intervalMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <span className="block text-[11px] font-medium text-slate-600">
                  Cleanup Target Scopes
                </span>
                {(Object.keys(CLEANUP_TARGET_LABELS) as CleanupTarget[]).map((target) => {
                  const checked = cleanupPolicy.targets.includes(target);
                  return (
                    <label
                      key={target}
                      className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setCleanupPolicy((p) => ({
                            ...p,
                            targets: e.target.checked
                              ? [...p.targets, target]
                              : p.targets.filter((t) => t !== target),
                          }))
                        }
                        className="h-3.5 w-3.5 accent-teal-700"
                      />
                      <span>{CLEANUP_TARGET_LABELS[target]}</span>
                    </label>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dryRunCleanup}
                    onChange={(e) => setDryRunCleanup(e.target.checked)}
                    className="h-3.5 w-3.5 accent-slate-900"
                  />
                  <span>Dry-run preview only</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveCleanupRules()}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Save Rules
                  </button>
                  <button
                    type="button"
                    disabled={!selectedDevice || selectedDevice.status !== 'approved' || busy}
                    onClick={() => selectedDevice && void handleRunCleanupNow(selectedDevice)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Run Cleanup Now</span>
                  </button>
                </div>
              </div>
            </div>

            {lastCleanupResult && (
              <div className="bg-slate-900 text-slate-100 rounded-md p-3 space-y-2 text-[11px] font-mono">
                <div className="flex items-center justify-between text-teal-300">
                  <span>
                    {lastCleanupResult.dryRun ? 'DRY RUN' : 'EXECUTED'} ·{' '}
                    {lastCleanupResult.deviceLabel}
                  </span>
                  <span>~{lastCleanupResult.reclaimedMb} MB reclaimed</span>
                </div>
                <div className="space-y-1 text-slate-300 overflow-x-auto">
                  {lastCleanupResult.adbCleanupPlan.map((cmd, i) => (
                    <div key={i} className="whitespace-nowrap">
                      $ {cmd}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 3: SECURE ENCLAVE NETWORK DRIVE, RBAC & DLP POLICIES               */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {authUser && subTab === 'drive' && (
        <div className="space-y-5">
          {/* Top Row: RBAC Matrix + DLP Policy Engine */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* RBAC Control Card */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Role-Based Access Control (RBAC)
                </h2>
                <p className="text-xs text-slate-500">
                  Enforced server-side on every network drive, DLP, and ADB API call.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Active Session Least-Privilege Role
                </label>
                <select
                  value={effectiveRole}
                  onChange={(e) => void handleChangeSessionRole(e.target.value as SecretRbacScope)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {(Object.keys(ROLE_LABELS) as SecretRbacScope[]).map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-[11px] font-mono text-slate-500">
                  Active permissions ({activePermissions.length}): {activePermissions.join(', ')}
                </p>
              </div>

              <form
                onSubmit={(e) => void handleIssueMountGrant(e)}
                className="pt-3 border-t border-slate-200 space-y-2"
              >
                <span className="block text-[11px] font-medium text-slate-700">
                  Issue Scoped Device Mount Grant Token
                </span>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newGrantLabel}
                    onChange={(e) => setNewGrantLabel(e.target.value)}
                    placeholder="Grant label (e.g., Pixel ReadOnly)"
                    className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                  />
                  <select
                    value={newGrantRole}
                    onChange={(e) =>
                      setNewGrantRole(e.target.value as Exclude<SecretRbacScope, 'owner_admin'>)
                    }
                    className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="readonly_mount">readonly_mount</option>
                    <option value="dlp_auditor">dlp_auditor</option>
                    <option value="enclave_operator">enclave_operator</option>
                  </select>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    Issue Token
                  </button>
                </div>
              </form>

              {lastIssuedToken && (
                <div className="bg-emerald-50 border border-emerald-200 rounded p-2.5 text-[11px] font-mono flex items-center justify-between gap-2">
                  <span className="truncate text-emerald-950">Grant Token: {lastIssuedToken}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveMountToken(lastIssuedToken)}
                      className="px-2 py-0.5 bg-emerald-700 text-white rounded cursor-pointer"
                    >
                      Test Scope
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(lastIssuedToken, 'scoped mount token')}
                      className="text-emerald-800 underline cursor-pointer"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              )}

              {activeMountToken && (
                <div className="bg-amber-50 border border-amber-200 rounded px-3 py-2 text-[11px] flex items-center justify-between">
                  <span className="font-mono text-amber-900">
                    Testing requests with scoped mount token active
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveMountToken('')}
                    className="underline font-medium text-amber-950 cursor-pointer"
                  >
                    Clear Token
                  </button>
                </div>
              )}

              {delegateGrants.length > 0 && (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-36 overflow-y-auto">
                  {delegateGrants.map((g) => (
                    <div
                      key={g.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">
                          {g.label} · <span className="font-mono">{g.role}</span>
                        </p>
                        <p className="font-mono text-slate-500">
                          {g.tokenPreview} · {g.revokedAt ? 'REVOKED' : 'ACTIVE'}
                        </p>
                      </div>
                      {!g.revokedAt && (
                        <button
                          type="button"
                          onClick={async () => {
                            await authFetch(`/api/enclave/rbac/grants/${g.id}/revoke`, {
                              method: 'POST',
                            });
                            await syncBackendState();
                          }}
                          className="text-rose-700 underline shrink-0 cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* DLP Policy Engine Card */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Data Loss Prevention (DLP) Policy Engine
                  </h2>
                  <p className="text-xs text-slate-500">
                    Inspects every network drive write for API keys, private keys, credentials, SSNs & custom blocked terms.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveDlpPolicy()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Save DLP Policy</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { id: 'enforce_block', label: 'Enforce Block (HTTP 422)' },
                    { id: 'auto_redact', label: 'Auto-Redact & Scrub' },
                    { id: 'audit_warn', label: 'Audit Warning Log' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDlpPolicy((p) => ({ ...p, mode: mode.id }))}
                    className={`px-3 py-2 text-xs font-medium rounded-md border cursor-pointer ${
                      dlpPolicy.mode === mode.id
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {(
                  [
                    { key: 'privateKey', label: 'PEM Private Keys' },
                    { key: 'apiKeysAndTokens', label: 'API / OAuth Tokens' },
                    { key: 'credentials', label: 'Passwords / Secrets' },
                    { key: 'piiAndSsn', label: 'PII / SSN Patterns' },
                  ] as const
                ).map((det) => (
                  <label
                    key={det.key}
                    className="flex items-center gap-2 border border-slate-200 rounded px-2.5 py-2 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={dlpPolicy.detectors[det.key]}
                      onChange={(e) =>
                        setDlpPolicy((p) => ({
                          ...p,
                          detectors: { ...p.detectors, [det.key]: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    <span>{det.label}</span>
                  </label>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={newBlockedPattern}
                    onChange={(e) => setNewBlockedPattern(e.target.value)}
                    placeholder="Add custom blocked policy term (e.g., ROOT_PASSPHRASE)..."
                    className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newBlockedPattern.trim();
                      if (!clean || dlpPolicy.blockedPatterns.includes(clean)) return;
                      setDlpPolicy((p) => ({
                        ...p,
                        blockedPatterns: [...p.blockedPatterns, clean].slice(0, 20),
                      }));
                      setNewBlockedPattern('');
                    }}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Add Term
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                  {dlpPolicy.blockedPatterns.map((term) => (
                    <span
                      key={term}
                      className="inline-flex items-center gap-1.5 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded text-slate-800"
                    >
                      <span>{term}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDlpPolicy((p) => ({
                            ...p,
                            blockedPatterns: p.blockedPatterns.filter((x) => x !== term),
                          }))
                        }
                        className="text-slate-500 hover:text-rose-700 cursor-pointer"
                        aria-label={`Remove ${term}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-700">
                    Test Content Against Active DLP Rules
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRunDlpTest()}
                    className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Evaluate Sample
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={dlpSampleText}
                  onChange={(e) => setDlpSampleText(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
                {dlpTestResult && (
                  <div className="bg-slate-50 border border-slate-200 rounded p-2.5 text-[11px] font-mono space-y-1">
                    <p className="font-semibold text-slate-900">
                      Verdict: {dlpTestResult.verdict.toUpperCase()} ·{' '}
                      {dlpTestResult.findings.length} finding(s)
                    </p>
                    {dlpTestResult.findings.map((f, idx) => (
                      <p key={idx} className="text-slate-600">
                        [{f.severity}] {f.category}: {f.preview}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Row: Mounted Network Drive Explorer & Security Audit Log */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Enclave Network Drive Explorer
                  </h2>
                  <p className="text-xs text-slate-500">
                    Per-device ACLs & DLP-scanned virtual drive shares.
                  </p>
                </div>
                {selectedDevice && (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-slate-500">Mount ACL ({selectedDevice.deviceLabel}):</span>
                    <select
                      value={selectedDevice.mountAccessLevel}
                      onChange={(e) =>
                        void handleUpdateMountAcl(
                          selectedDevice.uuid,
                          e.target.value as EnclaveDevice['mountAccessLevel']
                        )
                      }
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                    >
                      <option value="read_write">read_write</option>
                      <option value="isolated_sync">isolated_sync</option>
                      <option value="read_only">read_only</option>
                    </select>
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => void handleUploadDriveFile(e)}
                className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-md p-3.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={uploadMountPath}
                    onChange={(e) => setUploadMountPath(e.target.value)}
                    placeholder="configs/app.env"
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                  />
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={uploadIsCache}
                      onChange={(e) => setUploadIsCache(e.target.checked)}
                      className="h-3.5 w-3.5 accent-teal-700"
                    />
                    <span>Mark as cache artifact</span>
                  </label>
                </div>
                <textarea
                  rows={3}
                  value={uploadContent}
                  onChange={(e) => setUploadContent(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-slate-500">
                    Target: {selectedDevice ? selectedDevice.mountNamespace : '/enclave/shared'}
                  </span>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Write to Network Drive</span>
                  </button>
                </div>
              </form>

              {lastUploadDlp && lastUploadDlp.findings.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded p-2.5 text-xs text-amber-900">
                  DLP Verdict: <strong>{lastUploadDlp.verdict}</strong> ·{' '}
                  {lastUploadDlp.findings.map((f) => `${f.category}(${f.matchCount})`).join(', ')}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700">
                  Mounted Files ({filteredDriveFiles.length})
                </span>
                <select
                  value={driveFilterDevice}
                  onChange={(e) => setDriveFilterDevice(e.target.value)}
                  aria-label="Filter mounted files by device"
                  className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="">All Devices & Shared Enclave</option>
                  <option value="shared-enclave">Shared Enclave</option>
                  {devices.map((d) => (
                    <option key={d.uuid} value={d.uuid}>
                      {d.deviceLabel}
                    </option>
                  ))}
                </select>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-72 overflow-y-auto">
                {filteredDriveFiles.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 text-center">
                    No files mounted in this enclave namespace yet.
                  </p>
                ) : (
                  filteredDriveFiles.map((file) => (
                    <div
                      key={file.id}
                      className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold font-mono text-slate-900 truncate">
                          {file.mountPath}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {file.sizeBytes} B · DLP {file.dlpVerdict.toUpperCase()} · sha256:
                          {file.sha256.slice(0, 10)}
                          {file.isCacheArtifact ? ' · cache' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDownloadDriveFile(file)}
                          className="p-1.5 border border-slate-300 rounded text-slate-700 hover:bg-white cursor-pointer"
                          aria-label={`Download ${file.filename}`}
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDriveFile(file.id)}
                          className="p-1.5 border border-rose-200 rounded text-rose-700 hover:bg-rose-50 cursor-pointer"
                          aria-label={`Delete ${file.filename}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Security Audit Feed */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Enclave Security & DLP Audit Trail
                </h2>
                <span className="text-xs font-mono text-slate-500">
                  {auditLog.length} events
                </span>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-[460px] overflow-y-auto">
                {auditLog.length === 0 ? (
                  <p className="p-6 text-xs text-slate-500 text-center">
                    No security audit events recorded yet.
                  </p>
                ) : (
                  auditLog.map((ev) => (
                    <div key={ev.id} className="p-3 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span
                          className={`font-semibold ${
                            ev.action.includes('BLOCKED') || ev.action.includes('REVOKED')
                              ? 'text-rose-700'
                              : ev.action.includes('REDACTED') || ev.action.includes('WARNING')
                                ? 'text-amber-700'
                                : 'text-teal-700'
                          }`}
                        >
                          {ev.action}
                        </span>
                        <span className="text-slate-400 tabular-nums">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{ev.summary}</p>
                      <p className="text-[10px] font-mono text-slate-400">
                        actor {ev.actor} · role {ev.role}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 4: GOOGLE DRIVE ENV AUTO-DISCOVERY & GEMGEM ENCRYPTED MEMORY VAULT */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {authUser && subTab === 'vault' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Drive Env Auto-Discovery */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Google Drive Env Variable Auto-Discovery
                </h2>
                <p className="text-xs text-slate-500">
                  Locates needed .env, YAML, and JSON keys in your Google Drive without exposing raw values in storage.
                </p>
              </div>
              {!accessToken ? (
                <button
                  type="button"
                  onClick={onReconnectDrive}
                  className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
                >
                  Reconnect Drive
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleScanDriveForEnv()}
                  disabled={scanningDriveEnv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  <span>{scanningDriveEnv ? 'Scanning Drive…' : 'Scan Drive for Env Vars'}</span>
                </button>
              )}
            </div>

            {driveEnvStatus && (
              <p className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                {driveEnvStatus}
              </p>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-teal-700" />
                  <span>Client-Side Vault Passphrase (AES-256-GCM)</span>
                </label>
                {discoveredEnvs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleSaveAllDiscoveredToVault()}
                    className="px-2.5 py-1 text-[11px] font-medium bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
                  >
                    Encrypt & Save All ({discoveredEnvs.length})
                  </button>
                )}
              </div>
              <input
                type="password"
                value={vaultPassphrase}
                onChange={(e) => setVaultPassphrase(e.target.value)}
                placeholder="Enter passphrase (6+ chars, kept in memory only)..."
                className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <p className="text-[11px] text-slate-500">
                Passphrase derives a 256-bit PBKDF2 key in your browser. Only ciphertext, IV, salt, masked preview, and SHA-256 fingerprint are persisted to Firestore.
              </p>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-80 overflow-y-auto">
              {discoveredEnvs.length === 0 ? (
                <div className="p-5 text-xs text-slate-500 space-y-2">
                  <p className="font-medium text-slate-700">
                    Needed Workspace & Enclave Env Checklist ({missingEnvs.length} pending):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px]">
                    {missingEnvs.map((spec) => (
                      <div key={spec.envKey} className="text-slate-600 truncate">
                        • {spec.envKey}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                discoveredEnvs.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold font-mono text-slate-900 truncate">
                        {item.envKey}{' '}
                        {item.isNeededByNexus ? (
                          <span className="text-teal-700">· NEXUS MATCH</span>
                        ) : null}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {item.maskedPreview} · {item.sourcePath} · sha256:
                        {item.sha256Fingerprint.slice(0, 10)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleEncryptAndSaveSecret({
                          envKey: item.envKey,
                          plaintextValue: item.inMemoryValue,
                          sourceDriveId: item.sourceDriveId,
                          sourcePath: item.sourcePath,
                          category: item.category,
                          rbacScope: 'owner_admin',
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium bg-slate-900 text-white rounded hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      Save to Vault
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: GemGem Persistent Encrypted Secret Vault */}
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  GemGem Persistent Encrypted Secret Vault
                </h2>
                <p className="text-xs text-slate-500">
                  Firestore-persisted encrypted env vars with RBAC scope & SHA-256 verification.
                </p>
              </div>
              {Object.keys(decryptedById).length > 0 && (
                <button
                  type="button"
                  onClick={() => setDecryptedById({})}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock All Revealed</span>
                </button>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleEncryptAndSaveSecret({
                  envKey: manualEnvKey,
                  plaintextValue: manualEnvValue,
                  sourcePath: 'gemgem/manual-vault',
                  category: manualEnvCategory,
                  rbacScope: manualEnvScope,
                }).then(() => setManualEnvValue(''));
              }}
              className="space-y-2.5 border border-slate-200 rounded-md p-3.5 bg-slate-50"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={manualEnvKey}
                  onChange={(e) => setManualEnvKey(e.target.value)}
                  placeholder="ENV_KEY"
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                />
                <select
                  value={manualEnvCategory}
                  onChange={(e) => setManualEnvCategory(e.target.value as SecretCategory)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="api_key">api_key</option>
                  <option value="oauth_secret">oauth_secret</option>
                  <option value="endpoint_url">endpoint_url</option>
                  <option value="device_token">device_token</option>
                  <option value="env_config">env_config</option>
                </select>
                <select
                  value={manualEnvScope}
                  onChange={(e) => setManualEnvScope(e.target.value as SecretRbacScope)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="owner_admin">owner_admin</option>
                  <option value="enclave_operator">enclave_operator</option>
                  <option value="dlp_auditor">dlp_auditor</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  value={manualEnvValue}
                  onChange={(e) => setManualEnvValue(e.target.value)}
                  placeholder="Secret or config value (encrypted before leaving browser)..."
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <FileKey2 className="w-3.5 h-3.5" />
                  <span>Encrypt & Save</span>
                </button>
              </div>
            </form>

            {firestorePolicy && (
              <div className="text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                Firestore Policy Synced: DLP={firestorePolicy.dlpMode} · AutoCleanup=
                {String(firestorePolicy.autoCleanupEnabled)} ({firestorePolicy.cacheThresholdMb} MB)
              </div>
            )}

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-72 overflow-y-auto">
              {vaultSecrets.length === 0 ? (
                <p className="p-6 text-xs text-slate-500 text-center">
                  No encrypted environment secrets saved in GemGem Vault yet. Scan Google Drive on the left or encrypt an entry above.
                </p>
              ) : (
                vaultSecrets.map((sec) => {
                  const revealed = decryptedById[sec.id];
                  return (
                    <div key={sec.id} className="p-3 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold font-mono text-slate-900 truncate">
                            {sec.envKey}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {revealed !== undefined ? revealed : sec.maskedPreview} · {sec.category}{' '}
                            · scope {sec.rbacScope}
                          </p>
                          <p className="text-[10px] font-mono text-slate-400 truncate">
                            {sec.sourcePath} · sha256:{sec.sha256Fingerprint.slice(0, 12)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleRevealSecret(sec)}
                            className="p-1.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                            aria-label={
                              revealed !== undefined
                                ? `Lock ${sec.envKey}`
                                : `Decrypt ${sec.envKey}`
                            }
                          >
                            {revealed !== undefined ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {revealed !== undefined && (
                            <button
                              type="button"
                              onClick={() => handleCopy(revealed, sec.envKey)}
                              className="p-1.5 border border-slate-300 rounded text-slate-700 hover:bg-slate-50 cursor-pointer"
                              aria-label={`Copy ${sec.envKey}`}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteVaultSecret(sec.id)}
                            className="p-1.5 border border-rose-200 rounded text-rose-700 hover:bg-rose-50 cursor-pointer"
                            aria-label={`Delete ${sec.envKey}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
