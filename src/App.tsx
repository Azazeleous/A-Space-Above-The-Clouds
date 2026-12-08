import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  Box,
  CheckCircle2,
  Cloud,
  Code2,
  Database,
  Download,
  FileCode2,
  FileSearch,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  LogOut,
  Menu,
  Monitor,
  Network,
  RefreshCw,
  Server,
  Shapes,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import { CloudDiscoveryHubView } from './components/CloudDiscoveryHubView';
import { CloudEnclaveGatewayView } from './components/CloudEnclaveGatewayView';
import { CoreFusionView } from './components/CoreFusionView';
import { DependencyPipelineView } from './components/DependencyPipelineView';
import {
  DocumentCodeLabView,
  LabWorkspaceDoc,
} from './components/DocumentCodeLabView';
import { DriveAuditView } from './components/DriveAuditView';
import { ErdWorkspace } from './components/ErdWorkspace';
import { EvidenceIntakeModal } from './components/EvidenceIntakeModal';
import {
  GaiaErrorBoundary,
  GaiaSSoulStudioView,
} from './components/GaiaSSoulStudioView';
import { GeminiDockWidget } from './components/GeminiDockWidget';
import { GeminiWorkbenchView } from './components/GeminiWorkbenchView';
import { InstallShareHubModal } from './components/InstallShareHubModal';
import { ManifestLineageView } from './components/ManifestLineageView';
import { MindMapMediaView } from './components/MindMapMediaView';
import { MissingEvidenceView } from './components/MissingEvidenceView';
import { NexusThreeArena } from './components/NexusThreeArena';
import { NotebookCompilerView } from './components/NotebookCompilerView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PublisherView } from './components/PublisherView';
import { SovereignLinkView } from './components/SovereignLinkView';
import {
  StagehandSidePanel,
  StagehandToolAction,
} from './components/StagehandSidePanel';
import { WorkspaceHubView } from './components/WorkspaceHubView';
import { XjtermStudioView } from './components/XjtermStudioView';
import {
  INITIAL_ZENITH_QUESTIONS,
  ZENITH_BRIDGE_ANCHOR,
} from './data/forensicBaseline';
import {
  IRDATABASE_REFERENCE_RELATIONSHIPS,
  IRDATABASE_REFERENCE_TABLES,
} from './data/irDatabaseSchema';
import {
  ActiveTab,
  BookMetadata,
  CustomSpriteSheet,
  GeneratedProjectFile,
  LineageEntry,
  LineageStage,
  MediaAsset,
  MindMapEdge,
  MindMapNode,
  PublicationChapter,
  ScannedArtifact,
  SerializedAiSession,
  SpriteKey,
} from './types/forensics';
import { buildDependencyPipeline } from './utils/dependencyPipeline';
import { saveOutputToDriveFolder } from './utils/driveForensicScanner';
import {
  buildForensicMarkdownReport,
  deriveForensicState,
} from './utils/forensicDeriver';
import {
  mergeObservedTablesIntoErd,
  redactSensitiveText,
  scanFilesReadOnly,
} from './utils/forensicScanner';
import {
  addGoogleAccount,
  googleSignIn,
  initAuth,
  LinkedGoogleAccount,
  logout,
  reconnectDriveAccess,
  removeLinkedGoogleAccount,
  subscribeLinkedAccounts,
  switchActiveGoogleAccount,
} from './utils/googleAuth';
import { CompiledNotebookDoc } from './utils/notebookCompiler';

interface NavItem {
  id: ActiveTab;
  label: string;
  breadcrumb: string;
  group: 'studio' | 'forensics';
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'gaiassoul',
    label: 'GaiaSSoul Studio',
    breadcrumb: 'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet',
    group: 'studio',
    icon: Sparkles,
  },
  {
    id: 'workspace-hub',
    label: 'Google Workspace',
    breadcrumb: 'Google Workspace Suite & Multi-Account Shared Hub',
    group: 'studio',
    icon: Globe,
  },
  {
    id: 'cloud-discovery',
    label: 'Cloud & Discovery',
    breadcrumb: 'Owlfiles Multi-Cloud Explorer, Plugins & Smart Home',
    group: 'studio',
    icon: Cloud,
  },
  {
    id: 'cloud-enclave',
    label: 'Cloud Enclave & P2P',
    breadcrumb: 'Drive-Backed Terminal, WebRTC Remote/VoIP & DoH Gateway',
    group: 'studio',
    icon: Server,
  },
  {
    id: 'drive-audit',
    label: 'Google Drive Audit',
    breadcrumb: 'Google Drive Audit & Enclave Discovery',
    group: 'studio',
    icon: HardDrive,
  },
  {
    id: 'pipeline',
    label: 'Dependency Pipeline',
    breadcrumb: 'Document Dependency Pipeline',
    group: 'studio',
    icon: Layers,
  },
  {
    id: 'erd',
    label: 'IRDatabase ERD',
    breadcrumb: 'IRDatabase Schema ERD',
    group: 'studio',
    icon: Database,
  },
  {
    id: 'xjterm',
    label: 'xjterm & GitHub',
    breadcrumb: 'xjterm Synthesizer & GitHub Publisher',
    group: 'studio',
    icon: Terminal,
  },
  {
    id: 'mindmap',
    label: 'Mind Map & Media',
    breadcrumb: 'Sprite Mind Map & Media Vault',
    group: 'studio',
    icon: Shapes,
  },
  {
    id: 'publisher',
    label: 'Sphinx / EPUB',
    breadcrumb: 'Nexus Sphinx & EPUB 3.0 Publisher',
    group: 'studio',
    icon: BookOpen,
  },
  {
    id: 'notebook-compiler',
    label: 'Notebook Compiler',
    breadcrumb: 'IPYNB, Python & Anaconda Notebook Compiler',
    group: 'studio',
    icon: FileCode2,
  },
  {
    id: 'doc-lab',
    label: 'Document & Code Lab',
    breadcrumb: 'Document Viewer, HTML Renderer & Code Runner Lab',
    group: 'studio',
    icon: Code2,
  },
  {
    id: 'gemini-lab',
    label: 'Gemini AI Lab',
    breadcrumb: 'Decisions, Docs, Embeddings & Live Voice',
    group: 'studio',
    icon: Sparkles,
  },
  {
    id: 'three-arena',
    label: '3D Enclave Arena',
    breadcrumb: '3D FF-EE Hamiltonian Mesh, Core Explorer & Shard Game',
    group: 'studio',
    icon: Box,
  },
  {
    id: 'sovereign-link',
    label: 'Sovereign Link Map',
    breadcrumb: 'Output A · Sovereign Link Map',
    group: 'forensics',
    icon: Network,
  },
  {
    id: 'core-fusion',
    label: 'Core Fusion Graph',
    breadcrumb: 'Output B · Core Fusion Graph',
    group: 'forensics',
    icon: GitBranch,
  },
  {
    id: 'missing-evidence',
    label: 'Missing Evidence',
    breadcrumb: 'Output C · Missing Evidence',
    group: 'forensics',
    icon: AlertTriangle,
  },
  {
    id: 'manifest-lineage',
    label: 'Manifest & Lineage',
    breadcrumb: 'Output D · Manifest & Lineage',
    group: 'forensics',
    icon: FileSearch,
  },
];

const INITIAL_MINDMAP_NODES: MindMapNode[] = [
  {
    id: 'mm-enclave',
    label: 'Enclave Root',
    spriteKey: 'enclave',
    x: 90,
    y: 120,
    category: 'Security Boundary',
    notes: 'High-sensitivity enclave documents, manifests, and boundary policies discovered across Google Drive.',
  },
  {
    id: 'mm-core',
    label: 'Nexus Core Fusion',
    spriteKey: 'core',
    x: 350,
    y: 80,
    category: 'Architecture',
    notes: 'Orchestration boundary connecting Nexus Core, Synapse adapters, and runtime routing policies.',
  },
  {
    id: 'mm-bridge',
    label: 'Sovereign Link',
    spriteKey: 'bridge',
    x: 350,
    y: 230,
    category: 'Transport & Sync',
    notes: 'Transport & synchronization mechanism linking edge nodes, snapshots, and integrity hashes.',
  },
  {
    id: 'mm-db',
    label: 'IRDatabase Telemetry',
    spriteKey: 'database',
    x: 620,
    y: 120,
    category: 'Schema & Provenance',
    notes: 'Relational provenance, device, memory segment, and event ledger with PII redaction.',
  },
  {
    id: 'mm-stagehand',
    label: 'Stagehand Canvas',
    spriteKey: 'agent',
    x: 620,
    y: 270,
    category: 'AI Control',
    notes: 'OffscreenCanvas double-buffered AI agent controller & external AI conversation serializer.',
  },
  {
    id: 'mm-sphinx',
    label: 'Sphinx / EPUB Vault',
    spriteKey: 'artifact',
    x: 880,
    y: 180,
    category: 'Publication',
    notes: 'Publication pipeline outputting EPUB 3.0, Sphinx RST bundles, and Drive archival packages.',
  },
];

const INITIAL_MINDMAP_EDGES: MindMapEdge[] = [
  { id: 'me-1', from: 'mm-enclave', to: 'mm-core', label: 'governs' },
  { id: 'me-2', from: 'mm-enclave', to: 'mm-bridge', label: 'verifies' },
  { id: 'me-3', from: 'mm-core', to: 'mm-db', label: 'persists to' },
  { id: 'me-4', from: 'mm-bridge', to: 'mm-db', label: 'sync ledger' },
  { id: 'me-5', from: 'mm-stagehand', to: 'mm-db', label: 'queries' },
  { id: 'me-6', from: 'mm-db', to: 'mm-sphinx', label: 'publishes' },
];

const INITIAL_BOOK_META: BookMetadata = {
  title: 'Nexus Enclave & IRDatabase Technical Reference',
  subtitle: 'Forensic Lineage, Dependency Architecture, and Sovereign Link Verification',
  author: 'Nexus Documentation Studio',
  version: '1.0.0',
  identifier: 'urn:uuid:nexus-studio-reference-100',
  description:
    'Read-only forensic lineage dossier, IRDatabase telemetry specification, and dependency architecture compiled via Nexus Studio.',
};

const INITIAL_CHAPTERS: PublicationChapter[] = [
  {
    id: 'ch-overview',
    title: 'Forensic Architecture & Enclave Boundaries',
    slug: 'forensic-architecture-enclave-boundaries',
    sourceTag: 'PROPOSED · Baseline Reference',
    markdown: `## Scope and Evidence Classification

This reference tracks historical Nexus, Sovereign Link, and Core Fusion artifacts under strict read-only provenance controls. Every finding is classified as **VERIFIED**, **OBSERVED**, **REPORTED**, **INFERRED**, or **PROPOSED**.

### Enclave Discovery Pipeline

- Full Google Drive crawling indexes hidden dot-files, \`.meta\` manifests, enclave specifications, and SQLite/SQL definitions without altering source artifacts.
- Cross-document reference extraction links source files to downstream scripts, configuration schemas, and missing dependencies.
- Sensitive credentials, tokens, private keys, and PII are automatically redacted prior to catalog inclusion or publication.`,
    attachedMediaIds: [],
  },
  {
    id: 'ch-irdatabase',
    title: 'IRDatabase Relational Telemetry Schema',
    slug: 'irdatabase-relational-telemetry-schema',
    sourceTag: 'PROPOSED · Schema Specification',
    markdown: `## Core Entity Clusters

The reference **IRDatabase** schema (classified as \`PROPOSED\` until audited SQLite/DDL artifacts confirm observed tables) defines five interconnected domains:

1. **Topology**: \`nodes\`, \`devices\`, \`identities\`, and \`routing_policies\`.
2. **Memory Fabric**: \`memory_segments\` storing immutable engram references and content hashes.
3. **Telemetry & Sync**: \`sync_sessions\`, \`events\`, and \`artifacts\` recording transport checkpoints.
4. **Recovery**: \`snapshots\` and \`rollback_points\` tracking verifiable restore state.
5. **Provenance**: \`provenance_records\` anchoring SHA-256 chain-of-custody records and serialized external AI sessions.`,
    attachedMediaIds: [],
  },
];

const VALID_SPRITE_KEYS = new Set<SpriteKey>([
  'enclave',
  'core',
  'bridge',
  'database',
  'script',
  'media',
  'agent',
  'artifact',
  'warning',
]);

const VALID_STAGES = new Set<LineageStage>([
  'ORIGIN',
  'RECORD',
  'DESIGN',
  'IMPLEMENTATION',
  'INTEGRATION',
  'OPERATION',
  'REVISION',
  'VALIDATION',
  'ARCHIVAL',
]);

interface PendingDriveSave {
  filename: string;
  mimeType: string;
  blob: Blob;
  resolve: () => void;
  reject: (err: Error) => void;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('gaiassoul');
  const [artifacts, setArtifacts] = useState<ScannedArtifact[]>([]);
  const [isIntakeOpen, setIsIntakeOpen] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [installHubOpen, setInstallHubOpen] = useState(false);

  // Stagehand OffscreenCanvas Side Panel & Cross-Lab handoff state
  const [stagehandOpen, setStagehandOpen] = useState(false);
  const [externalLabDoc, setExternalLabDoc] = useState<LabWorkspaceDoc | null>(null);
  const [externalNotebook, setExternalNotebook] = useState<CompiledNotebookDoc | null>(null);
  const [externalDecisionInput, setExternalDecisionInput] = useState<string | null>(null);
  const [externalArenaLabSeed, setExternalArenaLabSeed] = useState<{
    name: string;
    medium: string;
    content: string;
  } | null>(null);
  const [externalErdTableId, setExternalErdTableId] = useState<string | null>(null);
  const [externalPipelineFilter, setExternalPipelineFilter] = useState<
    'all' | 'enclave' | 'hidden' | 'critical' | 'missing_deps' | undefined
  >(undefined);
  const [externalEnclaveFile, setExternalEnclaveFile] = useState<{
    name: string;
    content: string;
    driveFileId?: string;
  } | null>(null);

  // Client-side Google Workspace & Multi-Account auth state (tokens strictly in memory)
  const [needsAuth, setNeedsAuth] = useState(true);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [linkedAccounts, setLinkedAccounts] = useState<LinkedGoogleAccount[]>([]);
  const [activeAccountEmail, setActiveAccountEmail] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Shared Studio Module State
  const [xjProjectName, setXjProjectName] = useState('nexus-enclave-kit');
  const [xjProjectFiles, setXjProjectFiles] = useState<GeneratedProjectFile[]>([]);
  const [xjSnippets, setXjSnippets] = useState<string[]>([
    'Verify SHA-256 manifest signatures before synchronizing enclave snapshots.',
    'Export sanitized IRDatabase DDL with automatic PII redaction.',
  ]);

  const [mindMapNodes, setMindMapNodes] = useState<MindMapNode[]>(INITIAL_MINDMAP_NODES);
  const [mindMapEdges, setMindMapEdges] = useState<MindMapEdge[]>(INITIAL_MINDMAP_EDGES);
  const [spriteSheets, setSpriteSheets] = useState<CustomSpriteSheet[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAsset[]>([]);

  const [bookMeta, setBookMeta] = useState<BookMetadata>(INITIAL_BOOK_META);
  const [chapters, setChapters] = useState<PublicationChapter[]>(INITIAL_CHAPTERS);

  const [serializedSessions, setSerializedSessions] = useState<SerializedAiSession[]>([]);
  const [extraLineageEntries, setExtraLineageEntries] = useState<LineageEntry[]>([]);

  // Explicit Google Drive Save Confirmation Modal state
  const [pendingDriveSave, setPendingDriveSave] = useState<PendingDriveSave | null>(null);
  const [isUploadingToDrive, setIsUploadingToDrive] = useState(false);
  const [driveSaveBanner, setDriveSaveBanner] = useState<{
    filename: string;
    folderName: string;
    webViewLink?: string;
  } | null>(null);
  const [driveSaveError, setDriveSaveError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setAuthUser(user);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      () => {
        setAuthUser(null);
        setAccessToken(null);
        setNeedsAuth(true);
      },
      ({ user, accessToken: memToken }) => {
        setAuthUser(user);
        setAccessToken(memToken);
        setNeedsAuth(!memToken);
      }
    );
    const unsubAccounts = subscribeLinkedAccounts((accounts, activeEmail) => {
      setLinkedAccounts(accounts);
      setActiveAccountEmail(activeEmail);
      const active =
        accounts.find((a) => a.email.toLowerCase() === activeEmail?.toLowerCase()) ||
        accounts[0] ||
        null;
      if (active) {
        setAccessToken(active.accessToken);
        setNeedsAuth(false);
      }
    });
    return () => {
      unsubscribe();
      unsubAccounts();
    };
  }, []);

  const handleAddGoogleAccount = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await addGoogleAccount();
      if (result) {
        setAuthUser(result.user);
        setAccessToken(result.accessToken);
        setNeedsAuth(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Unable to link additional Google account.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSwitchGoogleAccount = (email: string) => {
    const switched = switchActiveGoogleAccount(email);
    if (switched) {
      setAccessToken(switched.accessToken);
      setNeedsAuth(false);
    }
  };

  const handleRemoveGoogleAccount = (email: string) => {
    removeLinkedGoogleAccount(email);
  };

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setAuthUser(result.user);
        setAccessToken(result.accessToken);
        setNeedsAuth(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google sign-in was cancelled or blocked by popup settings.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleReconnectDrive = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await reconnectDriveAccess();
      if (result) {
        setAuthUser(result.user);
        setAccessToken(result.accessToken);
        setNeedsAuth(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Unable to reconnect Google Drive access.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await logout();
    setAuthUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
  };

  const mergeScannedArtifacts = (incoming: ScannedArtifact[]) => {
    setArtifacts((prev) => {
      const byKey = new Map<string, ScannedArtifact>();
      for (const item of prev) {
        byKey.set(`${item.path}:${item.sha256}`, item);
      }
      for (const item of incoming) {
        byKey.set(`${item.path}:${item.sha256}`, item);
      }
      return Array.from(byKey.values());
    });

    // Auto-catalog any audited Drive or local media files into the Media Vault
    const incomingMedia: MediaAsset[] = [];
    for (const item of incoming) {
      const mime = (item.mimeType || '').toLowerCase();
      let kind: MediaAsset['kind'] | null = null;
      if (mime.startsWith('image/')) kind = 'image';
      else if (mime.startsWith('audio/')) kind = 'audio';
      else if (mime.startsWith('video/')) kind = 'video';

      if (kind) {
        incomingMedia.push({
          id: `media-${item.sha256.slice(0, 12)}-${item.name}`,
          name: item.name,
          kind,
          mimeType: item.mimeType || 'application/octet-stream',
          byteSize: item.byteSize,
          source: item.sourceOrigin === 'google_drive' ? 'google_drive' : 'local',
          driveFileId: item.driveFileId,
          sha256: item.sha256,
          tags: [
            item.sourceOrigin === 'google_drive' ? 'google-drive' : 'local',
            ...(item.isEnclave ? ['enclave'] : []),
          ],
          addedUtc: item.lastModifiedIso,
        });
      }
    }

    if (incomingMedia.length > 0) {
      setMediaAssets((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueNew = incomingMedia.filter((m) => !existingIds.has(m.id));
        return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev;
      });
    }
  };

  const derived = useMemo(() => deriveForensicState(artifacts), [artifacts]);
  const pipeline = useMemo(() => buildDependencyPipeline(artifacts), [artifacts]);

  const erdModel = useMemo(
    () =>
      mergeObservedTablesIntoErd(
        IRDATABASE_REFERENCE_TABLES,
        IRDATABASE_REFERENCE_RELATIONSHIPS,
        artifacts
      ),
    [artifacts]
  );

  const combinedLineage = useMemo<LineageEntry[]>(() => {
    const sessionEntries: LineageEntry[] = serializedSessions.map((s) => ({
      id: `session-${s.id}`,
      stage: 'RECORD',
      timestamp: s.capturedUtc,
      sourceArtifact: `${s.provider} (${s.captureMethod})`,
      exactPath: `session://${s.provider.toLowerCase()}/${s.id}`,
      gitSha: s.sha256.slice(0, 12),
      component: `${s.provider} Serialized Session`,
      evidenceClass: 'OBSERVED',
      predecessor: s.linkedProject || 'External AI Instance',
      successor: 'IRDatabase provenance_records',
      finding: `${s.title} — ${s.turnCount} turn(s), ${s.redactionCount} redaction(s) applied.`,
    }));
    return [...derived.lineageEntries, ...sessionEntries, ...extraLineageEntries];
  }, [derived.lineageEntries, serializedSessions, extraLineageEntries]);

  const missingCount = derived.missingEvidence.filter(
    (m) => m.status === 'MISSING'
  ).length;

  const auditedDriveCount = artifacts.filter(
    (a) => a.sourceOrigin === 'google_drive'
  ).length;

  const currentNav =
    NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  const workspaceSummary = useMemo(() => {
    const enclavePaths = pipeline.enclaveArtifacts
      .slice(0, 8)
      .map((a) => a.path);
    return [
      `Active view: ${currentNav.label}`,
      `Audited artifacts: ${artifacts.length} (Drive: ${auditedDriveCount}, Enclave: ${pipeline.enclaveArtifacts.length}, Hidden: ${pipeline.hiddenArtifacts.length}, Critical: ${pipeline.criticalArtifacts.length})`,
      `IRDatabase tables: ${erdModel.tables.length} (${erdModel.observedTableCount} observed from files)`,
      `Project pipelines detected: ${pipeline.workstreams.map((w) => w.name).join(', ') || 'None yet'}`,
      `Enclave sample paths: ${enclavePaths.join(', ') || 'None loaded yet'}`,
      `Mind Map nodes: ${mindMapNodes.length}, Publisher chapters: ${chapters.length}, Serialized AI sessions: ${serializedSessions.length}`,
    ].join('\n');
  }, [
    currentNav.label,
    artifacts.length,
    auditedDriveCount,
    pipeline,
    erdModel.tables.length,
    erdModel.observedTableCount,
    mindMapNodes.length,
    chapters.length,
    serializedSessions.length,
  ]);

  const requestDriveSave = (
    filename: string,
    mimeType: string,
    blob: Blob
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      if (!accessToken) {
        reject(new Error('Sign in to Google Drive first to save outputs.'));
        return;
      }
      setDriveSaveError(null);
      setPendingDriveSave({ filename, mimeType, blob, resolve, reject });
    });
  };

  const confirmDriveSave = async () => {
    if (!pendingDriveSave || !accessToken) return;
    setIsUploadingToDrive(true);
    setDriveSaveError(null);
    try {
      const res = await saveOutputToDriveFolder(
        accessToken,
        pendingDriveSave.filename,
        pendingDriveSave.mimeType,
        pendingDriveSave.blob
      );
      setDriveSaveBanner({
        filename: res.name,
        folderName: res.folderName,
        webViewLink: res.webViewLink,
      });
      pendingDriveSave.resolve();
      setPendingDriveSave(null);
    } catch (err) {
      const error = err instanceof Error ? err : new Error('Google Drive upload failed.');
      if (error.message === 'AUTH_EXPIRED') {
        setAccessToken(null);
        setNeedsAuth(true);
      }
      setDriveSaveError(error.message);
      pendingDriveSave.reject(error);
    } finally {
      setIsUploadingToDrive(false);
    }
  };

  const cancelDriveSave = () => {
    if (pendingDriveSave) {
      pendingDriveSave.reject(new Error('Google Drive upload cancelled by user.'));
      setPendingDriveSave(null);
      setDriveSaveError(null);
    }
  };

  const handleFilesSelected = async (files: File[]) => {
    setIsScanning(true);
    setScanError(null);
    try {
      const scanned = await scanFilesReadOnly(files);
      mergeScannedArtifacts(scanned);
      setIsIntakeOpen(false);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Failed to inspect selected artifacts read-only.'
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleExecuteStagehandTool = (action: StagehandToolAction): string => {
    const args = action.args || {};

    switch (action.name) {
      case 'query_irdatabase': {
        const rawTable = String(args.tableName || '').trim().toLowerCase();
        const matched = erdModel.tables.find(
          (t) => t.id.toLowerCase() === rawTable || t.name.toLowerCase() === rawTable
        );
        setActiveTab('erd');
        if (matched) {
          setExternalErdTableId(matched.id);
          return `Focused IRDatabase table "${matched.name}" (${matched.columns.length} columns, ${matched.evidenceClass}).`;
        }
        return `Opened IRDatabase ERD; table "${rawTable}" was not found in current schema.`;
      }

      case 'organize_pipeline': {
        const rawMode = String(args.filterMode || 'all').trim().toLowerCase();
        const validModes = ['all', 'enclave', 'hidden', 'critical', 'missing_deps'] as const;
        const mode = (validModes as readonly string[]).includes(rawMode)
          ? (rawMode as (typeof validModes)[number])
          : 'all';
        setExternalPipelineFilter(mode);
        setActiveTab('pipeline');
        return `Switched to Dependency Pipeline with filter "${mode}".`;
      }

      case 'create_mindmap_node': {
        const label = redactSensitiveText(String(args.label || 'New Node').trim()).text;
        const rawSprite = String(args.spriteKey || 'artifact').trim().toLowerCase() as SpriteKey;
        const spriteKey: SpriteKey = VALID_SPRITE_KEYS.has(rawSprite) ? rawSprite : 'artifact';
        const notes = args.notes
          ? redactSensitiveText(String(args.notes)).text
          : 'Added via Stagehand canvas controller.';
        const parentLabel = args.parentLabel ? String(args.parentLabel).trim().toLowerCase() : '';

        const newId = `mm-ai-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const col = mindMapNodes.length % 4;
        const row = Math.floor(mindMapNodes.length / 4);
        const newNode: MindMapNode = {
          id: newId,
          label: label.slice(0, 48),
          spriteKey,
          x: 110 + col * 240,
          y: 360 + row * 120,
          category: 'Stagehand Synthesized',
          notes,
        };

        setMindMapNodes((prev) => [...prev, newNode]);
        if (parentLabel) {
          const parent = mindMapNodes.find((n) =>
            n.label.toLowerCase().includes(parentLabel)
          );
          if (parent) {
            setMindMapEdges((prev) => [
              ...prev,
              {
                id: `me-ai-${Date.now()}`,
                from: parent.id,
                to: newId,
                label: 'stagehand link',
              },
            ]);
          }
        }
        setActiveTab('mindmap');
        return `Added Mind Map node "${newNode.label}" [${spriteKey}].`;
      }

      case 'draft_publication_chapter': {
        const title = redactSensitiveText(
          String(args.title || 'Stagehand Draft Chapter').trim()
        ).text;
        const markdown = redactSensitiveText(
          String(args.markdownBody || '').trim()
        ).text;
        const slug =
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'chapter';
        const newCh: PublicationChapter = {
          id: `ch-ai-${Date.now()}`,
          title,
          slug,
          sourceTag: 'Stagehand Draft',
          markdown,
          attachedMediaIds: [],
        };
        setChapters((prev) => [...prev, newCh]);
        setActiveTab('publisher');
        return `Appended Sphinx/EPUB chapter "${title}" (${markdown.length} chars).`;
      }

      case 'record_provenance_event': {
        const component = redactSensitiveText(
          String(args.component || 'Stagehand Agent').trim()
        ).text;
        const rawStage = String(args.stage || 'OPERATION').trim().toUpperCase() as LineageStage;
        const stage: LineageStage = VALID_STAGES.has(rawStage) ? rawStage : 'OPERATION';
        const finding = redactSensitiveText(
          String(args.finding || 'Recorded Stagehand provenance observation.').trim()
        ).text;

        const entry: LineageEntry = {
          id: `lin-ai-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          stage,
          timestamp: new Date().toISOString(),
          sourceArtifact: 'Stagehand Canvas Controller',
          exactPath: 'stagehand://offscreen-canvas/event',
          gitSha: 'N/A',
          component,
          evidenceClass: 'OBSERVED',
          predecessor: 'Interactive Canvas Directive',
          successor: 'IRDatabase provenance_records',
          finding,
        };
        setExtraLineageEntries((prev) => [...prev, entry]);
        return `Logged provenance lineage entry [${stage}] for ${component}.`;
      }

      default:
        return `Unknown Stagehand tool "${action.name}" ignored.`;
    }
  };

  // Cross-module pipeline handoffs
  const handleSendProjectToXjterm = (projectName: string, snippets: string[]) => {
    const cleanSlug =
      projectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'nexus-project';
    setXjProjectName(cleanSlug);
    setXjSnippets((prev) => {
      const merged = [...snippets, ...prev];
      return Array.from(new Set(merged)).slice(0, 12);
    });
    setActiveTab('xjterm');
  };

  const handleSendProjectToMindMap = (
    projectName: string,
    projectArtifacts: ScannedArtifact[]
  ) => {
    const rootId = `mm-proj-${Date.now()}`;
    const baseY = 390 + (mindMapNodes.length % 3) * 70;
    const newNodes: MindMapNode[] = [
      {
        id: rootId,
        label: projectName.slice(0, 40),
        spriteKey: 'core',
        x: 100,
        y: baseY,
        category: 'Project Workstream',
        notes: `Project workstream imported from Dependency Pipeline (${projectArtifacts.length} docs).`,
      },
    ];
    const newEdges: MindMapEdge[] = [];

    projectArtifacts.slice(0, 6).forEach((art, idx) => {
      const childId = `${rootId}-doc-${idx}`;
      newNodes.push({
        id: childId,
        label: art.name.slice(0, 34),
        spriteKey: art.isEnclave ? 'enclave' : art.isHidden ? 'warning' : 'artifact',
        x: 340 + (idx % 3) * 230,
        y: baseY - 40 + Math.floor(idx / 3) * 110,
        category: art.isEnclave ? 'Enclave Artifact' : 'Source Document',
        notes: art.path,
        linkedArtifactPath: art.path,
      });
      newEdges.push({
        id: `me-${rootId}-${idx}`,
        from: rootId,
        to: childId,
        label: art.isEnclave ? 'enclave dep' : 'source doc',
      });
    });

    setMindMapNodes((prev) => [...prev, ...newNodes]);
    setMindMapEdges((prev) => [...prev, ...newEdges]);
    setActiveTab('mindmap');
  };

  const handleSendProjectToPublisher = (
    projectName: string,
    projectArtifacts: ScannedArtifact[]
  ) => {
    const lines: string[] = [
      `## Workstream Summary: ${projectName}`,
      '',
      `This chapter catalogs **${projectArtifacts.length}** functional document(s) grouped by source and reference dependencies.`,
      '',
      '### Ordered Document Inventory',
      '',
    ];
    projectArtifacts.slice(0, 25).forEach((art, idx) => {
      const flags = [
        art.isEnclave ? 'ENCLAVE' : null,
        art.isHidden ? 'HIDDEN' : null,
        art.isCritical ? 'CRITICAL' : null,
      ]
        .filter(Boolean)
        .join(', ');
      lines.push(
        `${idx + 1}. \`${art.path}\`${flags ? ` [${flags}]` : ''} — SHA-256 \`${art.sha256.slice(0, 12)}…\``
      );
    });

    const slug =
      projectName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'workstream';

    setChapters((prev) => [
      ...prev,
      {
        id: `ch-pipe-${Date.now()}`,
        title: `${projectName} Pipeline Specification`,
        slug,
        sourceTag: `Pipeline · ${projectArtifacts.length} docs`,
        markdown: lines.join('\n'),
        attachedMediaIds: [],
      },
    ]);
    setActiveTab('publisher');
  };

  const handleExportMarkdown = () => {
    const markdown = buildForensicMarkdownReport(
      artifacts,
      { ...derived, lineageEntries: combinedLineage },
      erdModel.tables,
      erdModel.relationships
    );
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexus-forensic-lineage-report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const archiveMatched = artifacts.some(
      (a) =>
        a.sha256.toLowerCase() ===
        ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256.toLowerCase()
    );
    const ledgerHeadMatched = artifacts.some(
      (a) =>
        a.sha256.toLowerCase() ===
        ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256.toLowerCase()
    );

    const payload = {
      generatedUtc: new Date().toISOString(),
      mode: 'READ_ONLY_REDACTED',
      coreFusionCertificationStatus:
        archiveMatched && ledgerHeadMatched ? 'VERIFIED' : 'UNCERTIFIED',
      zenithBridgeAnchor: {
        ...ZENITH_BRIDGE_ANCHOR,
        archiveSha256MatchedInAudit: archiveMatched,
        ledgerHeadSha256MatchedInAudit: ledgerHeadMatched,
      },
      zenithQuestions: INITIAL_ZENITH_QUESTIONS,
      irDatabaseSchema: {
        tables: erdModel.tables.map((t) => ({
          name: t.name,
          cluster: t.cluster,
          evidenceClass: t.evidenceClass,
          sourceArtifact: t.sourceArtifact ?? null,
          columns: t.columns.map((c) => ({
            name: c.name,
            dataType: c.redacted ? `[REDACTED:${c.redacted}]` : c.dataType,
            isPrimaryKey: Boolean(c.isPrimaryKey),
            isForeignKey: Boolean(c.isForeignKey),
            references: c.references ?? null,
            redacted: c.redacted ?? null,
          })),
        })),
        relationships: erdModel.relationships,
      },
      sovereignLinkMatrix: derived.sovereignLinkMatrix,
      missingEvidence: derived.missingEvidence,
      serializedAiSessions: serializedSessions.map((s) => ({
        id: s.id,
        provider: s.provider,
        title: s.title,
        capturedUtc: s.capturedUtc,
        sha256: s.sha256,
        turnCount: s.turnCount,
        redactionCount: s.redactionCount,
      })),
      canonicalManifest: artifacts.map((a) => ({
        path: a.path,
        sourceOrigin: a.sourceOrigin ?? 'local',
        driveFileId: a.driveFileId ?? null,
        sha256: a.sha256,
        driveSha256Match: a.driveSha256Match ?? null,
        byteSize: a.byteSize,
        createdIso: a.createdIso ?? null,
        lastModifiedIso: a.lastModifiedIso,
        evidenceClass: a.evidenceClass,
        sensitivity: a.sensitivity,
        isEnclave: Boolean(a.isEnclave),
        isHidden: Boolean(a.isHidden),
        isCritical: Boolean(a.isCritical),
        redactionCount: a.redactionCount,
        keywordHitCount: a.keywordHits.length,
      })),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexus-canonical-manifest.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    const countLabel =
      item.id === 'drive-audit'
        ? auditedDriveCount > 0
          ? String(auditedDriveCount)
          : null
        : item.id === 'pipeline'
          ? pipeline.workstreams.length > 0
            ? String(pipeline.workstreams.length)
            : null
          : item.id === 'erd'
            ? String(erdModel.tables.length)
            : item.id === 'xjterm'
              ? xjProjectFiles.length > 0
                ? String(xjProjectFiles.length)
                : null
              : item.id === 'mindmap'
                ? String(mindMapNodes.length)
                : item.id === 'publisher'
                  ? String(chapters.length)
                  : item.id === 'missing-evidence'
                    ? String(missingCount)
                    : item.id === 'manifest-lineage'
                      ? String(artifacts.length + serializedSessions.length)
                      : null;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setActiveTab(item.id);
          setMobileNavOpen(false);
        }}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
          isActive
            ? 'bg-slate-900 text-white'
            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <span className="flex items-center gap-2.5 truncate">
          <Icon
            className={`w-4 h-4 shrink-0 ${
              isActive ? 'text-white' : 'text-slate-500'
            }`}
          />
          <span className="truncate">{item.label}</span>
        </span>
        {countLabel !== null && (
          <span
            className={`font-mono text-[11px] tabular-nums shrink-0 ${
              isActive ? 'text-slate-300' : 'text-slate-400'
            }`}
          >
            {countLabel}
          </span>
        )}
      </button>
    );
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between">
        <span className="font-display text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Nexus Studio
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="md:hidden p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-3 space-y-4 overflow-y-auto" aria-label="Workspace views">
        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Studio & Discovery
          </div>
          {NAV_ITEMS.filter((i) => i.group === 'studio').map(renderNavButton)}
        </div>

        <div className="space-y-0.5">
          <div className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Forensic Outputs
          </div>
          {NAV_ITEMS.filter((i) => i.group === 'forensics').map(renderNavButton)}
        </div>
      </nav>

      {/* Left-Sidebar Gemini Section (expands inline or floats draggable/resizable) */}
      <GeminiDockWidget
        workspaceSummary={workspaceSummary}
        onOpenLabWithCode={(code, mode, title) => {
          setExternalLabDoc({ title, mode, content: code });
          setActiveTab('doc-lab');
          setMobileNavOpen(false);
        }}
        onOpenGeminiLab={() => {
          setActiveTab('gemini-lab');
          setMobileNavOpen(false);
        }}
      />

      {/* Quiet Read-Only Audit Summary + Local Intake Trigger */}
      <div className="p-4 border-t border-slate-200 space-y-2.5 text-xs">
        <div className="font-medium text-slate-900">Read-Only Audit State</div>
        <div className="space-y-1 text-slate-600">
          <div className="flex items-center justify-between">
            <span>Hashed files</span>
            <span className="font-mono tabular-nums text-slate-900">
              {artifacts.length}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Enclave / Hidden</span>
            <span className="font-mono tabular-nums text-amber-700">
              {pipeline.enclaveArtifacts.length} / {pipeline.hiddenArtifacts.length}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Patterns redacted</span>
            <span className="font-mono tabular-nums text-rose-700">
              {derived.totalRedactions}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>AI sessions logged</span>
            <span className="font-mono tabular-nums text-slate-900">
              {serializedSessions.length}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsIntakeOpen(true)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Load Local Evidence</span>
        </button>

        {artifacts.length > 0 && (
          <button
            type="button"
            onClick={() => setArtifacts([])}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Loaded Files</span>
          </button>
        )}

        {/* Persistent Google Account Status (persisted until explicit Sign Out) */}
        <div className="pt-2.5 border-t border-slate-200">
          {authUser ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">
                    {authUser.displayName || 'Google Operator'}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {authUser.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignOut()}
                  title="Sign Out"
                  className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-md shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
              {!accessToken && (
                <button
                  type="button"
                  disabled={isLoggingIn}
                  onClick={() => void handleReconnectDrive()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoggingIn ? 'animate-spin' : ''}`} />
                  <span>{isLoggingIn ? 'Reconnecting…' : 'Reconnect Drive Access'}</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={isLoggingIn}
              onClick={() => void handleGoogleSignIn()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer disabled:opacity-60"
            >
              <span>{isLoggingIn ? 'Signing in…' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden md:block w-[248px] shrink-0 h-screen sticky top-0">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div className="w-[260px] h-full">{renderSidebarContent()}</div>
          <button
            type="button"
            aria-label="Dismiss navigation overlay"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-slate-900/40 cursor-pointer"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Top Header Bar: Breadcrumb left, single Stagehand Canvas toggle right */}
        <header className="h-14 sticky top-0 z-30 bg-white border-b border-slate-200 px-5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="md:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="whitespace-nowrap">Nexus Studio</span>
              <span aria-hidden="true">/</span>
              <span className="font-medium text-slate-900 truncate">
                {currentNav.breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setInstallHubOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>Install &amp; Share</span>
            </button>

            <button
              type="button"
              onClick={() => setStagehandOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                stagehandOpen
                  ? 'bg-teal-700 text-white hover:bg-teal-800'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>{stagehandOpen ? 'Hide Stagehand Canvas' : 'Stagehand Canvas'}</span>
            </button>
          </div>
        </header>

        {scanError && (
          <div className="bg-rose-50 border-b border-rose-200 px-6 py-2.5 text-xs text-rose-800 flex items-center justify-between">
            <span>{scanError}</span>
            <button
              type="button"
              onClick={() => setScanError(null)}
              className="underline underline-offset-2 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {driveSaveBanner && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-6 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Saved <strong className="font-mono">{driveSaveBanner.filename}</strong> to Google
                Drive folder <strong>{driveSaveBanner.folderName}</strong>.
              </span>
              {driveSaveBanner.webViewLink && (
                <a
                  href={driveSaveBanner.webViewLink}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2 font-medium text-emerald-800"
                >
                  Open in Drive
                </a>
              )}
            </span>
            <button
              type="button"
              onClick={() => setDriveSaveBanner(null)}
              className="underline underline-offset-2 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="flex-1 flex min-h-0 min-w-0">
          <main className="flex-1 flex flex-col min-h-0 min-w-0">
            {activeTab === 'gaiassoul' && (
              <GaiaErrorBoundary>
                <GaiaSSoulStudioView
                  authUser={authUser}
                  accessToken={accessToken}
                  artifacts={artifacts}
                  onSignIn={handleGoogleSignIn}
                  onReconnectDrive={handleReconnectDrive}
                  onSendToArena={(seed) => {
                    setExternalArenaLabSeed(seed);
                    setActiveTab('three-arena');
                  }}
                  onSendToXjterm={(name, files) => {
                    setXjProjectName(name);
                    setXjProjectFiles(files);
                    setActiveTab('xjterm');
                  }}
                  onOpenInLab={(doc) => {
                    setExternalLabDoc(doc);
                    setActiveTab('doc-lab');
                  }}
                />
              </GaiaErrorBoundary>
            )}

            {activeTab === 'workspace-hub' && (
              <div className="p-6 max-w-[1440px] w-full mx-auto">
                <WorkspaceHubView
                  accessToken={accessToken}
                  linkedAccounts={linkedAccounts}
                  activeAccountEmail={activeAccountEmail}
                  onAddGoogleAccount={handleAddGoogleAccount}
                  onSwitchAccount={handleSwitchGoogleAccount}
                  onRemoveAccount={handleRemoveGoogleAccount}
                  onReconnectAccount={handleReconnectDrive}
                  onSendFileToEnclave={(file) => {
                    setExternalEnclaveFile(file);
                    setActiveTab('cloud-enclave');
                  }}
                  onOpenLabWithCode={(file) => {
                    const lower = file.name.toLowerCase();
                    const mode: 'html' | 'javascript' | 'markdown' = lower.endsWith('.html')
                      ? 'html'
                      : lower.endsWith('.js') || lower.endsWith('.ts')
                        ? 'javascript'
                        : 'markdown';
                    setExternalLabDoc({ title: file.name, mode, content: file.content });
                    setActiveTab('doc-lab');
                  }}
                />
              </div>
            )}

            {activeTab === 'cloud-discovery' && (
              <div className="p-6 max-w-[1440px] w-full mx-auto">
                <CloudDiscoveryHubView
                  linkedAccounts={linkedAccounts}
                  activeAccountEmail={activeAccountEmail}
                  onSwitchAccount={handleSwitchGoogleAccount}
                  onAddGoogleAccount={handleAddGoogleAccount}
                  onSendFileToEnclave={(file) => {
                    setExternalEnclaveFile(file);
                    setActiveTab('cloud-enclave');
                  }}
                  onOpenLabWithCode={(file) => {
                    const lower = file.name.toLowerCase();
                    const mode: 'html' | 'javascript' | 'markdown' = lower.endsWith('.html')
                      ? 'html'
                      : lower.endsWith('.js') || lower.endsWith('.ts')
                        ? 'javascript'
                        : 'markdown';
                    setExternalLabDoc({ title: file.name, mode, content: file.content });
                    setActiveTab('doc-lab');
                  }}
                  onOpenAdbBridge={() => setInstallHubOpen(true)}
                />
              </div>
            )}

            {activeTab === 'cloud-enclave' && (
              <div className="p-6 max-w-[1440px] w-full mx-auto">
                <CloudEnclaveGatewayView
                  operatorName={authUser?.displayName || authUser?.email || 'operator'}
                  incomingFile={externalEnclaveFile}
                  onConsumeIncomingFile={() => setExternalEnclaveFile(null)}
                  onRequestDriveSave={(filename, content) => {
                    void requestDriveSave(
                      filename,
                      'text/plain;charset=utf-8',
                      new Blob([content], { type: 'text/plain;charset=utf-8' })
                    ).catch(() => {
                      // User cancelled save or not signed in
                    });
                  }}
                />
              </div>
            )}

            {activeTab === 'drive-audit' && (
              <DriveAuditView
                user={authUser}
                accessToken={accessToken}
                needsAuth={needsAuth}
                isLoggingIn={isLoggingIn}
                authError={authError}
                auditedDriveCount={auditedDriveCount}
                observedTableCount={erdModel.observedTableCount}
                onSignIn={handleGoogleSignIn}
                onReconnectDrive={handleReconnectDrive}
                onSignOut={handleGoogleSignOut}
                onAuthExpired={() => {
                  setAccessToken(null);
                  setNeedsAuth(true);
                }}
                onArtifactsAudited={mergeScannedArtifacts}
                onNavigateTab={setActiveTab}
              />
            )}

            {activeTab === 'pipeline' && (
              <DependencyPipelineView
                artifacts={artifacts}
                pipeline={pipeline}
                externalFilter={externalPipelineFilter}
                onOpenIntake={() => setIsIntakeOpen(true)}
                onGoToDrive={() => setActiveTab('drive-audit')}
                onSendProjectToXjterm={handleSendProjectToXjterm}
                onSendProjectToMindMap={handleSendProjectToMindMap}
                onSendProjectToPublisher={handleSendProjectToPublisher}
              />
            )}

            {activeTab === 'erd' && (
              <ErdWorkspace
                tables={erdModel.tables}
                relationships={erdModel.relationships}
                observedTableCount={erdModel.observedTableCount}
                externalSelectedTableId={externalErdTableId}
                onOpenIntake={() => setIsIntakeOpen(true)}
              />
            )}

            {activeTab === 'xjterm' && (
              <XjtermStudioView
                artifacts={artifacts}
                projectName={xjProjectName}
                projectFiles={xjProjectFiles}
                snippets={xjSnippets}
                driveAccessToken={accessToken}
                onUpdateProject={(name, files) => {
                  setXjProjectName(name);
                  setXjProjectFiles(files);
                }}
                onUpdateSnippets={setXjSnippets}
                onSaveZipToDrive={(filename, blob) =>
                  requestDriveSave(filename, 'application/zip', blob)
                }
              />
            )}

            {activeTab === 'mindmap' && (
              <MindMapMediaView
                nodes={mindMapNodes}
                edges={mindMapEdges}
                mediaAssets={mediaAssets}
                spriteSheets={spriteSheets}
                driveAccessToken={accessToken}
                onUpdateNodes={setMindMapNodes}
                onUpdateEdges={setMindMapEdges}
                onAddMediaAssets={(incoming) =>
                  setMediaAssets((prev) => [...prev, ...incoming])
                }
                onAddSpriteSheet={(sheet) =>
                  setSpriteSheets((prev) => [...prev, sheet])
                }
                onSaveMindMapToDrive={(filename, mimeType, blob) =>
                  requestDriveSave(filename, mimeType, blob)
                }
              />
            )}

            {activeTab === 'publisher' && (
              <PublisherView
                bookMeta={bookMeta}
                chapters={chapters}
                artifacts={artifacts}
                erdTables={erdModel.tables}
                serializedSessions={serializedSessions}
                driveAccessToken={accessToken}
                onUpdateBookMeta={setBookMeta}
                onUpdateChapters={setChapters}
                onSaveExportToDrive={(filename, mimeType, blob) =>
                  requestDriveSave(filename, mimeType, blob)
                }
              />
            )}

            {activeTab === 'notebook-compiler' && (
              <NotebookCompilerView
                artifacts={artifacts}
                erdTables={erdModel.tables}
                projectFiles={xjProjectFiles}
                workspaceSummary={workspaceSummary}
                driveAccessToken={accessToken}
                externalNotebook={externalNotebook}
                onSaveToDrive={(filename, mimeType, blob) =>
                  requestDriveSave(filename, mimeType, blob)
                }
              />
            )}

            {activeTab === 'doc-lab' && (
              <DocumentCodeLabView
                artifacts={artifacts}
                projectFiles={xjProjectFiles}
                chapters={chapters}
                externalDoc={externalLabDoc}
                driveAccessToken={accessToken}
                onSaveToDrive={(filename, mimeType, blob) =>
                  requestDriveSave(filename, mimeType, blob)
                }
                onSendToFfeeArena={(seed) => {
                  setExternalArenaLabSeed(seed);
                  setActiveTab('three-arena');
                }}
                onPromoteToChapter={(title, markdown) => {
                  const slug =
                    title
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-+|-+$/g, '') || 'lab-chapter';
                  setChapters((prev) => [
                    ...prev,
                    {
                      id: `ch-lab-${Date.now()}`,
                      title,
                      slug,
                      sourceTag: 'Document & Code Lab',
                      markdown,
                      attachedMediaIds: [],
                    },
                  ]);
                  setActiveTab('publisher');
                }}
              />
            )}

            {activeTab === 'gemini-lab' && (
              <GeminiWorkbenchView
                artifacts={artifacts}
                externalDecisionInput={externalDecisionInput}
                onAddSerializedSession={(session) =>
                  setSerializedSessions((prev) => [session, ...prev])
                }
              />
            )}

            {activeTab === 'three-arena' && (
              <NexusThreeArena
                artifacts={artifacts}
                projectFiles={xjProjectFiles}
                externalLabSeed={externalArenaLabSeed}
                onCompileToNotebook={(doc) => {
                  setExternalNotebook(doc);
                  setActiveTab('notebook-compiler');
                }}
                onOpenInCodeLab={(title, htmlCode) => {
                  setExternalLabDoc({ title, mode: 'html', content: htmlCode });
                  setActiveTab('doc-lab');
                }}
                onVerifyInAiLab={(dossier) => {
                  setExternalDecisionInput(dossier);
                  setActiveTab('gemini-lab');
                }}
              />
            )}

            {activeTab === 'sovereign-link' && (
              <SovereignLinkView
                matrix={derived.sovereignLinkMatrix}
                discoveredEndpoints={derived.discoveredEndpoints}
                scannedCount={artifacts.length}
                onOpenIntake={() => setIsIntakeOpen(true)}
              />
            )}

            {activeTab === 'core-fusion' && (
              <CoreFusionView
                nodes={derived.coreFusionNodes}
                edges={derived.coreFusionEdges}
              />
            )}

            {activeTab === 'missing-evidence' && (
              <MissingEvidenceView
                items={derived.missingEvidence}
                onOpenIntake={() => setIsIntakeOpen(true)}
              />
            )}

            {activeTab === 'manifest-lineage' && (
              <ManifestLineageView
                artifacts={artifacts}
                lineage={combinedLineage}
                onOpenIntake={() => setIsIntakeOpen(true)}
                onExportMarkdown={handleExportMarkdown}
                onExportJson={handleExportJson}
              />
            )}
          </main>

          {/* Collapsible Stagehand OffscreenCanvas Control & External AI Session Serializer */}
          <StagehandSidePanel
            isOpen={stagehandOpen}
            workspaceSummary={workspaceSummary}
            serializedSessions={serializedSessions}
            onClose={() => setStagehandOpen(false)}
            onExecuteStagehandTool={handleExecuteStagehandTool}
            onAddSerializedSession={(session) =>
              setSerializedSessions((prev) => [session, ...prev])
            }
          />
        </div>
      </div>

      <EvidenceIntakeModal
        isOpen={isIntakeOpen}
        isScanning={isScanning}
        onClose={() => setIsIntakeOpen(false)}
        onFilesSelected={handleFilesSelected}
      />

      {/* Explicit Confirmation Modal for Google Drive Output Writes */}
      {pendingDriveSave && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="drive-save-confirm-title"
        >
          <div className="bg-white border border-slate-200 rounded-md max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <UploadCloud className="w-5 h-5 text-slate-900 shrink-0" />
                <h2
                  id="drive-save-confirm-title"
                  className="font-display text-sm font-semibold text-slate-900"
                >
                  Confirm Save to Google Drive
                </h2>
              </div>
              <button
                type="button"
                onClick={cancelDriveSave}
                disabled={isUploadingToDrive}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Cancel upload"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              This will create a new file inside the dedicated{' '}
              <strong className="text-slate-900">Nexus Studio Outputs</strong> folder in your
              Google Drive. Existing historical Drive files remain strictly untouched.
            </p>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Filename</span>
                <span className="font-mono text-slate-900 truncate">
                  {pendingDriveSave.filename}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Format</span>
                <span className="font-mono text-slate-700">
                  {pendingDriveSave.mimeType}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Size</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {(pendingDriveSave.blob.size / 1024).toFixed(1)} KB
                </span>
              </div>
            </div>

            {driveSaveError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
                {driveSaveError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={cancelDriveSave}
                disabled={isUploadingToDrive}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDriveSave}
                disabled={isUploadingToDrive}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-50 cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" />
                <span>{isUploadingToDrive ? 'Uploading...' : 'Confirm & Save to Drive'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <InstallShareHubModal
        open={installHubOpen}
        onClose={() => setInstallHubOpen(false)}
        authUser={authUser}
        onSignInGoogle={handleGoogleSignIn}
        workspaceSnapshot={{
          activeTab,
          auditedArtifacts: artifacts.length,
          auditedDriveCount,
          enclaveCount: pipeline.enclaveArtifacts.length,
          irdatabaseTables: erdModel.tables.length,
          observedTables: erdModel.observedTableCount,
          mindMapNodes: mindMapNodes.length,
          chapters: chapters.length,
          operatorEmail: authUser?.email ?? null,
          exportedUtc: new Date().toISOString(),
        }}
      />

      <OfflineIndicator />
    </div>
  );
}
