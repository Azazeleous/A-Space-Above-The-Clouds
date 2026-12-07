import React, { useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowRight,
  CheckSquare,
  ChevronRight,
  FileText,
  Folder,
  FolderSearch,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  StopCircle,
} from 'lucide-react';
import { ActiveTab, ScannedArtifact } from '../types/forensics';
import {
  auditDriveFilesReadOnly,
  crawlEntireGoogleDrive,
  discoverNexusDriveArtifacts,
  DRIVE_FOLDER_MIME,
  DriveFileEntry,
  enumerateDriveFolderRecursive,
  listDriveFolderChildren,
} from '../utils/driveForensicScanner';

interface DriveAuditViewProps {
  user: User | null;
  accessToken: string | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  authError: string | null;
  auditedDriveCount: number;
  observedTableCount: number;
  onSignIn: () => Promise<void>;
  onReconnectDrive?: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onAuthExpired: () => void;
  onArtifactsAudited: (artifacts: ScannedArtifact[]) => void;
  onNavigateTab: (tab: ActiveTab) => void;
}

function formatBytes(size?: string): string {
  if (!size) return '—';
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export const DriveAuditView: React.FC<DriveAuditViewProps> = ({
  user,
  accessToken,
  needsAuth,
  isLoggingIn,
  authError,
  auditedDriveCount,
  observedTableCount,
  onSignIn,
  onReconnectDrive,
  onSignOut,
  onAuthExpired,
  onArtifactsAudited,
  onNavigateTab,
}) => {
  const [mode, setMode] = useState<'discovery' | 'deep-crawl' | 'browse'>('discovery');
  const [quickFilter, setQuickFilter] = useState<'all' | 'enclave' | 'hidden' | 'media'>('all');
  const [entries, setEntries] = useState<DriveFileEntry[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [folderStack, setFolderStack] = useState<{ id: string; name: string }[]>([
    { id: 'root', name: 'My Drive' },
  ]);
  const [searchInput, setSearchInput] = useState('');
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [isAuditing, setIsAuditing] = useState(false);
  const [auditProgress, setAuditProgress] = useState<{
    current: number;
    total: number;
    path: string;
  } | null>(null);
  const [lastAuditSummary, setLastAuditSummary] = useState<{
    filesAudited: number;
    tablesFound: number;
    redactions: number;
    hits: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const hasAutoDiscoveredRef = useRef(false);

  const handleDriveError = (err: unknown) => {
    if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
      setErrorMessage('Your Google Drive session expired. Please sign in again.');
      onAuthExpired();
      return;
    }
    setErrorMessage(
      err instanceof Error ? err.message : 'Unable to query Google Drive.'
    );
  };

  const runNexusDiscovery = async () => {
    if (!accessToken) return;
    setMode('discovery');
    setIsLoadingList(true);
    setErrorMessage(null);
    setStatusMessage('Searching Google Drive for historical Nexus / GAIA artifacts...');

    try {
      const found = await discoverNexusDriveArtifacts(accessToken, (msg) =>
        setStatusMessage(msg)
      );
      setEntries(found);
      const selectableFiles = found.filter((f) => f.mimeType !== DRIVE_FOLDER_MIME);
      setSelectedIds(new Set(selectableFiles.slice(0, 60).map((f) => f.id)));
      setStatusMessage(
        found.length === 0
          ? 'No files matched the default Nexus/GAIA queries. Try Full-Drive Deep Crawl or Browse Drive Folders.'
          : `Discovered ${found.length} matching item(s) across Google Drive (${selectableFiles.length} file(s) ready for read-only audit).`
      );
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsLoadingList(false);
    }
  };

  const runFullDriveCrawl = async () => {
    if (!accessToken) return;
    setMode('deep-crawl');
    setQuickFilter('all');
    setIsLoadingList(true);
    setErrorMessage(null);
    setStatusMessage('Starting paginated Full-Drive Deep Crawl...');

    try {
      const crawled = await crawlEntireGoogleDrive(
        accessToken,
        (msg) => setStatusMessage(msg),
        400
      );
      setEntries(crawled);
      const priorityFiles = crawled.filter(
        (f) =>
          f.mimeType !== DRIVE_FOLDER_MIME &&
          /(enclave|nexus|sovereign|gaia|irdatabase|\.sqlite|\.db|\.sh|\.meta|\.env|manifest|ledger|readme)/i.test(
            `${f.resolvedPath || ''} ${f.name}`
          )
      );
      setSelectedIds(new Set(priorityFiles.slice(0, 80).map((f) => f.id)));
      setStatusMessage(
        `Indexed ${crawled.length} Drive item(s) (${priorityFiles.length} critical/enclave/hidden candidate(s) pre-selected).`
      );
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsLoadingList(false);
    }
  };

  const loadFolder = async (folderId: string, query?: string) => {
    if (!accessToken) return;
    setIsLoadingList(true);
    setErrorMessage(null);
    setStatusMessage(query ? `Searching Drive for "${query}"...` : 'Loading Drive folder...');

    try {
      const items = await listDriveFolderChildren(accessToken, folderId, query);
      setEntries(items);
      setSelectedIds(new Set());
      setStatusMessage(
        `Showing ${items.length} item(s). Open a folder or select files to run a read-only forensic audit.`
      );
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsLoadingList(false);
    }
  };

  // Automatically trigger read-only Nexus discovery once user connects Drive
  useEffect(() => {
    if (accessToken && !needsAuth && !hasAutoDiscoveredRef.current) {
      hasAutoDiscoveredRef.current = true;
      void runNexusDiscovery();
    }
    if (!accessToken) {
      hasAutoDiscoveredRef.current = false;
    }
  }, [accessToken, needsAuth]);

  const handleEnterFolder = (folder: DriveFileEntry) => {
    const nextStack = [...folderStack, { id: folder.id, name: folder.name }];
    setFolderStack(nextStack);
    setMode('browse');
    setSearchInput('');
    void loadFolder(folder.id);
  };

  const handleBreadcrumbClick = (index: number) => {
    const nextStack = folderStack.slice(0, index + 1);
    setFolderStack(nextStack);
    setMode('browse');
    setSearchInput('');
    void loadFolder(nextStack[nextStack.length - 1].id);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleEntries = entries.filter((e) => {
    if (quickFilter === 'all') return true;
    const text = `${e.resolvedPath || ''} ${e.name}`;
    if (quickFilter === 'enclave') {
      return /(enclave|securefs|vault|sovereign|airgap|sealed)/i.test(text);
    }
    if (quickFilter === 'hidden') {
      return e.name.startsWith('.') || /(^|\/)(\.[^/]+|_hidden|_private)/i.test(text);
    }
    if (quickFilter === 'media') {
      return /^(image|audio|video)\//i.test(e.mimeType);
    }
    return true;
  });

  const selectableEntries = visibleEntries.filter((e) => e.mimeType !== DRIVE_FOLDER_MIME);

  const toggleSelectAll = () => {
    if (selectedIds.size === selectableEntries.length && selectableEntries.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableEntries.map((e) => e.id)));
    }
  };

  const executeAuditOnEntries = async (targetEntries: DriveFileEntry[]) => {
    if (!accessToken || targetEntries.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setIsAuditing(true);
    setErrorMessage(null);
    setLastAuditSummary(null);
    setAuditProgress({ current: 0, total: targetEntries.length, path: 'Preparing read-only audit...' });

    try {
      const audited = await auditDriveFilesReadOnly(
        accessToken,
        targetEntries,
        (current, total, path) => setAuditProgress({ current, total, path }),
        controller.signal
      );

      onArtifactsAudited(audited);

      const tablesFound = audited.reduce((acc, a) => acc + a.extractedTables.length, 0);
      const redactions = audited.reduce((acc, a) => acc + a.redactionCount, 0);
      const hits = audited.reduce((acc, a) => acc + a.keywordHits.length, 0);

      setLastAuditSummary({
        filesAudited: audited.length,
        tablesFound,
        redactions,
        hits,
      });
      setStatusMessage(
        `Read-only audit finished: ${audited.length} Google Drive file(s) hashed and analyzed.`
      );
    } catch (err) {
      handleDriveError(err);
    } finally {
      setIsAuditing(false);
      setAuditProgress(null);
      abortRef.current = null;
    }
  };

  const handleAuditSelected = async () => {
    const chosen = entries.filter((e) => selectedIds.has(e.id));
    await executeAuditOnEntries(chosen);
  };

  const handleAuditFolderRecursively = async (folder: DriveFileEntry) => {
    if (!accessToken) return;
    setIsAuditing(true);
    setErrorMessage(null);
    setStatusMessage(`Enumerating "${folder.name}" recursively (read-only)...`);

    try {
      const files = await enumerateDriveFolderRecursive(
        accessToken,
        folder.id,
        folder.name,
        (msg) => setStatusMessage(msg),
        150
      );
      if (files.length === 0) {
        setStatusMessage(`Folder "${folder.name}" contains no auditable files.`);
        setIsAuditing(false);
        return;
      }
      await executeAuditOnEntries(files);
    } catch (err) {
      handleDriveError(err);
      setIsAuditing(false);
    }
  };

  // Unauthenticated view with official Google Sign-In button styling
  if (needsAuth || !accessToken) {
    return (
      <div className="p-6 max-w-4xl mx-auto space-y-6">
        <div className="border-b border-slate-200 pb-5">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Google Drive Read-Only Forensic Audit
          </h1>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed max-w-2xl">
            Connect your Google Drive with read-only access to locate historical Nexus, Sovereign Link, Core Fusion, and IRDatabase artifacts directly in your Drive without modifying, renaming, or executing any file.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
          {user ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Signed in as {user.displayName || user.email}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {user.email} · Profile persisted across reloads. Reconnect Google Drive to grant fresh in-memory read-only access for this tab.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => void (onReconnectDrive ? onReconnectDrive() : onSignIn())}
                  disabled={isLoggingIn}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white rounded-md text-xs font-semibold hover:bg-indigo-700 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoggingIn ? 'animate-spin' : ''}`} />
                  <span>{isLoggingIn ? 'Reconnecting Drive...' : 'Reconnect Google Drive Access'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Sign in to begin Drive discovery
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed max-w-xl">
                  Once signed in, your Google profile stays active across browser and installed PWA reloads until you explicitly click Sign Out. The workbench searches Drive for Nexus Core, Sovereign Link scripts, SQLite/IRDatabase files, manifests, and ledgers read-only.
                </p>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => void onSignIn()}
                  disabled={isLoggingIn}
                  className="gsi-material-button inline-flex items-center gap-3 px-4 py-2.5 bg-white border border-slate-300 rounded-md text-sm font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-400 transition-colors shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  <span className="w-5 h-5 shrink-0" aria-hidden="true">
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="block w-full h-full"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  </span>
                  <span className="whitespace-nowrap">
                    {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
                  </span>
                </button>
              </div>
            </>
          )}

          {authError && (
            <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-3.5 py-2.5">
              {authError}
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600">
            <div>
              <div className="font-medium text-slate-900">Strictly Read-Only</div>
              <p className="mt-0.5 leading-relaxed">
                Uses read-only Google Drive access; zero write, rename, or delete requests exist in the codebase.
              </p>
            </div>
            <div>
              <div className="font-medium text-slate-900">In-Memory Session Only</div>
              <p className="mt-0.5 leading-relaxed">
                Access credentials stay strictly in browser memory and are cleared immediately on sign-out.
              </p>
            </div>
            <div>
              <div className="font-medium text-slate-900">Automated Redaction</div>
              <p className="mt-0.5 leading-relaxed">
                API keys, OAuth tokens, passwords, private keys, cookies, SSNs, and emails are stripped before display.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Google Drive Read-Only Forensic Audit
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span>Connected as {user?.displayName || 'Google Account'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {auditedDriveCount} Drive artifact(s) audited
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {observedTableCount} observed DB table(s)
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onSignOut()}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>

      {/* Mode Switch + Search + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => void runNexusDiscovery()}
            disabled={isLoadingList || isAuditing}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'discovery'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Nexus / Enclave Discovery
          </button>
          <button
            type="button"
            onClick={() => void runFullDriveCrawl()}
            disabled={isLoadingList || isAuditing}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'deep-crawl'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Full-Drive Deep Crawl
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('browse');
              const current = folderStack[folderStack.length - 1];
              void loadFolder(current.id);
            }}
            disabled={isLoadingList || isAuditing}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'browse'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Browse Folders
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setMode('browse');
              void loadFolder(folderStack[folderStack.length - 1].id, searchInput);
            }}
            className="relative"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search Drive by name or text..."
              className="w-60 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
            />
          </form>

          <button
            type="button"
            disabled={isLoadingList || isAuditing}
            onClick={() =>
              mode === 'discovery'
                ? void runNexusDiscovery()
                : void loadFolder(folderStack[folderStack.length - 1].id, searchInput)
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={selectedIds.size === 0 || isAuditing}
            onClick={() => void handleAuditSelected()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              Audit Selected ({selectedIds.size})
            </span>
          </button>
        </div>
      </div>

      {/* Folder Breadcrumb in Browse Mode */}
      {mode === 'browse' && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-slate-600">
          {folderStack.map((crumb, idx) => (
            <React.Fragment key={crumb.id}>
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
              <button
                type="button"
                onClick={() => handleBreadcrumbClick(idx)}
                className={`hover:text-slate-900 cursor-pointer ${
                  idx === folderStack.length - 1
                    ? 'font-medium text-slate-900'
                    : 'underline underline-offset-2'
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}

      {/* Active Audit Progress Bar */}
      {isAuditing && auditProgress && (
        <div className="bg-white border border-slate-200 rounded-md p-4 space-y-2">
          <div className="flex items-center justify-between gap-4 text-xs">
            <div className="font-medium text-slate-900 truncate">
              Auditing {auditProgress.current} of {auditProgress.total}:{' '}
              <span className="font-mono text-slate-600">{auditProgress.path}</span>
            </div>
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-900 font-medium shrink-0 cursor-pointer"
            >
              <StopCircle className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          </div>
          <div className="h-1.5 w-full bg-slate-100 rounded-xs overflow-hidden">
            <div
              className="h-full bg-slate-900 transition-all"
              style={{
                width: `${
                  auditProgress.total > 0
                    ? Math.round((auditProgress.current / auditProgress.total) * 100)
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Post-Audit Summary & Navigation */}
      {lastAuditSummary && (
        <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-700 space-y-0.5">
            <div className="font-semibold text-slate-900">
              Google Drive Forensic Audit Complete
            </div>
            <div className="font-mono tabular-nums text-slate-600">
              {lastAuditSummary.filesAudited} file(s) hashed · {lastAuditSummary.hits} lexicon hit(s) ·{' '}
              {lastAuditSummary.tablesFound} SQL/SQLite table(s) extracted ·{' '}
              {lastAuditSummary.redactions} sensitive pattern(s) redacted
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('pipeline')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <span>Open Dependency Pipeline</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('erd')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <span>IRDatabase ERD</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('manifest-lineage')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <span>SHA-256 Manifest</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Filter Strip for Enclave / Hidden / Media */}
      {entries.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Filter listed items:</span>
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'enclave', label: 'Enclave / Vault' },
              { id: 'hidden', label: 'Hidden / Dotfiles' },
              { id: 'media', label: 'Media Assets' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setQuickFilter(f.id)}
              className={`px-2.5 py-1 rounded-sm font-medium transition-colors cursor-pointer ${
                quickFilter === f.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {errorMessage && (
        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-4 py-3">
          {errorMessage}
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="text-xs text-slate-600">{statusMessage}</div>
      )}

      {/* Drive Entries Table */}
      <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="py-2.5 px-3 w-10">
                <button
                  type="button"
                  onClick={toggleSelectAll}
                  className="text-slate-600 hover:text-slate-900 cursor-pointer"
                  aria-label="Toggle select all files"
                >
                  {selectableEntries.length > 0 &&
                  selectedIds.size === selectableEntries.length ? (
                    <CheckSquare className="w-4 h-4 text-slate-900" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
              </th>
              <th className="py-2.5 px-3 font-medium">Name & Drive Path</th>
              <th className="py-2.5 px-3 font-medium w-40">Modified UTC</th>
              <th className="py-2.5 px-3 font-medium w-24 text-right">Size</th>
              <th className="py-2.5 px-3 font-medium w-44 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {isLoadingList ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-500">
                  Querying Google Drive read-only...
                </td>
              </tr>
            ) : visibleEntries.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-500">
                  No Drive files match this filter. Try switching to Full-Drive Deep Crawl or clearing the quick filter.
                </td>
              </tr>
            ) : (
              visibleEntries.map((entry) => {
                const isFolder = entry.mimeType === DRIVE_FOLDER_MIME;
                const isSelected = selectedIds.has(entry.id);
                return (
                  <tr key={entry.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-3">
                      {!isFolder ? (
                        <button
                          type="button"
                          onClick={() => toggleSelect(entry.id)}
                          className="text-slate-500 hover:text-slate-900 cursor-pointer"
                          aria-label={`Select ${entry.name}`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-slate-900" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      ) : (
                        <Folder className="w-4 h-4 text-slate-400" />
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        {!isFolder && (
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        {isFolder ? (
                          <button
                            type="button"
                            onClick={() => handleEnterFolder(entry)}
                            className="font-medium text-slate-900 hover:underline underline-offset-2 text-left cursor-pointer"
                          >
                            {entry.name}
                          </button>
                        ) : (
                          <span className="font-mono font-medium text-slate-900">
                            {entry.name}
                          </span>
                        )}
                      </div>
                      {entry.resolvedPath && (
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 break-all">
                          {entry.resolvedPath}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {entry.modifiedTime
                        ? entry.modifiedTime.slice(0, 19).replace('T', ' ')
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-600 whitespace-nowrap">
                      {isFolder ? 'Folder' : formatBytes(entry.size)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {isFolder ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleEnterFolder(entry)}
                            className="text-slate-700 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            disabled={isAuditing}
                            onClick={() => void handleAuditFolderRecursively(entry)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-sm cursor-pointer"
                          >
                            <FolderSearch className="w-3 h-3" />
                            <span>Audit Tree</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isAuditing}
                          onClick={() => void executeAuditOnEntries([entry])}
                          className="text-slate-700 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                        >
                          Audit File
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
