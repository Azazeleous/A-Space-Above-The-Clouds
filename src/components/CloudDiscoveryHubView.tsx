import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Cloud,
  Compass,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Home,
  Loader2,
  MapPin,
  Plug,
  Plus,
  RefreshCw,
  Server,
  Smartphone,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';
import { getFirebaseIdToken, LinkedGoogleAccount } from '../utils/googleAuth';
import { aggregateMultiAccountDrives } from '../utils/multiAccountAggregator';
import { listWorkspaceDriveFiles, readDriveTextContent } from '../utils/workspaceClient';
import { DEV_APP_URL, SHARED_APP_URL } from '../utils/appPackager';
import { seededPostJson } from '../utils/seededApiClient';

type DiscoverySubTab = 'explorer' | 'plugins' | 'omni';

type ExplorerProvider =
  | { kind: 'gdrive_all' }
  | { kind: 'gdrive'; email: string }
  | { kind: 'onedrive' }
  | { kind: 'box' }
  | { kind: 'mount'; mountId: string }
  | { kind: 'local' };

interface CloudItem {
  id: string;
  name: string;
  isFolder: boolean;
  size?: number | null;
  modifiedAt?: string;
  webUrl?: string;
  mimeType?: string;
  accountEmail?: string;
  localFile?: File;
}

interface CustomMount {
  id: string;
  name: string;
  protocol: 'webdav' | 's3' | 'httpfs';
  endpointUrl: string;
  readonly: boolean;
  createdAt: string;
}

interface StudioPlugin {
  id: string;
  name: string;
  category: 'api-connector' | 'ide-extension' | 'adb-bridge' | 'cloud-sync';
  endpointUrl: string;
  description: string;
  enabled: boolean;
  createdAt: string;
}

interface SmartHomeDevice {
  id: string;
  name: string;
  room: string;
  deviceType: 'light' | 'thermostat' | 'speaker' | 'camera' | 'switch' | 'sensor';
  webhookUrl?: string;
  lastAction?: string;
  lastTriggeredAt?: string;
}

interface BleDeviceRecord {
  id: string;
  name: string;
  connected: boolean;
  discoveredAt: string;
}

interface CloudDiscoveryHubViewProps {
  linkedAccounts: LinkedGoogleAccount[];
  activeAccountEmail: string | null;
  onSwitchAccount: (email: string) => void;
  onAddGoogleAccount: () => Promise<void>;
  onSendFileToEnclave: (file: { name: string; content: string; driveFileId?: string }) => void;
  onOpenLabWithCode: (file: { name: string; content: string }) => void;
  onOpenAdbBridge: () => void;
}

export const CloudDiscoveryHubView: React.FC<CloudDiscoveryHubViewProps> = ({
  linkedAccounts,
  activeAccountEmail,
  onSwitchAccount,
  onAddGoogleAccount,
  onSendFileToEnclave,
  onOpenLabWithCode,
  onOpenAdbBridge,
}) => {
  const [subTab, setSubTab] = useState<DiscoverySubTab>('explorer');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cloud OAuth status & in-memory 3P session tokens
  const [providerStatus, setProviderStatus] = useState<{
    onedriveConfigured: boolean;
    boxConfigured: boolean;
    callbacks?: { onedrive?: string; box?: string };
  }>({ onedriveConfigured: false, boxConfigured: false });
  const [oneDriveSession, setOneDriveSession] = useState<{ token: string; userName: string } | null>(
    null
  );
  const [boxSession, setBoxSession] = useState<{ token: string; userName: string } | null>(null);

  // Explorer state
  const [activeProvider, setActiveProvider] = useState<ExplorerProvider>({ kind: 'local' });
  const [items, setItems] = useState<CloudItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [localFiles, setLocalFiles] = useState<CloudItem[]>([]);
  const localDirInputRef = useRef<HTMLInputElement | null>(null);

  // WebDAV / S3 Mounts
  const [mounts, setMounts] = useState<CustomMount[]>([]);
  const [mountName, setMountName] = useState('');
  const [mountProtocol, setMountProtocol] = useState<'webdav' | 's3' | 'httpfs'>('webdav');
  const [mountUrl, setMountUrl] = useState('');
  const [probeResult, setProbeResult] = useState<string | null>(null);

  // Plugins
  const [plugins, setPlugins] = useState<StudioPlugin[]>([]);
  const [pluginName, setPluginName] = useState('');
  const [pluginCategory, setPluginCategory] = useState<StudioPlugin['category']>('api-connector');
  const [pluginUrl, setPluginUrl] = useState('');
  const [pluginDesc, setPluginDesc] = useState('');

  // Omni-Discovery: BLE, Geo/Maps, Smart Home
  const [bleDevices, setBleDevices] = useState<BleDeviceRecord[]>([]);
  const [bleBusy, setBleBusy] = useState(false);
  const [geoCoords, setGeoCoords] = useState<{ latitude: number; longitude: number; accuracy: number } | null>(
    null
  );
  const [geoQuery, setGeoQuery] = useState('Find nearby public Wi-Fi, maker spaces, or electronics repair hubs');
  const [geoAnswer, setGeoAnswer] = useState<string | null>(null);
  const [geoLinks, setGeoLinks] = useState<Array<{ title: string; uri: string }>>([]);
  const [geoBusy, setGeoBusy] = useState(false);

  const [homeDevices, setHomeDevices] = useState<SmartHomeDevice[]>([]);
  const [deviceName, setDeviceName] = useState('');
  const [deviceRoom, setDeviceRoom] = useState('Living Room');
  const [deviceType, setDeviceType] = useState<SmartHomeDevice['deviceType']>('light');
  const [deviceWebhook, setDeviceWebhook] = useState('');

  const authedFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const idToken = await getFirebaseIdToken();
    const headers = new Headers(init.headers);
    if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(url, { ...init, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const loadBackendRegistries = useCallback(async () => {
    try {
      const status = (await fetch('/api/cloud/status').then((r) => r.json())) as {
        providers?: {
          onedrive?: { configured?: boolean; callbackUrl?: string };
          box?: { configured?: boolean; callbackUrl?: string };
        };
      };
      setProviderStatus({
        onedriveConfigured: Boolean(status?.providers?.onedrive?.configured),
        boxConfigured: Boolean(status?.providers?.box?.configured),
        callbacks: {
          onedrive: status?.providers?.onedrive?.callbackUrl,
          box: status?.providers?.box?.callbackUrl,
        },
      });
    } catch {
      // Ignore offline status probe
    }

    const idToken = await getFirebaseIdToken();
    if (!idToken) return;

    try {
      const [mRes, pRes, hRes] = await Promise.all([
        authedFetch('/api/cloud/mounts'),
        authedFetch('/api/plugins'),
        authedFetch('/api/home/devices'),
      ]);
      setMounts((mRes as { mounts?: CustomMount[] }).mounts ?? []);
      setPlugins((pRes as { plugins?: StudioPlugin[] }).plugins ?? []);
      setHomeDevices((hRes as { devices?: SmartHomeDevice[] }).devices ?? []);
    } catch {
      // User may not be signed into Firebase yet
    }
  }, [authedFetch]);

  useEffect(() => {
    void loadBackendRegistries();
  }, [loadBackendRegistries]);

  // Listen for OneDrive & Box OAuth popup completion via postMessage
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        provider?: 'onedrive' | 'box';
        sessionToken?: string;
        userName?: string;
      };
      if (data?.type !== 'NEXUS_CLOUD_OAUTH_SUCCESS' || !data.sessionToken) return;
      if (data.provider === 'onedrive') {
        setOneDriveSession({ token: data.sessionToken, userName: data.userName || 'OneDrive' });
        setActiveProvider({ kind: 'onedrive' });
        setNotice(`Connected Microsoft OneDrive (${data.userName || 'Account'}) in read-only mode.`);
      } else if (data.provider === 'box') {
        setBoxSession({ token: data.sessionToken, userName: data.userName || 'Box' });
        setActiveProvider({ kind: 'box' });
        setNotice(`Connected Box (${data.userName || 'Account'}) in read-only mode.`);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Auto-select first linked Google account when available
  useEffect(() => {
    if (activeProvider.kind === 'local' && linkedAccounts.length > 0 && localFiles.length === 0) {
      setActiveProvider({ kind: 'gdrive', email: activeAccountEmail || linkedAccounts[0].email });
    }
  }, [activeAccountEmail, activeProvider.kind, linkedAccounts, localFiles.length]);

  const loadExplorerItems = useCallback(async () => {
    setError(null);
    setProbeResult(null);

    if (activeProvider.kind === 'local') {
      setItems(localFiles);
      return;
    }

    if (activeProvider.kind === 'gdrive_all') {
      if (linkedAccounts.length === 0) {
        setItems([]);
        return;
      }
      setLoadingItems(true);
      try {
        const agg = await aggregateMultiAccountDrives(linkedAccounts, {
          pageSizePerAccount: 20,
        });
        setItems(
          agg.items.map((f) => ({
            id: f.id,
            name: `[${f.accountEmail}] ${f.name}`,
            isFolder: f.mimeType === 'application/vnd.google-apps.folder',
            size: f.size ? Number(f.size) : null,
            modifiedAt: f.modifiedTime,
            webUrl: f.webViewLink,
            mimeType: f.mimeType,
            accountEmail: f.accountEmail,
          }))
        );
        setNotice(
          `Unified ${agg.items.length} Drive items across ${agg.queriedAccounts} Gaia Series account(s).`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to aggregate Drive accounts.');
      } finally {
        setLoadingItems(false);
      }
      return;
    }

    if (activeProvider.kind === 'gdrive') {
      const acc = linkedAccounts.find(
        (a) => a.email.toLowerCase() === activeProvider.email.toLowerCase()
      );
      if (!acc) {
        setItems([]);
        return;
      }
      setLoadingItems(true);
      try {
        const files = await listWorkspaceDriveFiles(acc.accessToken, {
          scope: 'my_drive',
          pageSize: 35,
        });
        setItems(
          files.map((f) => ({
            id: f.id,
            name: f.name,
            isFolder: f.mimeType === 'application/vnd.google-apps.folder',
            size: f.size ? Number(f.size) : null,
            modifiedAt: f.modifiedTime,
            webUrl: f.webViewLink,
            mimeType: f.mimeType,
          }))
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to read Google Drive account.');
      } finally {
        setLoadingItems(false);
      }
      return;
    }

    if (activeProvider.kind === 'onedrive' || activeProvider.kind === 'box') {
      const sess = activeProvider.kind === 'onedrive' ? oneDriveSession : boxSession;
      if (!sess) {
        setItems([]);
        return;
      }
      setLoadingItems(true);
      try {
        const res = await fetch(`/api/cloud/${activeProvider.kind}/files`, {
          headers: { Authorization: `Bearer ${sess.token}` },
        });
        const data = (await res.json()) as { items?: CloudItem[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to list cloud files.');
        setItems(data.items ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Cloud listing failed.');
      } finally {
        setLoadingItems(false);
      }
      return;
    }

    if (activeProvider.kind === 'mount') {
      setLoadingItems(true);
      try {
        const res = (await authedFetch(`/api/cloud/mounts/${activeProvider.mountId}/probe`, {
          method: 'POST',
        })) as { ok: boolean; status: number; contentType?: string; message?: string };
        setProbeResult(
          res.ok
            ? `Reachable (HTTP ${res.status}, ${res.contentType || 'unknown type'}) — Read-only mount verified.`
            : res.message || `Mount returned HTTP ${res.status}.`
        );
        setItems([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to probe mount.');
      } finally {
        setLoadingItems(false);
      }
    }
  }, [activeProvider, authedFetch, boxSession, linkedAccounts, localFiles, oneDriveSession]);

  useEffect(() => {
    if (subTab === 'explorer') {
      void loadExplorerItems();
    }
  }, [subTab, loadExplorerItems]);

  const startThirdPartyOAuth = async (provider: 'onedrive' | 'box') => {
    setError(null);
    try {
      const res = await fetch(`/api/cloud/${provider}/auth-url`);
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || `${provider} OAuth is not configured on the server yet.`);
      }
      const popup = window.open(
        data.url,
        `nexus-${provider}-oauth`,
        'width=540,height=680,noopener=false'
      );
      if (!popup) {
        setError('Popup blocked by browser. Allow popups for this studio to complete OAuth.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start OAuth.');
    }
  };

  const handleOpenItemIn = async (item: CloudItem, target: 'enclave' | 'lab') => {
    setError(null);
    try {
      let content = '';
      if (item.localFile) {
        content = (await item.localFile.text()).slice(0, 120_000);
      } else if (activeProvider.kind === 'gdrive' || activeProvider.kind === 'gdrive_all') {
        const targetEmail =
          activeProvider.kind === 'gdrive' ? activeProvider.email : item.accountEmail || '';
        const acc = linkedAccounts.find(
          (a) => a.email.toLowerCase() === targetEmail.toLowerCase()
        );
        if (!acc) throw new Error('Google Drive account token not active.');
        content = await readDriveTextContent(
          acc.accessToken,
          item.id,
          item.mimeType || 'text/plain'
        );
      } else {
        content = `# Read-Only Cloud Reference\nName: ${item.name}\nProvider: ${activeProvider.kind}\nLink: ${item.webUrl || 'N/A'}\n`;
      }

      if (target === 'enclave') {
        onSendFileToEnclave({
          name: item.name,
          content,
          driveFileId:
            activeProvider.kind === 'gdrive' || activeProvider.kind === 'gdrive_all'
              ? item.id
              : undefined,
        });
      } else {
        onOpenLabWithCode({ name: item.name, content });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open file.');
    }
  };

  const handleLocalFolderPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []).slice(0, 120);
    const mapped: CloudItem[] = fileList.map((f, idx) => ({
      id: `local-${idx}-${f.name}`,
      name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
      isFolder: false,
      size: f.size,
      modifiedAt: new Date(f.lastModified).toISOString(),
      localFile: f,
    }));
    setLocalFiles(mapped);
    setActiveProvider({ kind: 'local' });
    setNotice(`Mounted ${mapped.length} read-only local/iCloud-synced file(s) in browser memory.`);
  };

  const handleCreateMount = async () => {
    if (!mountName.trim() || !mountUrl.trim()) return;
    setError(null);
    try {
      const res = (await authedFetch('/api/cloud/mounts', {
        method: 'POST',
        body: JSON.stringify({
          name: mountName.trim(),
          protocol: mountProtocol,
          endpointUrl: mountUrl.trim(),
        }),
      })) as { mount: CustomMount };
      setMounts((prev) => [res.mount, ...prev]);
      setMountName('');
      setMountUrl('');
      setNotice(`Registered read-only ${res.mount.protocol.toUpperCase()} mount "${res.mount.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add mount.');
    }
  };

  const handleDeleteMount = async (id: string) => {
    try {
      await authedFetch(`/api/cloud/mounts/${id}`, { method: 'DELETE' });
      setMounts((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove mount.');
    }
  };

  const handleCreatePlugin = async () => {
    if (!pluginName.trim() || !pluginUrl.trim()) return;
    setError(null);
    try {
      const res = (await authedFetch('/api/plugins', {
        method: 'POST',
        body: JSON.stringify({
          name: pluginName.trim(),
          category: pluginCategory,
          endpointUrl: pluginUrl.trim(),
          description: pluginDesc.trim(),
        }),
      })) as { plugin: StudioPlugin };
      setPlugins((prev) => [res.plugin, ...prev]);
      setPluginName('');
      setPluginUrl('');
      setPluginDesc('');
      setNotice(`Installed plugin connector "${res.plugin.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to install plugin.');
    }
  };

  const handleDeletePlugin = async (id: string) => {
    try {
      await authedFetch(`/api/plugins/${id}`, { method: 'DELETE' });
      setPlugins((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete plugin.');
    }
  };

  const handleScanBluetooth = async () => {
    setError(null);
    const bt = (navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{
          id: string;
          name?: string;
          gatt?: { connected: boolean };
        }>;
      };
    }).bluetooth;

    if (!bt) {
      setError(
        'Web Bluetooth is unavailable in this browser or iframe. Open the installed PWA in Chrome/Edge on desktop or Android to scan BLE peripherals.'
      );
      return;
    }

    setBleBusy(true);
    try {
      const dev = await bt.requestDevice({ acceptAllDevices: true });
      setBleDevices((prev) => [
        {
          id: dev.id,
          name: dev.name || 'Unnamed BLE Peripheral',
          connected: Boolean(dev.gatt?.connected),
          discoveredAt: new Date().toISOString(),
        },
        ...prev.filter((d) => d.id !== dev.id),
      ]);
      setNotice(`Discovered BLE device "${dev.name || dev.id}".`);
    } catch (err) {
      if ((err as Error)?.name !== 'NotFoundError') {
        setError(err instanceof Error ? err.message : 'Bluetooth discovery cancelled.');
      }
    } finally {
      setBleBusy(false);
    }
  };

  const handleLocateAndGround = async () => {
    setGeoBusy(true);
    setError(null);
    try {
      const coords = await new Promise<{ latitude: number; longitude: number; accuracy: number } | null>(
        (resolve) => {
          if (!navigator.geolocation) {
            resolve(null);
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) =>
              resolve({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: Math.round(pos.coords.accuracy),
              }),
            () => resolve(null),
            { timeout: 6000 }
          );
        }
      );
      if (coords) setGeoCoords(coords);

      const data = await seededPostJson<{
        text?: string;
        groundingSources?: Array<{ title: string; uri: string }>;
        error?: string;
      }>('/api/gemini/route', {
        specialist: 'geo_home',
        forceMapsCheck: true,
        userLatLng: coords
          ? { latitude: coords.latitude, longitude: coords.longitude }
          : null,
        messages: [{ role: 'user', text: geoQuery.trim() }],
      });
      setGeoAnswer(data.text || '');
      setGeoLinks(data.groundingSources ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Location query failed.');
    } finally {
      setGeoBusy(false);
    }
  };

  const handleAddHomeDevice = async () => {
    if (!deviceName.trim() || !deviceRoom.trim()) return;
    setError(null);
    try {
      const res = (await authedFetch('/api/home/devices', {
        method: 'POST',
        body: JSON.stringify({
          name: deviceName.trim(),
          room: deviceRoom.trim(),
          deviceType,
          webhookUrl: deviceWebhook.trim() || undefined,
        }),
      })) as { device: SmartHomeDevice };
      setHomeDevices((prev) => [res.device, ...prev]);
      setDeviceName('');
      setDeviceWebhook('');
      setNotice(`Registered smart home device "${res.device.name}" (${res.device.room}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register smart home device.');
    }
  };

  const handleTriggerHomeDevice = async (dev: SmartHomeDevice, action: string) => {
    setError(null);
    try {
      const res = (await authedFetch(`/api/home/devices/${dev.id}/trigger`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      })) as { device: SmartHomeDevice; note?: string; dispatched?: boolean };
      setHomeDevices((prev) => prev.map((d) => (d.id === dev.id ? res.device : d)));
      setNotice(
        res.dispatched
          ? `Dispatched "${action}" to ${dev.name} webhook.`
          : `Recorded "${action}" on ${dev.name}. ${res.note || ''}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Routine dispatch failed.');
    }
  };

  const handleDeleteHomeDevice = async (id: string) => {
    try {
      await authedFetch(`/api/home/devices/${id}`, { method: 'DELETE' });
      setHomeDevices((prev) => prev.filter((d) => d.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove device.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Owlfiles Multi-Cloud Explorer, Plugin Sphere & Omni-Discovery
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Anchored under your Google Sign-In hub: browse Multi-Account Google Drive, OneDrive, Box, WebDAV/S3, and local iCloud-synced folders read-only, manage API/IDE plugins, and discover Bluetooth, Geolocation/Maps, ADB, and Google Home devices.
          </p>
        </div>
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          {(
            [
              ['explorer', 'Cloud Explorer'],
              ['plugins', 'API & IDE Plugins'],
              ['omni', 'BLE, Maps & Smart Home'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                subTab === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* TAB 1: OWLFILES-STYLE DUAL-PANE MULTI-CLOUD EXPLORER */}
      {subTab === 'explorer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Provider Rail */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Google Drive Accounts
                </span>
                <button
                  onClick={() => void onAddGoogleAccount()}
                  className="text-[11px] font-semibold text-indigo-600 hover:underline"
                >
                  + Add Account
                </button>
              </div>
              {linkedAccounts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Sign in with Google to browse your Drive accounts here.
                </p>
              ) : (
                <div className="space-y-1">
                  {linkedAccounts.length > 0 && (
                    <button
                      onClick={() => setActiveProvider({ kind: 'gdrive_all' })}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center justify-between gap-2 ${
                        activeProvider.kind === 'gdrive_all'
                          ? 'bg-slate-900 text-white font-semibold'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Cloud className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">All Series Accounts (Unified)</span>
                      </span>
                      <span className="font-mono text-[10px] tabular-nums">
                        {linkedAccounts.length}
                      </span>
                    </button>
                  )}
                  {linkedAccounts.map((acc) => {
                    const active =
                      activeProvider.kind === 'gdrive' && activeProvider.email === acc.email;
                    return (
                      <button
                        key={acc.email}
                        onClick={() => {
                          onSwitchAccount(acc.email);
                          setActiveProvider({ kind: 'gdrive', email: acc.email });
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 ${
                          active
                            ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                            : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <HardDrive className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        <span className="font-mono text-[11px] truncate">{acc.email}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  External Cloud Bridges (Read-Only)
                </span>
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => setActiveProvider({ kind: 'onedrive' })}
                    className={`flex-1 text-left px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 ${
                      activeProvider.kind === 'onedrive'
                        ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span>
                      Microsoft OneDrive {oneDriveSession ? `(${oneDriveSession.userName})` : ''}
                    </span>
                  </button>
                  <button
                    onClick={() => void startThirdPartyOAuth('onedrive')}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800"
                  >
                    {oneDriveSession ? 'Reconnect' : 'Connect'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => setActiveProvider({ kind: 'box' })}
                    className={`flex-1 text-left px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 ${
                      activeProvider.kind === 'box'
                        ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>Box Storage {boxSession ? `(${boxSession.userName})` : ''}</span>
                  </button>
                  <button
                    onClick={() => void startThirdPartyOAuth('box')}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800"
                  >
                    {boxSession ? 'Reconnect' : 'Connect'}
                  </button>
                </div>

                {/* Local / iCloud Drive Synced Folder Picker */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => setActiveProvider({ kind: 'local' })}
                    className={`flex-1 text-left px-2.5 py-2 rounded-lg text-xs flex items-center gap-2 ${
                      activeProvider.kind === 'local'
                        ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Local / iCloud Folder ({localFiles.length})</span>
                  </button>
                  <input
                    ref={localDirInputRef}
                    type="file"
                    multiple
                    webkitdirectory=""
                    className="hidden"
                    onChange={handleLocalFolderPick}
                  />
                  <button
                    onClick={() => localDirInputRef.current?.click()}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50"
                  >
                    Pick Folder
                  </button>
                </div>
              </div>

              {/* WebDAV / S3 Mounts */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  WebDAV / S3-Compatible Mounts (iDrive e2 / Nextcloud)
                </span>
                {mounts.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-1">
                    <button
                      onClick={() => setActiveProvider({ kind: 'mount', mountId: m.id })}
                      className={`flex-1 text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-2 ${
                        activeProvider.kind === 'mount' && activeProvider.mountId === m.id
                          ? 'bg-indigo-50 text-indigo-900 font-semibold border border-indigo-200'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <Server className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="truncate">{m.name}</span>
                      <span className="text-[10px] font-mono uppercase text-slate-400">
                        {m.protocol}
                      </span>
                    </button>
                    <button
                      onClick={() => void handleDeleteMount(m.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="pt-2 space-y-1.5">
                  <div className="flex gap-1.5">
                    <input
                      value={mountName}
                      onChange={(e) => setMountName(e.target.value)}
                      placeholder="Mount name (e.g. iDrive e2)"
                      className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50"
                    />
                    <select
                      value={mountProtocol}
                      onChange={(e) =>
                        setMountProtocol(e.target.value as 'webdav' | 's3' | 'httpfs')
                      }
                      className="px-2 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50"
                    >
                      <option value="webdav">WebDAV</option>
                      <option value="s3">S3</option>
                      <option value="httpfs">HTTPFS</option>
                    </select>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={mountUrl}
                      onChange={(e) => setMountUrl(e.target.value)}
                      placeholder="https://endpoint.example.com/dav/"
                      className="flex-1 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 font-mono"
                    />
                    <button
                      onClick={() => void handleCreateMount()}
                      disabled={!mountName.trim() || !mountUrl.trim()}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* OAuth Callback Reference Card */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-[11px] text-slate-600 space-y-1.5">
              <div className="font-semibold text-slate-800">
                OneDrive & Box OAuth Callback URLs
              </div>
              <p className="text-slate-500">
                Register these exact redirect URIs in Microsoft Entra / Box Developer Console alongside server secrets:
              </p>
              <div className="font-mono text-[10px] bg-white border border-slate-200 rounded p-2 break-all space-y-1">
                <div>OneDrive (Dev): {DEV_APP_URL}/auth/onedrive/callback</div>
                <div>OneDrive (Shared): {SHARED_APP_URL}/auth/onedrive/callback</div>
                <div>Box (Dev): {DEV_APP_URL}/auth/box/callback</div>
                <div>Box (Shared): {SHARED_APP_URL}/auth/box/callback</div>
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                Server status: OneDrive {providerStatus.onedriveConfigured ? 'Ready' : 'Needs env secrets'} · Box{' '}
                {providerStatus.boxConfigured ? 'Ready' : 'Needs env secrets'}
              </div>
            </div>
          </div>

          {/* Right File Explorer Pane */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-800">
                {activeProvider.kind === 'gdrive'
                  ? `Google Drive · ${activeProvider.email}`
                  : activeProvider.kind === 'onedrive'
                    ? 'Microsoft OneDrive (Read-Only)'
                    : activeProvider.kind === 'box'
                      ? 'Box Cloud Storage (Read-Only)'
                      : activeProvider.kind === 'mount'
                        ? `Custom Mount · ${mounts.find((m) => m.id === activeProvider.mountId)?.name || ''}`
                        : 'Local / iCloud Synced Folder (Read-Only)'}
              </div>
              <button
                onClick={() => void loadExplorerItems()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingItems ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {probeResult && (
              <div className="m-4 p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-900 font-mono">
                {probeResult}
              </div>
            )}

            <div className="flex-1 overflow-auto max-h-[540px]">
              {loadingItems ? (
                <div className="p-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Listing files...
                </div>
              ) : items.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-500">
                  {activeProvider.kind === 'onedrive' && !oneDriveSession
                    ? 'Click Connect next to Microsoft OneDrive on the left to authorize read-only access.'
                    : activeProvider.kind === 'box' && !boxSession
                      ? 'Click Connect next to Box Storage on the left to authorize read-only access.'
                      : activeProvider.kind === 'local'
                        ? 'Click Pick Folder on the left to mount a local or iCloud Drive synced directory.'
                        : 'No files returned for this source.'}
                </div>
              ) : (
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Name</th>
                      <th className="px-3 py-2">Size</th>
                      <th className="px-3 py-2">Modified</th>
                      <th className="px-4 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-medium text-slate-900 max-w-[260px] truncate">
                          {item.name}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">
                          {item.size ? `${(item.size / 1024).toFixed(1)} KB` : '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-500">
                          {item.modifiedAt ? item.modifiedAt.slice(0, 10) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {!item.isFolder && (
                              <>
                                <button
                                  onClick={() => void handleOpenItemIn(item, 'enclave')}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-indigo-50 text-indigo-700 rounded hover:bg-indigo-100"
                                >
                                  <Terminal className="w-3 h-3" />
                                  Enclave
                                </button>
                                <button
                                  onClick={() => void handleOpenItemIn(item, 'lab')}
                                  className="px-2 py-1 text-[11px] font-medium bg-slate-100 text-slate-700 rounded hover:bg-slate-200"
                                >
                                  Lab
                                </button>
                              </>
                            )}
                            {item.webUrl && (
                              <a
                                href={item.webUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1 text-slate-400 hover:text-indigo-600"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MODULAR API & IDE PLUGIN CONNECTOR SPHERE */}
      {subTab === 'plugins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Plug className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Register API / IDE / ADB Plugin Connector
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              Extend Nexus Studio with HTTPS API connectors, Stagehand/xjterm IDE extensions, or cloud-sync relays. All endpoints require public HTTPS.
            </p>
            <input
              value={pluginName}
              onChange={(e) => setPluginName(e.target.value)}
              placeholder="Plugin Name (e.g. GitHub Actions Relay)"
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
            />
            <select
              value={pluginCategory}
              onChange={(e) => setPluginCategory(e.target.value as StudioPlugin['category'])}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
            >
              <option value="api-connector">API Connector</option>
              <option value="ide-extension">IDE / xjterm Extension</option>
              <option value="adb-bridge">ADB / Edge Bridge</option>
              <option value="cloud-sync">Cloud Sync Adapter</option>
            </select>
            <input
              value={pluginUrl}
              onChange={(e) => setPluginUrl(e.target.value)}
              placeholder="https://api.example.com/v1/manifest"
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono"
            />
            <textarea
              value={pluginDesc}
              onChange={(e) => setPluginDesc(e.target.value)}
              rows={3}
              placeholder="What this connector provides..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50"
            />
            <button
              onClick={() => void handleCreatePlugin()}
              disabled={!pluginName.trim() || !pluginUrl.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Install Plugin Connector
            </button>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Installed Plugins ({plugins.length})</span>
              <span className="font-mono text-[11px] text-slate-400">HTTPS-Only Policy</span>
            </div>
            <div className="divide-y divide-slate-100">
              {plugins.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  No custom plugins installed yet. Add an HTTPS API connector or IDE extension on the left.
                </div>
              ) : (
                plugins.map((p) => (
                  <div key={p.id} className="p-4 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{p.name}</span>
                        <span className="text-[10px] font-mono uppercase text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                          {p.category}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {p.endpointUrl}
                      </div>
                      {p.description && (
                        <p className="text-xs text-slate-600 mt-1">{p.description}</p>
                      )}
                    </div>
                    <button
                      onClick={() => void handleDeletePlugin(p.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: OMNI-DISCOVERY (WEB BLUETOOTH, GEOLOCATION/MAPS, ADB & GOOGLE HOME) */}
      {subTab === 'omni' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Web Bluetooth + Wireless ADB */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Bluetooth className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Nearby Bluetooth (BLE) & Wireless ADB
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleScanBluetooth()}
                  disabled={bleBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
                >
                  {bleBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bluetooth className="w-3.5 h-3.5" />}
                  Scan BLE
                </button>
                <button
                  onClick={onOpenAdbBridge}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  ADB UUID Bridge
                </button>
              </div>
            </div>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              {bleDevices.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Click Scan BLE to open the browser Bluetooth picker and discover nearby peripherals.
                </div>
              ) : (
                bleDevices.map((d) => (
                  <div key={d.id} className="p-3 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{d.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">{d.id}</div>
                    </div>
                    <span className="font-mono text-[11px] text-emerald-700">
                      {d.connected ? 'GATT Connected' : 'Discovered'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Geolocation & Google Maps Grounding */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Compass className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Geolocation & Google Maps Grounding
                </h3>
              </div>
              {geoCoords && (
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {geoCoords.latitude.toFixed(4)}, {geoCoords.longitude.toFixed(4)} (±{geoCoords.accuracy}m)
                </span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                value={geoQuery}
                onChange={(e) => setGeoQuery(e.target.value)}
                placeholder="Ask Maps-grounded location question..."
                className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
              />
              <button
                onClick={() => void handleLocateAndGround()}
                disabled={geoBusy || !geoQuery.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-50"
              >
                {geoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <MapPin className="w-3.5 h-3.5" />}
                Locate
              </button>
            </div>
            {geoAnswer && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-2 max-h-[210px] overflow-y-auto">
                <p className="whitespace-pre-wrap">{geoAnswer}</p>
                {geoLinks.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap gap-2">
                    {geoLinks.map((l) => (
                      <a
                        key={l.uri}
                        href={l.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline"
                      >
                        {l.title} <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Google Home & Smart Device Automation Bridge */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Home className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Google Home & Smart Device Automation Bridge
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
              <input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="Device name (e.g. Studio Desk Lamp)"
                className="md:col-span-3 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
              />
              <input
                value={deviceRoom}
                onChange={(e) => setDeviceRoom(e.target.value)}
                placeholder="Room"
                className="md:col-span-2 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
              />
              <select
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value as SmartHomeDevice['deviceType'])}
                className="md:col-span-2 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
              >
                <option value="light">Light</option>
                <option value="thermostat">Thermostat</option>
                <option value="speaker">Google Nest Speaker</option>
                <option value="camera">Camera</option>
                <option value="switch">Smart Switch</option>
                <option value="sensor">Sensor</option>
              </select>
              <input
                value={deviceWebhook}
                onChange={(e) => setDeviceWebhook(e.target.value)}
                placeholder="Optional HTTPS routine webhook (IFTTT / Home Assistant Cloud)"
                className="md:col-span-3 px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono"
              />
              <button
                onClick={() => void handleAddHomeDevice()}
                disabled={!deviceName.trim()}
                className="md:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Device
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {homeDevices.length === 0 ? (
                <div className="md:col-span-3 p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No smart home devices registered yet. Add a Google Home / Matter / Home Assistant Cloud device above to trigger routines.
                </div>
              ) : (
                homeDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="p-3.5 border border-slate-200 rounded-lg bg-slate-50/50 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900">{dev.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {dev.room} · <span className="font-mono uppercase">{dev.deviceType}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => void handleDeleteHomeDevice(dev.id)}
                        className="p-1 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(['toggle', 'activate', 'status'] as const).map((action) => (
                        <button
                          key={action}
                          onClick={() => void handleTriggerHomeDevice(dev, action)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-slate-200 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 rounded-md"
                        >
                          <Zap className="w-3 h-3" />
                          {action}
                        </button>
                      ))}
                    </div>
                    {dev.lastAction && (
                      <div className="text-[10px] font-mono text-slate-500">
                        Last: {dev.lastAction}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
