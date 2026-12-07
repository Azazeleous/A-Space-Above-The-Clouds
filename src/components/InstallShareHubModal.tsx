import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  Laptop,
  Package,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  buildAndroidApkTwaKitZip,
  buildGeminiCliExtensionManifest,
  buildMacOsDmgKitZip,
  buildOfflinePortableBundleZip,
  DEV_APP_URL,
  getCanonicalAppUrl,
  SHARED_APP_URL,
  triggerBlobDownload,
} from '../utils/appPackager';
import { authFetchJson } from '../utils/seededApiClient';

interface VfsFileSummary {
  id: string;
  filename: string;
  mimeType: string;
  category: string;
  sizeBytes: number;
  sha256: string;
  publishedAt: string;
  mountUrl: string;
}

interface PairedDeviceItem {
  uuid: string;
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
  adbCommands: {
    pair: string;
    connect: string;
    installApk: string;
    mountUrl: string;
  };
}

interface DeviceAuditItem {
  id: string;
  deviceUuid: string;
  action: string;
  actor: string;
  summary: string;
  timestamp: string;
}

interface InstallShareHubModalProps {
  open: boolean;
  onClose: () => void;
  authUser: User | null;
  onSignInGoogle: () => Promise<void>;
  workspaceSnapshot: Record<string, unknown>;
}

type HubTab = 'install' | 'share' | 'packages' | 'bridge';

export const InstallShareHubModal: React.FC<InstallShareHubModalProps> = ({
  open,
  onClose,
  authUser,
  onSignInGoogle,
  workspaceSnapshot,
}) => {
  const [activeTab, setActiveTab] = useState<HubTab>('install');
  const { isInstallable, isInstalled, isIOS, isMacSafari, install } = usePWAInstall();

  const [installStatus, setInstallStatus] = useState<string | null>(null);
  const [urlChoice, setUrlChoice] = useState<'shared' | 'active'>('shared');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [packagingKey, setPackagingKey] = useState<string | null>(null);

  // Bridge state (HTTPFS + UUID ADB pairing)
  const [vfsFiles, setVfsFiles] = useState<VfsFileSummary[]>([]);
  const [devices, setDevices] = useState<PairedDeviceItem[]>([]);
  const [auditLog, setAuditLog] = useState<DeviceAuditItem[]>([]);
  const [bridgeLoading, setBridgeLoading] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [bridgeSuccess, setBridgeSuccess] = useState<string | null>(null);

  // New device pairing form
  const [deviceLabel, setDeviceLabel] = useState('Pixel / Galaxy Workstation');
  const [devicePlatform, setDevicePlatform] = useState<'android' | 'macos' | 'ios' | 'linux' | 'chromeos'>('android');
  const [lanHost, setLanHost] = useState('192.168.1.50');
  const [adbPort, setAdbPort] = useState('5555');
  const [pairingPort, setPairingPort] = useState('37411');
  const [consentCodeInputs, setConsentCodeInputs] = useState<Record<string, string>>({});

  const targetUrl = urlChoice === 'shared' ? SHARED_APP_URL : getCanonicalAppUrl();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    QRCode.toDataURL(targetUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, targetUrl]);

  const loadBridgeData = useCallback(async () => {
    if (!authUser) return;
    setBridgeLoading(true);
    setBridgeError(null);
    try {
      const [vfsRes, devRes] = await Promise.all([
        authFetchJson<{ files: VfsFileSummary[] }>('/api/vfs/manifest'),
        authFetchJson<{ devices: PairedDeviceItem[]; auditLog: DeviceAuditItem[] }>(
          '/api/devices/list'
        ),
      ]);
      setVfsFiles(vfsRes.files ?? []);
      setDevices(devRes.devices ?? []);
      setAuditLog(devRes.auditLog ?? []);
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Unable to load bridge state.');
    } finally {
      setBridgeLoading(false);
    }
  }, [authUser]);

  useEffect(() => {
    if (open && activeTab === 'bridge' && authUser) {
      void loadBridgeData();
    }
  }, [open, activeTab, authUser, loadBridgeData]);

  if (!open) return null;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setShareFeedback('Clipboard permission blocked in this frame.');
    }
  };

  const handleNativeInstall = async () => {
    const outcome = await install();
    if (outcome === 'accepted') {
      setInstallStatus('Nexus Forensic Studio installed as a standalone app.');
    } else if (outcome === 'dismissed') {
      setInstallStatus('Install prompt dismissed — you can install anytime from this hub.');
    } else {
      setInstallStatus(
        'Direct browser install prompt is not active in this frame. Open the Shared App URL in Chrome, Edge, or Safari to install directly.'
      );
    }
  };

  const handleNativeShareLink = async () => {
    setShareFeedback(null);
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'Nexus Forensic Studio',
          text: 'Install or open Nexus Forensic Studio (PWA, Document & Code Lab, Notebook Compiler, 3D FF-EE Arena).',
          url: targetUrl,
        });
        setShareFeedback('Shared successfully via device Share Sheet (AirDrop / Bluetooth / Messages).');
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    await copyText('share-url', targetUrl);
    setShareFeedback('Native Share Sheet unavailable in this browser — copied installable URL to clipboard.');
  };

  const handleAirDropPackageShare = async () => {
    setShareFeedback(null);
    setPackagingKey('airdrop');
    try {
      const zipBlob = await buildMacOsDmgKitZip(targetUrl);
      const file = new File([zipBlob], 'NexusStudio-macOS-DMG-Kit.zip', {
        type: 'application/zip',
      });

      const nav = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };

      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({
          title: 'Nexus Forensic Studio — macOS .app & .dmg Kit',
          text: 'Unzip and double-click Build-NexusStudio-DMG.command on macOS to create NexusStudio.dmg.',
          files: [file],
        });
        setShareFeedback('Package handed off to OS Share Sheet (AirDrop / Bluetooth).');
      } else {
        triggerBlobDownload(zipBlob, 'NexusStudio-macOS-DMG-Kit.zip');
        setShareFeedback(
          'Downloaded NexusStudio-macOS-DMG-Kit.zip — right-click in Finder or Files to send via AirDrop or Bluetooth.'
        );
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setShareFeedback(
          err instanceof Error ? err.message : 'Unable to prepare AirDrop/Bluetooth package.'
        );
      }
    } finally {
      setPackagingKey(null);
    }
  };

  const handleDownloadPackage = async (
    kind: 'macos-dmg' | 'portable-web' | 'android-apk' | 'cli-extension'
  ) => {
    setPackagingKey(kind);
    try {
      if (kind === 'macos-dmg') {
        const blob = await buildMacOsDmgKitZip(targetUrl);
        triggerBlobDownload(blob, 'NexusStudio-macOS-DMG-Kit.zip');
      } else if (kind === 'portable-web') {
        const blob = await buildOfflinePortableBundleZip(targetUrl, workspaceSnapshot);
        triggerBlobDownload(blob, 'NexusStudio-Portable-Web-Bundle.zip');
      } else if (kind === 'android-apk') {
        const blob = await buildAndroidApkTwaKitZip(targetUrl, authUser?.email);
        triggerBlobDownload(blob, 'NexusStudio-Android-APK-TWA-Kit.zip');
      } else {
        const manifest = buildGeminiCliExtensionManifest(targetUrl);
        const blob = new Blob([JSON.stringify(manifest, null, 2)], {
          type: 'application/json',
        });
        triggerBlobDownload(blob, 'nexus-studio-gemini-cli-extension.json');
      }
    } finally {
      setPackagingKey(null);
    }
  };

  const handlePublishSnapshotToVfs = async (type: 'workspace' | 'cli-extension') => {
    setBridgeError(null);
    setBridgeSuccess(null);
    try {
      const filename =
        type === 'workspace'
          ? `nexus-workspace-${Date.now()}.json`
          : 'nexus-gemini-cli-extension.json';
      const payloadContent =
        type === 'workspace'
          ? JSON.stringify({ ...workspaceSnapshot, targetUrl }, null, 2)
          : JSON.stringify(buildGeminiCliExtensionManifest(targetUrl), null, 2);

      await authFetchJson('/api/vfs/publish', {
        method: 'POST',
        body: JSON.stringify({
          filename,
          mimeType: 'application/json',
          category: type === 'workspace' ? 'bundle' : 'extension',
          content: payloadContent,
        }),
      });
      setBridgeSuccess(`Published ${filename} to your sandboxed HTTPFS virtual mount.`);
      await loadBridgeData();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Virtual mount publish failed.');
    }
  };

  const handleDeleteVfsFile = async (id: string) => {
    setBridgeError(null);
    try {
      await authFetchJson(`/api/vfs/files/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await loadBridgeData();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleCreateDevicePair = async (e: React.FormEvent) => {
    e.preventDefault();
    setBridgeError(null);
    setBridgeSuccess(null);
    try {
      const res = await authFetchJson<{ device: PairedDeviceItem }>('/api/devices/pair', {
        method: 'POST',
        body: JSON.stringify({
          deviceLabel,
          platform: devicePlatform,
          lanHost,
          adbPort: Number(adbPort) || 5555,
          pairingPort: Number(pairingPort) || 37411,
        }),
      });
      setBridgeSuccess(
        `Issued pairing UUID ${res.device.uuid.slice(0, 8)}… (Code: ${res.device.verificationCode}). Confirm mutual consent below to activate.`
      );
      await loadBridgeData();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Device pairing creation failed.');
    }
  };

  const handleApproveConsent = async (device: PairedDeviceItem) => {
    setBridgeError(null);
    setBridgeSuccess(null);
    const code = (consentCodeInputs[device.uuid] ?? '').trim() || device.verificationCode;
    try {
      await authFetchJson(`/api/devices/${encodeURIComponent(device.uuid)}/consent`, {
        method: 'POST',
        body: JSON.stringify({
          consentConfirmed: true,
          verificationCode: code,
        }),
      });
      setBridgeSuccess(`Mutual consent approved for ${device.deviceLabel}.`);
      await loadBridgeData();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Consent approval failed.');
    }
  };

  const handleRevokeDevice = async (uuid: string) => {
    setBridgeError(null);
    try {
      await authFetchJson(`/api/devices/${encodeURIComponent(uuid)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setBridgeSuccess('Pairing UUID revoked immediately.');
      await loadBridgeData();
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Revocation failed.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Install, Package, Share and Device Bridge Hub"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-sky-400">
              <Package className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Install, Share & Multi-Platform Package Hub
              </h2>
              <p className="text-xs text-slate-500">
                PWA Install · AirDrop/Bluetooth & QR · macOS DMG / Portable Web / Android APK Kits · Cloud Mount & ADB Bridge
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-slate-200 bg-white px-5 pt-2.5">
          {(
            [
              { id: 'install', label: 'Install App (PWA)', icon: Download },
              { id: 'share', label: 'Share, AirDrop & QR', icon: Share2 },
              { id: 'packages', label: 'Export Packages', icon: Laptop },
              { id: 'bridge', label: 'Cloud Mount & ADB Bridge', icon: HardDrive },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* ── TAB 1: INSTALL PWA ── */}
          {activeTab === 'install' && (
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="max-w-xl space-y-1">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Install Nexus Forensic Studio as a Standalone App
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-600">
                      Installs with full offline Service Worker caching, standalone window frame, app icons, and persistent Google profile sign-in across reloads until you click Sign Out.
                    </p>
                  </div>
                  {isInstalled ? (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Running as Installed App
                    </span>
                  ) : isInstallable ? (
                    <button
                      type="button"
                      onClick={handleNativeInstall}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Install App Now
                    </button>
                  ) : (
                    <a
                      href={SHARED_APP_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open Standalone URL to Install
                    </a>
                  )}
                </div>

                {installStatus && (
                  <p className="mt-3 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                    {installStatus}
                  </p>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Smartphone className="h-4 w-4 text-indigo-600" />
                    iPhone / iPad (iOS Safari) {isIOS ? '— Current Device' : ''}
                  </div>
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs text-slate-600">
                    <li>Open the Shared App URL in Safari (or scan the QR code in the Share tab).</li>
                    <li>Tap the <strong>Share</strong> button in Safari&apos;s toolbar.</li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
                  </ol>
                </div>

                <div className="rounded-lg border border-slate-200 p-4">
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Laptop className="h-4 w-4 text-indigo-600" />
                    macOS / Desktop (Chrome, Edge & Safari) {isMacSafari ? '— Current Browser' : ''}
                  </div>
                  <ol className="list-decimal space-y-1.5 pl-4 text-xs text-slate-600">
                    <li><strong>Chrome / Edge:</strong> Click the install icon in the address bar or use <em>Install App Now</em> above.</li>
                    <li><strong>macOS Safari:</strong> Open the app URL and choose <strong>File → Add to Dock</strong>.</li>
                    <li><strong>Need a .dmg file?</strong> Download the macOS <code>.app</code> &amp; <code>.dmg</code> Builder Kit in the <em>Export Packages</em> tab.</li>
                  </ol>
                </div>
              </div>
            </div>
          )}

          {/* ── TAB 2: SHARE, AIRDROP & QR ── */}
          {activeTab === 'share' && (
            <div className="grid gap-5 md:grid-cols-[240px_1fr]">
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-4">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR code for Nexus Forensic Studio"
                    className="h-48 w-48 rounded-lg border border-slate-200 bg-white p-2"
                  />
                ) : (
                  <div className="flex h-48 w-48 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400">
                    <QrCode className="h-10 w-10" />
                  </div>
                )}
                <p className="mt-2.5 text-center text-[11px] font-medium text-slate-600">
                  Scan with iPhone, iPad, or Android camera to open &amp; install
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Target Share Endpoint</span>
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setUrlChoice('shared')}
                        className={`rounded px-2.5 py-1 font-medium ${
                          urlChoice === 'shared'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Shared App URL
                      </button>
                      <button
                        type="button"
                        onClick={() => setUrlChoice('active')}
                        className={`rounded px-2.5 py-1 font-medium ${
                          urlChoice === 'active'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Current Origin
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <code className="flex-1 truncate font-mono text-xs text-slate-800">
                      {targetUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText('target-url', targetUrl)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {copiedKey === 'target-url' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <p className="font-mono text-[11px] text-slate-500">
                    Dev preview URL: {DEV_APP_URL}
                  </p>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleNativeShareLink}
                    className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Share Link (AirDrop / Bluetooth)
                  </button>
                  <button
                    type="button"
                    disabled={packagingKey === 'airdrop'}
                    onClick={handleAirDropPackageShare}
                    className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60"
                  >
                    <Laptop className="h-3.5 w-3.5" />
                    {packagingKey === 'airdrop'
                      ? 'Building macOS Kit…'
                      : 'Share macOS DMG Kit via AirDrop'}
                  </button>
                </div>

                {shareFeedback && (
                  <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    {shareFeedback}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ── TAB 3: EXPORT PACKAGES (ALL 3 + ANDROID APK + CLI EXTENSION) ── */}
          {activeTab === 'packages' && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col justify-between rounded-lg border border-slate-200 p-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Laptop className="h-4 w-4 text-indigo-600" />
                      macOS .app &amp; .dmg Builder Kit
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">.zip → .dmg</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Includes a self-contained <code>NexusStudio.app</code> bundle (<code>Info.plist</code>, launcher, icon) and a double-click <code>Build-NexusStudio-DMG.command</code> script using macOS&apos;s native <code>hdiutil create</code> to output a shareable <code>NexusStudio.dmg</code> for AirDrop or Bluetooth.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={packagingKey === 'macos-dmg'}
                  onClick={() => handleDownloadPackage('macos-dmg')}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  {packagingKey === 'macos-dmg' ? 'Packaging…' : 'Download macOS DMG Kit (.zip)'}
                </button>
              </div>

              <div className="flex flex-col justify-between rounded-lg border border-slate-200 p-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Package className="h-4 w-4 text-emerald-600" />
                      Offline Standalone HTML &amp; Portable Bundle
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">.zip</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Packages a self-contained offline HTML launcher, <code>manifest.webmanifest</code>, and current Nexus Studio workspace snapshot JSON for USB, AirDrop, Bluetooth, or local static hosting.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={packagingKey === 'portable-web'}
                  onClick={() => handleDownloadPackage('portable-web')}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  {packagingKey === 'portable-web' ? 'Packaging…' : 'Download Portable Web Bundle (.zip)'}
                </button>
              </div>

              <div className="flex flex-col justify-between rounded-lg border border-slate-200 p-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Smartphone className="h-4 w-4 text-sky-600" />
                      Android APK / Trusted Web Activity (TWA) Kit
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">Gradle / Bubblewrap</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Ready-to-build Android SDK / Bubblewrap TWA kit containing <code>twa-manifest.json</code>, <code>.well-known/assetlinks.json</code>, Google Sign-In Custom Tabs persistence config, and <code>build-apk.sh</code> for wireless ADB sideloading.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={packagingKey === 'android-apk'}
                  onClick={() => handleDownloadPackage('android-apk')}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  {packagingKey === 'android-apk' ? 'Packaging…' : 'Download Android APK Kit (.zip)'}
                </button>
              </div>

              <div className="flex flex-col justify-between rounded-lg border border-slate-200 p-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Terminal className="h-4 w-4 text-violet-600" />
                      Gemini CLI / Antigravity / Ollama Extension Manifest
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">.json</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Exports the free-first context-triggered router manifest (<code>/api/gemini/route</code>), deterministic seed curl example, and optional local Ollama / Gemini CLI command bindings.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadPackage('cli-extension')}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download CLI Extension Manifest (.json)
                </button>
              </div>
            </div>
          )}

          {/* ── TAB 4: SANDBOXED HTTPFS VIRTUAL MOUNT & CONSENT-GATED UUID ADB BRIDGE ── */}
          {activeTab === 'bridge' && (
            <div className="space-y-4">
              {!authUser ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-center">
                  <ShieldCheck className="mx-auto mb-2 h-7 w-7 text-indigo-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Google Sign-In Required for Cloud Mount &amp; Device Pairing
                  </h3>
                  <p className="mx-auto mt-1 max-w-md text-xs text-slate-600">
                    Your Google account stays signed in across browser and PWA reloads until you explicitly click Sign Out. Sign in to authenticate your sandboxed HTTPFS virtual mount and mutual-consent UUID device bridge.
                  </p>
                  <button
                    type="button"
                    onClick={onSignInGoogle}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Sign In with Google
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5">
                    <div className="text-xs text-slate-700">
                      Authenticated Operator:{' '}
                      <span className="font-semibold text-slate-900">
                        {authUser.displayName || authUser.email}
                      </span>{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        ({authUser.email})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={loadBridgeData}
                      disabled={bridgeLoading}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <RefreshCw className={`h-3 w-3 ${bridgeLoading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>

                  {bridgeError && (
                    <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      {bridgeError}
                    </div>
                  )}
                  {bridgeSuccess && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                      {bridgeSuccess}
                    </div>
                  )}

                  {/* Section A: Sandboxed Virtual Mount (HTTPFS) */}
                  <div className="rounded-lg border border-slate-200 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900">
                          Sandboxed HTTPFS Virtual Cloud Mount (<code className="font-mono">/api/vfs/*</code>)
                        </h3>
                        <p className="text-[11px] text-slate-500">
                          Serves only explicitly published workspace bundles in per-user memory — zero host filesystem access.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => handlePublishSnapshotToVfs('workspace')}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                        >
                          <CloudUpload className="h-3 w-3" />
                          Publish Workspace Snapshot
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePublishSnapshotToVfs('cli-extension')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Terminal className="h-3 w-3" />
                          Publish CLI Manifest
                        </button>
                      </div>
                    </div>

                    {vfsFiles.length === 0 ? (
                      <p className="rounded-md border border-dashed border-slate-200 px-3 py-3 text-center text-xs text-slate-500">
                        No virtual files published yet. Publish a workspace snapshot or CLI manifest above to mount it via authenticated HTTPS.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                        {vfsFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-mono font-medium text-slate-900">
                                {f.filename}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {f.sizeBytes.toLocaleString()} bytes · sha256:{f.sha256.slice(0, 14)}…
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => copyText(`vfs-${f.id}`, f.mountUrl)}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                              >
                                {copiedKey === `vfs-${f.id}` ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                Mount URL
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteVfsFile(f.id)}
                                className="rounded border border-slate-200 p-1 text-slate-500 hover:border-rose-200 hover:text-rose-600"
                                aria-label={`Delete ${f.filename}`}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Section B: Consent-Gated UUID Device Pairing & Wireless ADB Supervision */}
                  <div className="rounded-lg border border-slate-200 p-4">
                    <div className="mb-3">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Consent-Gated UUID Device Pairing &amp; Wireless ADB Supervision
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        Issues a cryptographic pairing UUID requiring explicit 6-digit mutual consent and transparent audit logging before activating copyable wireless ADB commands.
                      </p>
                    </div>

                    <form onSubmit={handleCreateDevicePair} className="mb-4 grid gap-2 sm:grid-cols-5">
                      <input
                        type="text"
                        value={deviceLabel}
                        onChange={(e) => setDeviceLabel(e.target.value)}
                        placeholder="Device label"
                        required
                        className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 sm:col-span-2"
                      />
                      <select
                        value={devicePlatform}
                        onChange={(e) =>
                          setDevicePlatform(e.target.value as PairedDeviceItem['platform'])
                        }
                        className="rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900"
                      >
                        <option value="android">Android (ADB)</option>
                        <option value="macos">macOS (AirDrop/DMG)</option>
                        <option value="ios">iOS / iPadOS</option>
                        <option value="linux">Linux / Termux</option>
                        <option value="chromeos">ChromeOS</option>
                      </select>
                      <input
                        type="text"
                        value={lanHost}
                        onChange={(e) => setLanHost(e.target.value)}
                        placeholder="LAN IP (192.168.1.x)"
                        className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        Issue Pairing UUID
                      </button>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 sm:col-span-5">
                        <label className="flex items-center gap-1">
                          ADB Port:
                          <input
                            type="number"
                            value={adbPort}
                            onChange={(e) => setAdbPort(e.target.value)}
                            className="w-20 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-800"
                          />
                        </label>
                        <label className="flex items-center gap-1">
                          Pairing Port:
                          <input
                            type="number"
                            value={pairingPort}
                            onChange={(e) => setPairingPort(e.target.value)}
                            className="w-20 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-800"
                          />
                        </label>
                      </div>
                    </form>

                    {devices.length > 0 && (
                      <div className="space-y-2.5">
                        {devices.map((dev) => (
                          <div
                            key={dev.uuid}
                            className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-slate-900">
                                  {dev.deviceLabel}
                                </span>{' '}
                                <span className="font-mono text-[11px] text-slate-500">
                                  ({dev.platform} · UUID {dev.uuid.slice(0, 13)}…)
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                    dev.status === 'approved'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : dev.status === 'revoked'
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-amber-100 text-amber-900'
                                  }`}
                                >
                                  {dev.status.replace('_', ' ')}
                                </span>
                                {dev.status !== 'revoked' && (
                                  <button
                                    type="button"
                                    onClick={() => handleRevokeDevice(dev.uuid)}
                                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                                  >
                                    <XCircle className="h-3 w-3" />
                                    Revoke
                                  </button>
                                )}
                              </div>
                            </div>

                            {dev.status === 'pending_consent' && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2.5">
                                <span className="text-[11px] text-amber-950">
                                  Mutual Consent Code:{' '}
                                  <strong className="font-mono">{dev.verificationCode}</strong>
                                </span>
                                <input
                                  type="text"
                                  placeholder="Enter 6-digit code"
                                  value={consentCodeInputs[dev.uuid] ?? dev.verificationCode}
                                  onChange={(e) =>
                                    setConsentCodeInputs((prev) => ({
                                      ...prev,
                                      [dev.uuid]: e.target.value,
                                    }))
                                  }
                                  className="w-28 rounded border border-amber-300 bg-white px-2 py-1 font-mono text-[11px]"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleApproveConsent(dev)}
                                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  Approve Mutual Consent
                                </button>
                              </div>
                            )}

                            {dev.status === 'approved' && (
                              <div className="mt-2.5 space-y-1.5 rounded-md border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-sky-200">
                                <div className="flex items-center justify-between gap-2">
                                  <code className="truncate">{dev.adbCommands.pair}</code>
                                  <button
                                    type="button"
                                    onClick={() => copyText(`pair-${dev.uuid}`, dev.adbCommands.pair)}
                                    className="shrink-0 text-slate-300 hover:text-white"
                                  >
                                    {copiedKey === `pair-${dev.uuid}` ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <code className="truncate">{dev.adbCommands.connect}</code>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(`conn-${dev.uuid}`, dev.adbCommands.connect)
                                    }
                                    className="shrink-0 text-slate-300 hover:text-white"
                                  >
                                    {copiedKey === `conn-${dev.uuid}` ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <code className="truncate">{dev.adbCommands.installApk}</code>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyText(`apk-${dev.uuid}`, dev.adbCommands.installApk)
                                    }
                                    className="shrink-0 text-slate-300 hover:text-white"
                                  >
                                    {copiedKey === `apk-${dev.uuid}` ? 'Copied' : 'Copy'}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {auditLog.length > 0 && (
                      <div className="mt-4 border-t border-slate-200 pt-3">
                        <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                          Visible Supervision Audit Log
                        </div>
                        <div className="max-h-32 space-y-1 overflow-y-auto font-mono text-[11px] text-slate-600">
                          {auditLog.slice(0, 12).map((ev) => (
                            <div key={ev.id} className="truncate">
                              <span className="text-slate-400">
                                [{ev.timestamp.slice(11, 19)}]
                              </span>{' '}
                              <span className="font-semibold text-slate-800">{ev.action}</span>{' '}
                              — {ev.summary}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
