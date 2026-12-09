import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  Code2,
  Download,
  FileCode2,
  FolderDown,
  FolderTree,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildSandboxedPreviewHtml,
  createStarterSampleZip,
  exportUniversalZipBlob,
  formatBytes,
  getRuntimeLabel,
  installPackageToDeviceDirectory,
  InstallPipelineStep,
  MAX_ZIP_BYTES,
  PackageConfigValues,
  PackageProjectType,
  repackageUniversalInstance,
  triggerBlobDownload,
  UniversalPackageManifest,
  UniversalTargetAdapter,
  unpackAndRestructureZip,
  VirtualPackageFile,
} from '../utils/universalPackageEngine';

type PackageWorkspaceTab = 'overview' | 'config' | 'runner' | 'device';
type RuntimeFilter = 'all' | PackageProjectType;

interface ConsoleEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error';
  message: string;
  timestamp: string;
}

export interface UniversalPackageManagerViewProps {
  packages: UniversalPackageManifest[];
  selectedPackageId: string | null;
  selectedFiles: VirtualPackageFile[];
  isLoadingRegistry: boolean;
  isSignedIn: boolean;
  ownerId: string;
  driveAccessToken: string | null;
  autoLaunchRunnerToken?: number;
  onSelectPackage: (packageId: string) => void;
  onInstallPackage: (manifest: UniversalPackageManifest, files: VirtualPackageFile[]) => Promise<void>;
  onUpdatePackage: (manifest: UniversalPackageManifest, files: VirtualPackageFile[]) => Promise<void>;
  onDeletePackage: (packageId: string) => Promise<void>;
  onSaveZipToDrive?: (filename: string, blob: Blob) => Promise<void>;
}

const RUNTIME_FILTERS: Array<{ id: RuntimeFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'web_static', label: 'Web' },
  { id: 'react_vite', label: 'React / TS' },
  { id: 'node_cli', label: 'Node' },
  { id: 'python_app', label: 'Python' },
  { id: 'universal_hybrid', label: 'Hybrid' },
  { id: 'config_pack', label: 'Config' },
];

const ADAPTER_OPTIONS: Array<{ id: UniversalTargetAdapter; label: string; detail: string }> = [
  { id: 'web_sandbox', label: 'Sandboxed Web Runtime', detail: 'Isolated iframe runner with console bridge' },
  { id: 'offline_html', label: 'Offline HTML Capsule', detail: 'Single-file portable HTML snapshot' },
  { id: 'device_fs', label: 'Local Device Directory', detail: 'File System Access & POSIX/PowerShell installers' },
  { id: 'cli_bundle', label: 'CLI & Universal Bundle', detail: 'Canonical .zip with nexus.universal.json' },
];

export const UniversalPackageManagerView: React.FC<UniversalPackageManagerViewProps> = ({
  packages,
  selectedPackageId,
  selectedFiles,
  isLoadingRegistry,
  isSignedIn,
  ownerId,
  driveAccessToken,
  autoLaunchRunnerToken,
  onSelectPackage,
  onInstallPackage,
  onUpdatePackage,
  onDeletePackage,
  onSaveZipToDrive,
}) => {
  const [activeTab, setActiveTab] = useState<PackageWorkspaceTab>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [runtimeFilter, setRuntimeFilter] = useState<RuntimeFilter>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [pipelineSteps, setPipelineSteps] = useState<InstallPipelineStep[]>([]);
  const [statusNotice, setStatusNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Config & File Editor state
  const [draftConfig, setDraftConfig] = useState<PackageConfigValues | null>(null);
  const [draftFiles, setDraftFiles] = useState<VirtualPackageFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvValue, setNewEnvValue] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Runner state
  const [isRunnerActive, setIsRunnerActive] = useState(false);
  const [runnerNonce, setRunnerNonce] = useState(0);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);

  // Export & Device install state
  const [isExporting, setIsExporting] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.id === selectedPackageId) || packages[0] || null,
    [packages, selectedPackageId]
  );

  // Sync draft editor state when selected package or files change
  useEffect(() => {
    if (!selectedPackage) {
      setDraftConfig(null);
      setDraftFiles([]);
      setSelectedFilePath('');
      setIsDirty(false);
      return;
    }
    setDraftConfig(JSON.parse(JSON.stringify(selectedPackage.config)) as PackageConfigValues);
    setDraftFiles(selectedFiles);
    setSelectedFilePath(selectedFiles[0]?.universalPath ?? '');
    setIsDirty(false);
    setConsoleLogs([]);
  }, [selectedPackage?.id, selectedPackage?.sha256, selectedFiles]);

  // If Xjterm invoked `pkg run <id>`, switch to runner tab and launch
  useEffect(() => {
    if (autoLaunchRunnerToken && autoLaunchRunnerToken > 0 && selectedPackage) {
      setActiveTab('runner');
      setIsRunnerActive(true);
      setRunnerNonce((n) => n + 1);
    }
  }, [autoLaunchRunnerToken, selectedPackage?.id]);

  // Listen to sandboxed iframe console postMessage events
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type !== 'NEXUS_PKG_CONSOLE') return;
      if (!selectedPackage || data.packageId !== selectedPackage.id) return;
      const level = ['log', 'info', 'warn', 'error'].includes(data.level) ? data.level : 'log';
      const entry: ConsoleEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        level,
        message: String(data.message ?? '').slice(0, 1000),
        timestamp: typeof data.timestamp === 'string' ? data.timestamp.slice(11, 19) : new Date().toISOString().slice(11, 19),
      };
      setConsoleLogs((prev) => [...prev.slice(-120), entry]);
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [selectedPackage?.id]);

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (runtimeFilter !== 'all' && pkg.detectedType !== runtimeFilter) return false;
      if (!q) return true;
      return (
        pkg.name.toLowerCase().includes(q) ||
        pkg.slug.toLowerCase().includes(q) ||
        pkg.description.toLowerCase().includes(q) ||
        pkg.detectedType.toLowerCase().includes(q)
      );
    });
  }, [packages, runtimeFilter, searchQuery]);

  const processZipFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.zip') && file.type !== 'application/zip' && file.type !== 'application/x-zip-compressed') {
        setStatusNotice({ kind: 'err', text: 'Please select a .zip archive file.' });
        return;
      }

      setIsInstalling(true);
      setStatusNotice(null);
      try {
        const result = await unpackAndRestructureZip({
          file,
          ownerId: ownerId || 'local-operator',
          onProgress: (steps) => setPipelineSteps(steps),
        });
        await onInstallPackage(result.manifest, result.files);
        onSelectPackage(result.manifest.id);
        setActiveTab('overview');
        setStatusNotice({
          kind: result.manifest.redactionCount > 0 ? 'warn' : 'ok',
          text:
            result.manifest.redactionCount > 0
              ? `Installed "${result.manifest.name}" v${result.manifest.version} (${result.manifest.fileCount} files). DLP auto-redacted ${result.manifest.redactionCount} sensitive item(s).`
              : `Installed "${result.manifest.name}" v${result.manifest.version} (${result.manifest.fileCount} files mapped into universal structure).`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNotice({ kind: 'err', text: msg });
      } finally {
        setIsInstalling(false);
      }
    },
    [onInstallPackage, onSelectPackage, ownerId]
  );

  const handleInstallSample = useCallback(
    async (kind: 'web_widget' | 'hybrid_toolkit') => {
      setStatusNotice(null);
      try {
        const sampleFile = await createStarterSampleZip(kind);
        await processZipFile(sampleFile);
      } catch (err) {
        setStatusNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to generate sample archive.',
        });
      }
    },
    [processZipFile]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setIsDragging(false);
      const dropped = e.dataTransfer.files?.[0];
      if (dropped) {
        void processZipFile(dropped);
      }
    },
    [processZipFile]
  );

  const activeFile = useMemo(
    () => draftFiles.find((f) => f.universalPath === selectedFilePath) || draftFiles[0] || null,
    [draftFiles, selectedFilePath]
  );

  const handleUpdateFileContent = (nextText: string) => {
    if (!activeFile || activeFile.isBinary || activeFile.synthetic) return;
    setDraftFiles((prev) =>
      prev.map((f) => (f.universalPath === activeFile.universalPath ? { ...f, textContent: nextText } : f))
    );
    setIsDirty(true);
  };

  const handleAddEnvVar = () => {
    if (!draftConfig) return;
    const key = newEnvKey.trim().replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
    if (!key) return;
    setDraftConfig({
      ...draftConfig,
      envVars: { ...draftConfig.envVars, [key]: newEnvValue.trim().slice(0, 120) },
    });
    setNewEnvKey('');
    setNewEnvValue('');
    setIsDirty(true);
  };

  const handleSaveAndRepackage = async () => {
    if (!selectedPackage || !draftConfig) return;
    setIsSaving(true);
    setStatusNotice(null);
    try {
      const { manifest, files } = await repackageUniversalInstance(selectedPackage, draftFiles, draftConfig);
      await onUpdatePackage(manifest, files);
      setDraftFiles(files);
      setIsDirty(false);
      if (isRunnerActive) {
        setRunnerNonce((n) => n + 1);
      }
      setStatusNotice({
        kind: 'ok',
        text: `Repackaged "${manifest.name}" v${manifest.version} (SHA-256 ${manifest.sha256.slice(0, 12)}). Universal adapters refreshed.`,
      });
    } catch (err) {
      setStatusNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to repackage universal instance.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportUniversalZip = async () => {
    if (!selectedPackage) return;
    setIsExporting(true);
    try {
      const filesToPack = draftFiles.length > 0 ? draftFiles : selectedFiles;
      const blob = await exportUniversalZipBlob(selectedPackage, filesToPack);
      triggerBlobDownload(blob, `${selectedPackage.slug}-universal-v${selectedPackage.version}.zip`);
      setStatusNotice({
        kind: 'ok',
        text: `Downloaded universal bundle "${selectedPackage.slug}-universal-v${selectedPackage.version}.zip".`,
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleInstallToDevice = async () => {
    if (!selectedPackage) return;
    setIsExporting(true);
    setStatusNotice(null);
    try {
      const filesToInstall = draftFiles.length > 0 ? draftFiles : selectedFiles;
      const res = await installPackageToDeviceDirectory(selectedPackage, filesToInstall);
      if (res.supported && res.installedCount > 0) {
        setStatusNotice({
          kind: 'ok',
          text: `Installed ${res.installedCount} universal files directly to local device folder "${res.directoryName}".`,
        });
      } else if (!res.supported) {
        // Automatic fallback to universal .zip download
        const blob = await exportUniversalZipBlob(selectedPackage, filesToInstall);
        triggerBlobDownload(blob, `${selectedPackage.slug}-universal-installer.zip`);
        setStatusNotice({
          kind: 'warn',
          text: res.reason || 'Downloaded Universal .zip installer bundle for local device setup.',
        });
      } else if (res.reason) {
        setStatusNotice({ kind: 'warn', text: res.reason });
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadOfflineHtml = () => {
    if (!selectedPackage) return;
    const filesToUse = draftFiles.length > 0 ? draftFiles : selectedFiles;
    const html = buildSandboxedPreviewHtml(selectedPackage, filesToUse);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    triggerBlobDownload(blob, `${selectedPackage.slug}-universal-instance.html`);
    setStatusNotice({
      kind: 'ok',
      text: `Exported standalone offline HTML instance "${selectedPackage.slug}-universal-instance.html".`,
    });
  };

  const handleSyncToDrive = async () => {
    if (!selectedPackage || !onSaveZipToDrive) return;
    setIsExporting(true);
    try {
      const filesToPack = draftFiles.length > 0 ? draftFiles : selectedFiles;
      const blob = await exportUniversalZipBlob(selectedPackage, filesToPack);
      const filename = `${selectedPackage.slug}-universal-v${selectedPackage.version}.zip`;
      await onSaveZipToDrive(filename, blob);
      setStatusNotice({ kind: 'ok', text: `Saved "${filename}" to Google Drive.` });
    } catch (err) {
      setStatusNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Google Drive sync failed.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const sandboxSrcDoc = useMemo(() => {
    if (!selectedPackage || !isRunnerActive) return '';
    const filesToRun = draftFiles.length > 0 ? draftFiles : selectedFiles;
    return buildSandboxedPreviewHtml(selectedPackage, filesToRun);
  }, [selectedPackage, isRunnerActive, draftFiles, selectedFiles, runnerNonce]);

  const sourceEntryOptions = useMemo(
    () => draftFiles.filter((f) => !f.synthetic).map((f) => f.originalPath),
    [draftFiles]
  );

  return (
    <div className="h-full flex flex-col bg-slate-50 text-slate-900">
      {/* Compact Workspace Header & Intake Strip */}
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-slate-900 tracking-tight">
              Universal Package Manager
            </h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="tabular-nums">{packages.length} installed</span>
              <span aria-hidden="true">·</span>
              <span>{isSignedIn ? 'Firestore Registry + Local VFS' : 'Local Offline VFS'}</span>
              <span aria-hidden="true">·</span>
              <span>DLP Auto-Redaction Active</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) void processZipFile(picked);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => void handleInstallSample('web_widget')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Try Web Sample
            </button>
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => void handleInstallSample('hybrid_toolkit')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Try Hybrid Sample
            </button>
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              Install .zip Package
            </button>
          </div>
        </div>

        {/* Status banner */}
        {statusNotice && (
          <div
            className={`mt-3 px-3.5 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
              statusNotice.kind === 'err'
                ? 'bg-red-50 border-red-200 text-red-800'
                : statusNotice.kind === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {statusNotice.kind === 'err' || statusNotice.kind === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">{statusNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-xs font-medium underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active 5-Stage Installation Pipeline Progress */}
        {pipelineSteps.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-700">
                Installation & Dynamic Restructuring Pipeline
              </span>
              {!isInstalling && (
                <button
                  type="button"
                  onClick={() => setPipelineSteps([])}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Hide log
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
              {pipelineSteps.map((step, idx) => (
                <div
                  key={step.id}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70"
                >
                  <div className="flex items-center justify-between gap-1 text-xs font-medium text-slate-800">
                    <span className="truncate">
                      {idx + 1}. {step.label}
                    </span>
                    <span
                      className={`text-[11px] font-mono shrink-0 ${
                        step.status === 'done'
                          ? 'text-emerald-700'
                          : step.status === 'warning'
                          ? 'text-amber-700'
                          : step.status === 'error'
                          ? 'text-red-700'
                          : step.status === 'running'
                          ? 'text-slate-900'
                          : 'text-slate-400'
                      }`}
                    >
                      {step.status === 'done'
                        ? 'Done'
                        : step.status === 'warning'
                        ? 'Warning'
                        : step.status === 'error'
                        ? 'Failed'
                        : step.status === 'running'
                        ? 'Running'
                        : 'Queued'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 truncate" title={step.detail}>
                    {step.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left Registry Column */}
        <aside className="w-full lg:w-80 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-0">
          {/* Dropzone + Search + Filter */}
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
              className={`cursor-pointer rounded-lg border border-dashed px-3 py-3 text-center transition-colors ${
                isDragging
                  ? 'border-slate-900 bg-slate-100'
                  : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              <Archive className="w-4 h-4 mx-auto text-slate-500 mb-1" />
              <div className="text-xs font-medium text-slate-800">
                Drop a .zip archive or click to browse
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Up to {formatBytes(MAX_ZIP_BYTES)} · Auto-restructures into universal format
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter installed packages..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {RUNTIME_FILTERS.map((flt) => (
                <button
                  key={flt.id}
                  type="button"
                  onClick={() => setRuntimeFilter(flt.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    runtimeFilter === flt.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {flt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Installed Packages List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {isLoadingRegistry ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3].map((row) => (
                  <div key={row} className="h-14 rounded-lg bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredPackages.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-xs font-medium text-slate-700">
                  {packages.length === 0 ? 'No packages installed yet' : 'No matching packages'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {packages.length === 0
                    ? 'Upload any project .zip or load a starter sample above to test dynamic restructuring.'
                    : 'Clear your search query or select All runtimes.'}
                </p>
              </div>
            ) : (
              filteredPackages.map((pkg) => {
                const isSelected = selectedPackage?.id === pkg.id;
                return (
                  <div
                    key={pkg.id}
                    onClick={() => onSelectPackage(pkg.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') onSelectPackage(pkg.id);
                    }}
                    className={`px-4 py-3 cursor-pointer transition-colors ${
                      isSelected ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {pkg.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                          <span>v{pkg.version}</span>
                          <span aria-hidden="true">·</span>
                          <span>{getRuntimeLabel(pkg.detectedType)}</span>
                        </div>
                      </div>
                      {confirmRemoveId === pkg.id ? (
                        <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmRemoveId(null);
                              void onDeletePackage(pkg.id);
                            }}
                            className="px-2 py-0.5 text-[11px] font-medium bg-red-600 text-white rounded hover:bg-red-700"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="px-1.5 py-0.5 text-[11px] text-slate-600 hover:text-slate-900"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title="Uninstall package"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmRemoveId(pkg.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{pkg.fileCount} files</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(pkg.totalBytes)}</span>
                      {pkg.redactionCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-medium">
                            {pkg.redactionCount} redacted
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Detail Workspace */}
        <section className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {!selectedPackage ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="max-w-lg text-center space-y-4">
                <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto">
                  <Layers className="w-6 h-6 text-slate-700" />
                </div>
                <h2 className="text-xl font-semibold text-slate-900" style={{ textWrap: 'balance' }}>
                  Unpack, Restructure, and Install Universal Packages
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Drop any project <span className="font-mono">.zip</span> archive to automatically scan for sensitive data, normalize its file tree into canonical universal layers (<span className="font-mono">runtime/</span>, <span className="font-mono">config/</span>, <span className="font-mono">assets/</span>, <span className="font-mono">source/</span>, <span className="font-mono">targets/</span>), edit configuration live, run inside an isolated sandbox, and install directly to your device.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload .zip Package
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleInstallSample('web_widget')}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    Load Web Workbench Sample
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleInstallSample('hybrid_toolkit')}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    Load Hybrid Node + Python Sample
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Selected Package Header + Sub-Navigation */}
              <div className="bg-white border-b border-slate-200 px-6 pt-4">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900 truncate">
                      {selectedPackage.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{getRuntimeLabel(selectedPackage.detectedType)}</span>
                      <span aria-hidden="true">·</span>
                      <span>v{selectedPackage.version}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedPackage.fileCount} files</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(selectedPackage.totalBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>sha256:{selectedPackage.sha256.slice(0, 12)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          selectedPackage.installStatus === 'warning_redacted'
                            ? 'text-amber-700 font-medium'
                            : 'text-emerald-700 font-medium'
                        }
                      >
                        {selectedPackage.installStatus === 'warning_redacted'
                          ? 'Installed (DLP Redacted)'
                          : selectedPackage.installStatus === 'configured'
                          ? 'Configured & Repackaged'
                          : 'Installed'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('runner');
                        setIsRunnerActive(true);
                        setRunnerNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Launch Instance
                    </button>
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleInstallToDevice()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <FolderDown className="w-3.5 h-3.5" />
                      Install to Device
                    </button>
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => void handleExportUniversalZip()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Universal .zip
                    </button>
                  </div>
                </div>

                <nav className="flex items-center gap-6 text-xs font-medium -mb-px overflow-x-auto">
                  {(
                    [
                      { id: 'overview', label: 'Overview & Structure Map' },
                      { id: 'config', label: `Files & Config${isDirty ? ' *' : ''}` },
                      { id: 'runner', label: 'Universal Instance Runner' },
                      { id: 'device', label: 'Device Install & Export' },
                    ] as Array<{ id: PackageWorkspaceTab; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`py-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === tab.id
                          ? 'border-slate-900 text-slate-900'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
              </div>

              {/* Tab Viewport */}
              <div className="flex-1 min-h-0 overflow-y-auto p-6">
                {/* TAB 1: OVERVIEW & DYNAMIC STRUCTURE MAP */}
                {activeTab === 'overview' && (
                  <div className="max-w-5xl space-y-6">
                    <p className="text-sm text-slate-600">{selectedPackage.description}</p>

                    {/* Compact 4-Column Metric Row */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-white border border-slate-200 rounded-lg p-4">
                        <div className="text-xs text-slate-500">Original Entrypoint</div>
                        <div className="mt-1 text-sm font-mono font-medium text-slate-900 truncate" title={selectedPackage.entryPoint}>
                          {selectedPackage.entryPoint}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg p-4">
                        <div className="text-xs text-slate-500">Universal Entrypoint</div>
                        <div className="mt-1 text-sm font-mono font-medium text-slate-900 truncate" title={selectedPackage.universalEntry}>
                          {selectedPackage.universalEntry}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg p-4">
                        <div className="text-xs text-slate-500">DLP Redactions</div>
                        <div className="mt-1 text-sm font-mono tabular-nums font-medium text-slate-900">
                          {selectedPackage.redactionCount === 0
                            ? '0 (Clean)'
                            : `${selectedPackage.redactionCount} Auto-Masked`}
                        </div>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg p-4">
                        <div className="text-xs text-slate-500">Universal Adapters</div>
                        <div className="mt-1 text-sm font-mono tabular-nums font-medium text-slate-900">
                          {selectedPackage.targetAdapters.length} Targets Ready
                        </div>
                      </div>
                    </div>

                    {/* Dynamic Code Structuring Remap Table */}
                    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            Dynamic Code Structuring Remap
                          </h3>
                          <p className="text-xs text-slate-500 mt-0.5">
                            How raw archive paths were normalized into the canonical universal instance envelope.
                          </p>
                        </div>
                        <span className="text-xs font-mono text-slate-500 tabular-nums">
                          {selectedPackage.structureMap.length} mapped paths
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                              <th className="py-2.5 px-4">Original Archive Path</th>
                              <th className="py-2.5 px-4">Universal Path</th>
                              <th className="py-2.5 px-4">Layer</th>
                              <th className="py-2.5 px-4 text-right">Size</th>
                              <th className="py-2.5 px-4 text-right">DLP Scan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 text-xs">
                            {selectedPackage.structureMap.map((entry) => (
                              <tr key={`${entry.originalPath}-${entry.universalPath}`} className="hover:bg-slate-50">
                                <td className="py-2.5 px-4 font-mono text-slate-600">{entry.originalPath}</td>
                                <td className="py-2.5 px-4 font-mono text-slate-900 font-medium">{entry.universalPath}</td>
                                <td className="py-2.5 px-4 font-mono text-slate-600">{entry.layer}/</td>
                                <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600">
                                  {formatBytes(entry.byteSize)}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono">
                                  {entry.redactedCount > 0 ? (
                                    <span className="text-amber-700">{entry.redactedCount} redacted</span>
                                  ) : (
                                    <span className="text-emerald-700">Clean</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Installation Audit Log */}
                    <div className="bg-white border border-slate-200 rounded-lg p-4">
                      <h3 className="text-sm font-semibold text-slate-900 mb-2">
                        Package Manager Installation Log
                      </h3>
                      <div className="space-y-1 font-mono text-xs text-slate-600">
                        {selectedPackage.installLog.map((line, i) => (
                          <div key={i} className="leading-relaxed">
                            <span className="text-slate-400 mr-2 tabular-nums">
                              {String(i + 1).padStart(2, '0')}.
                            </span>
                            {line}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: PROJECT FILES & CONFIGURATION EDITOR */}
                {activeTab === 'config' && draftConfig && (
                  <div className="max-w-6xl space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Configure Project Files & Universal Manifest
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Edit universal metadata, environment parameters, or source files, then click Save & Repackage to rebuild all target adapters.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isSaving || !isDirty}
                        onClick={() => void handleSaveAndRepackage()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {isSaving ? 'Repackaging...' : 'Save & Repackage'}
                      </button>
                    </div>

                    {/* Structured Configuration Form */}
                    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <label className="block">
                          <span className="text-xs font-medium text-slate-700">Package Name</span>
                          <input
                            type="text"
                            value={draftConfig.name}
                            onChange={(e) => {
                              setDraftConfig({ ...draftConfig, name: e.target.value });
                              setIsDirty(true);
                            }}
                            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-slate-700">Version</span>
                          <input
                            type="text"
                            value={draftConfig.version}
                            onChange={(e) => {
                              setDraftConfig({ ...draftConfig, version: e.target.value });
                              setIsDirty(true);
                            }}
                            className="mt-1 w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-slate-700">Runtime Profile</span>
                          <select
                            value={draftConfig.runtimeTarget}
                            onChange={(e) => {
                              setDraftConfig({
                                ...draftConfig,
                                runtimeTarget: e.target.value as PackageProjectType,
                              });
                              setIsDirty(true);
                            }}
                            className="mt-1 w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                          >
                            <option value="web_static">Web / Static HTML</option>
                            <option value="react_vite">React / Vite / TypeScript</option>
                            <option value="node_cli">Node.js / CLI</option>
                            <option value="python_app">Python Application</option>
                            <option value="universal_hybrid">Universal Hybrid</option>
                            <option value="config_pack">Configuration Archive</option>
                          </select>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <label className="block">
                          <span className="text-xs font-medium text-slate-700">Primary Entrypoint</span>
                          <select
                            value={draftConfig.entryPoint}
                            onChange={(e) => {
                              setDraftConfig({ ...draftConfig, entryPoint: e.target.value });
                              setIsDirty(true);
                            }}
                            className="mt-1 w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                          >
                            {sourceEntryOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium text-slate-700">Description</span>
                          <input
                            type="text"
                            value={draftConfig.description}
                            onChange={(e) => {
                              setDraftConfig({ ...draftConfig, description: e.target.value });
                              setIsDirty(true);
                            }}
                            className="mt-1 w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                          />
                        </label>
                      </div>

                      {/* Target Adapters Checkboxes */}
                      <div className="pt-3 border-t border-slate-100">
                        <div className="text-xs font-medium text-slate-700 mb-2">
                          Generated Universal Target Adapters
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                          {ADAPTER_OPTIONS.map((adapter) => {
                            const checked = draftConfig.targetAdapters.includes(adapter.id);
                            return (
                              <label
                                key={adapter.id}
                                className="flex items-start gap-2 p-2.5 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...draftConfig.targetAdapters, adapter.id]
                                      : draftConfig.targetAdapters.filter((a) => a !== adapter.id);
                                    setDraftConfig({ ...draftConfig, targetAdapters: next });
                                    setIsDirty(true);
                                  }}
                                  className="mt-0.5 rounded border-slate-300"
                                />
                                <span className="min-w-0">
                                  <span className="block text-xs font-medium text-slate-800">{adapter.label}</span>
                                  <span className="block text-[11px] text-slate-500">{adapter.detail}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      {/* Safe Environment Parameters */}
                      <div className="pt-3 border-t border-slate-100">
                        <div className="text-xs font-medium text-slate-700 mb-2">
                          Configurable Project Environment Parameters (Non-Secret)
                        </div>
                        <div className="space-y-2">
                          {Object.entries(draftConfig.envVars).map(([k, v]) => (
                            <div key={k} className="flex items-center gap-2">
                              <input
                                type="text"
                                readOnly
                                value={k}
                                className="w-56 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                              />
                              <input
                                type="text"
                                value={v}
                                onChange={(e) => {
                                  setDraftConfig({
                                    ...draftConfig,
                                    envVars: { ...draftConfig.envVars, [k]: e.target.value },
                                  });
                                  setIsDirty(true);
                                }}
                                className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const next = { ...draftConfig.envVars };
                                  delete next[k];
                                  setDraftConfig({ ...draftConfig, envVars: next });
                                  setIsDirty(true);
                                }}
                                className="p-1.5 text-slate-400 hover:text-red-600"
                                title="Remove parameter"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              placeholder="NEW_CONFIG_KEY"
                              value={newEnvKey}
                              onChange={(e) => setNewEnvKey(e.target.value)}
                              className="w-56 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                            />
                            <input
                              type="text"
                              placeholder="Default value..."
                              value={newEnvValue}
                              onChange={(e) => setNewEnvValue(e.target.value)}
                              className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-slate-400"
                            />
                            <button
                              type="button"
                              onClick={handleAddEnvVar}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Parameter
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Split Virtual File Tree + Code Editor */}
                    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[420px]">
                      <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
                        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-2 text-xs font-semibold text-slate-700">
                          <FolderTree className="w-3.5 h-3.5" />
                          Universal Virtual Filesystem ({draftFiles.length})
                        </div>
                        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[380px]">
                          {draftFiles.map((file) => {
                            const selected = activeFile?.universalPath === file.universalPath;
                            return (
                              <button
                                key={file.universalPath}
                                type="button"
                                onClick={() => setSelectedFilePath(file.universalPath)}
                                className={`w-full text-left px-3.5 py-2 transition-colors flex items-center justify-between gap-2 ${
                                  selected ? 'bg-slate-100 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span className="font-mono text-xs truncate">{file.universalPath}</span>
                                </span>
                                <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                                  {file.synthetic ? 'auto' : formatBytes(file.byteSize)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="lg:col-span-8 flex flex-col">
                        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Code2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <span className="font-mono text-xs font-medium text-slate-800 truncate">
                              {activeFile?.universalPath || 'Select a file'}
                            </span>
                          </div>
                          {activeFile && (
                            <span className="text-[11px] text-slate-500 font-mono shrink-0">
                              {activeFile.synthetic
                                ? 'Generated universal adapter (read-only)'
                                : activeFile.isBinary
                                ? 'Binary asset'
                                : `Original: ${activeFile.originalPath}`}
                            </span>
                          )}
                        </div>
                        {activeFile ? (
                          activeFile.isBinary ? (
                            <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500">
                              Binary asset ({activeFile.mimeType}, {formatBytes(activeFile.byteSize)}). Preserved cleanly during universal repackaging and export.
                            </div>
                          ) : (
                            <textarea
                              value={activeFile.textContent ?? ''}
                              readOnly={Boolean(activeFile.synthetic)}
                              onChange={(e) => handleUpdateFileContent(e.target.value)}
                              spellCheck={false}
                              className={`flex-1 w-full p-4 font-mono text-xs leading-relaxed focus:outline-none resize-none min-h-[360px] ${
                                activeFile.synthetic ? 'bg-slate-50 text-slate-600' : 'bg-white text-slate-900'
                              }`}
                            />
                          )
                        ) : (
                          <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500">
                            No files cached locally for this package yet. Re-upload its .zip archive to edit files locally.
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 3: SANDBOXED UNIVERSAL INSTANCE RUNNER */}
                {activeTab === 'runner' && (
                  <div className="max-w-6xl space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
                      <div className="flex items-center gap-2 text-xs text-slate-600">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>
                          Origin-isolated sandbox (<span className="font-mono">sandbox="allow-scripts allow-forms"</span> · no access to studio auth or storage)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!isRunnerActive ? (
                          <button
                            type="button"
                            onClick={() => {
                              setIsRunnerActive(true);
                              setRunnerNonce((n) => n + 1);
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Start Instance
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => setRunnerNonce((n) => n + 1)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Reload
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsRunnerActive(false)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0"
                            >
                              <Square className="w-3.5 h-3.5" />
                              Stop
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      {/* Isolated Preview Frame */}
                      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden min-h-[460px] flex flex-col">
                        {isRunnerActive ? (
                          <iframe
                            key={`${selectedPackage.id}-${runnerNonce}`}
                            title={`Universal Instance: ${selectedPackage.name}`}
                            sandbox="allow-scripts allow-forms"
                            srcDoc={sandboxSrcDoc}
                            className="w-full flex-1 min-h-[460px] bg-white border-0"
                          />
                        ) : (
                          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                            <Play className="w-8 h-8 text-slate-400 mb-3" />
                            <div className="text-sm font-medium text-slate-800">
                              Instance Stopped
                            </div>
                            <p className="mt-1 text-xs text-slate-500 max-w-sm">
                              Click Start Instance to boot the universal runtime with your latest saved files and configuration parameters.
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Runtime Console Output */}
                      <div className="lg:col-span-4 bg-slate-900 text-slate-100 border border-slate-800 rounded-lg flex flex-col min-h-[460px]">
                        <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200">
                            <Terminal className="w-3.5 h-3.5" />
                            Instance Console
                          </span>
                          <button
                            type="button"
                            onClick={() => setConsoleLogs([])}
                            className="text-[11px] text-slate-400 hover:text-white"
                          >
                            Clear
                          </button>
                        </div>
                        <div className="flex-1 overflow-y-auto p-3 space-y-1.5 font-mono text-[11px]">
                          {consoleLogs.length === 0 ? (
                            <div className="text-slate-500">
                              Waiting for sandboxed console output...
                            </div>
                          ) : (
                            consoleLogs.map((log) => (
                              <div key={log.id} className="leading-relaxed break-words">
                                <span className="text-slate-500 mr-2 tabular-nums">{log.timestamp}</span>
                                <span
                                  className={
                                    log.level === 'error'
                                      ? 'text-red-400'
                                      : log.level === 'warn'
                                      ? 'text-amber-300'
                                      : log.level === 'info'
                                      ? 'text-teal-300'
                                      : 'text-slate-200'
                                  }
                                >
                                  {log.message}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 4: LOCAL DEVICE INSTALL & UNIVERSAL EXPORT */}
                {activeTab === 'device' && (
                  <div className="max-w-4xl space-y-4">
                    <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
                      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-xl">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Install Directly to Local Device Folder
                          </h3>
                          <p className="mt-1 text-xs text-slate-600">
                            Writes the complete restructured universal directory (<span className="font-mono">{selectedPackage.slug}/runtime, config, assets, source, targets</span>) directly to a folder on your computer using the browser File System Access API, with automatic Universal <span className="font-mono">.zip</span> fallback when embedded.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => void handleInstallToDevice()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <FolderDown className="w-3.5 h-3.5" />
                          Choose Device Folder
                        </button>
                      </div>

                      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-xl">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Download Repackaged Universal Archive (.zip)
                          </h3>
                          <p className="mt-1 text-xs text-slate-600">
                            Exports a clean universal <span className="font-mono">.zip</span> containing your edited source files, <span className="font-mono">config/nexus.universal.json</span>, POSIX <span className="font-mono">install.sh</span>, PowerShell <span className="font-mono">install.ps1</span>, and the web sandbox runner.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => void handleExportUniversalZip()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download Universal .zip
                        </button>
                      </div>

                      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-xl">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Export Standalone Offline HTML Instance
                          </h3>
                          <p className="mt-1 text-xs text-slate-600">
                            Packages the current configuration and inlined assets into a single portable <span className="font-mono">.html</span> file that opens directly in any browser without a server.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleDownloadOfflineHtml}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          Export Offline .html
                        </button>
                      </div>

                      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 max-w-xl">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Sync Universal Bundle to Google Drive
                          </h3>
                          <p className="mt-1 text-xs text-slate-600">
                            {driveAccessToken
                              ? 'Upload the repackaged universal .zip archive directly into your connected Google Drive workspace.'
                              : 'Connect Google Drive in the Google Workspace tab to enable one-click cloud Drive backup of universal bundles.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={!driveAccessToken || !onSaveZipToDrive || isExporting}
                          onClick={() => void handleSyncToDrive()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-40"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          Save to Drive
                        </button>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong className="text-slate-800">CLI Quick Reference:</strong> Manage this package from Xjterm using{' '}
                        <span className="font-mono">pkg list</span>,{' '}
                        <span className="font-mono">pkg info {selectedPackage.slug}</span>,{' '}
                        <span className="font-mono">pkg run {selectedPackage.slug}</span>, or{' '}
                        <span className="font-mono">pkg export {selectedPackage.slug}</span>.
                      </span>
                      <span className="font-mono text-slate-500">
                        {isSignedIn ? 'Firestore Synced' : 'Local Cache Only'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
