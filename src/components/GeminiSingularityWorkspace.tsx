import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  BookOpen,
  Code2,
  Compass,
  Cpu,
  Download,
  ExternalLink,
  Film,
  FlaskConical,
  FolderSync,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeft,
  PanelRight,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { ActiveTab } from '../types/forensics';
import {
  GaiaMemoryRecord,
  listGaiaMemories,
  saveGaiaMemory,
} from '../utils/gaiaFirestore';
import {
  getFirebaseIdToken,
  LinkedGoogleAccount,
} from '../utils/googleAuth';
import {
  aggregateMultiAccountDrives,
  buildSingularityContextPacket,
  UnifiedAccountDriveItem,
} from '../utils/multiAccountAggregator';
import { CompiledNotebookDoc } from '../utils/notebookCompiler';
import {
  AppAccentTheme,
  AppDensity,
  BUILT_IN_SPARKS,
  CanvasLanguage,
  deleteGeminiSpark,
  deleteGeminiThread,
  GaiaLiveAppConfigRecord,
  GaiaSeriesAccountRecord,
  GeminiSparkRecord,
  GeminiStoredMessage,
  GeminiThreadRecord,
  GeminiWorkspaceMode,
  listGaiaSeriesAccounts,
  listGeminiSparks,
  listGeminiThreads,
  parseImportedGeminiHistory,
  saveGaiaSeriesAccount,
  saveGeminiSpark,
  saveGeminiThread,
} from '../utils/singularityFirestore';

interface KeySlotPublicStatus {
  slotId: string;
  envSource: string;
  fingerprint: string;
  status: 'active' | 'ready' | 'cooldown';
  cooldownSecondsRemaining: number;
  requests: number;
  rateLimitHits: number;
  lastUsedAt: string | null;
  lastError: string | null;
}

interface KeyPoolStatusSnapshot {
  configuredSlots: number;
  healthySlots: number;
  activeSlotId: string | null;
  strategy: 'failover_sticky' | 'round_robin' | 'least_used';
  totalRotations: number;
  slots: KeySlotPublicStatus[];
  recentRotations: Array<{
    timestamp: string;
    fromSlotId: string | null;
    toSlotId: string;
    reason: string;
  }>;
  storageNotice: string;
}

export interface LiveAppMutationPatch {
  appTitle?: string;
  appSubtitle?: string;
  accentTheme?: AppAccentTheme;
  density?: AppDensity;
  navigateToTab?: ActiveTab;
  thoughtProfile?: string;
  thoughtProfileAppend?: string;
  customWidgetTitle?: string;
  customWidgetHtml?: string;
  mutationNote: string;
  modifiedBy: 'user' | 'gemini_model';
}

interface GeminiSingularityWorkspaceProps {
  authUser: User | null;
  linkedAccounts: LinkedGoogleAccount[];
  activeAccountEmail: string | null;
  workspaceSummary: string;
  liveAppConfig: GaiaLiveAppConfigRecord;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  onSignIn: () => void;
  onAddGoogleAccount: () => void;
  onSwitchAccount: (email: string) => void;
  onApplyAppMutation: (patch: LiveAppMutationPatch) => Promise<void>;
  onResetAppConfig: () => Promise<void>;
  onOpenLabWithCode: (
    code: string,
    mode: 'html' | 'javascript' | 'markdown',
    title: string
  ) => void;
  onOpenNotebookCompiler: (doc: CompiledNotebookDoc) => void;
  onOpenGeminiLab: () => void;
}

const MODE_META: Array<{
  id: GeminiWorkspaceMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', label: 'Gemini Chat', icon: MessageSquare },
  { id: 'canvas', label: 'Canvas', icon: Code2 },
  { id: 'image_studio', label: 'Visual Art', icon: ImageIcon },
  { id: 'video_studio', label: 'Motion Video', icon: Film },
  { id: 'deep_research', label: 'Deep Research', icon: Compass },
  { id: 'notebook', label: 'Colab / Notebook', icon: BookOpen },
  { id: 'aistudio', label: 'AI Studio', icon: FlaskConical },
];

function buildCanvasPreviewHtml(language: CanvasLanguage, code: string, title: string): string {
  if (language === 'html') {
    return code;
  }
  if (language === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8fafc;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:92vh;border-radius:10px;box-shadow:0 4px 20px rgba(15,23,42,.08)}</style></head><body>${code}</body></html>`;
  }
  if (language === 'markdown') {
    const escaped = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return `<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui,-apple-system,sans-serif;line-height:1.65;color:#0f172a;max-width:760px;margin:0 auto;padding:24px;background:#fff}pre{white-space:pre-wrap;font-family:inherit;margin:0}</style></head><body><h2 style="margin-top:0;font-size:18px;border-bottom:1px solid #e2e8f0;padding-bottom:8px">${title.replace(/</g, '&lt;')}</h2><pre>${escaped}</pre></body></html>`;
  }
  const escapedCode = code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#0f172a;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;padding:18px;font-size:12px;line-height:1.6}pre{margin:0;white-space:pre-wrap}</style></head><body><pre>${escapedCode}</pre></body></html>`;
}

export const GeminiSingularityWorkspace: React.FC<GeminiSingularityWorkspaceProps> = ({
  authUser,
  linkedAccounts,
  activeAccountEmail,
  workspaceSummary,
  liveAppConfig,
  isFullscreen,
  onToggleFullscreen,
  onClose,
  onSignIn,
  onAddGoogleAccount,
  onSwitchAccount,
  onApplyAppMutation,
  onResetAppConfig,
  onOpenLabWithCode,
  onOpenNotebookCompiler,
  onOpenGeminiLab,
}) => {
  // Layout toggles
  const [leftRailOpen, setLeftRailOpen] = useState(true);
  const [rightPaneOpen, setRightPaneOpen] = useState(false);
  const [railSection, setRailSection] = useState<
    'history' | 'sparks' | 'connections' | 'profile_keys'
  >('history');

  // Core workspace mode & model
  const [mode, setMode] = useState<GeminiWorkspaceMode>('chat');
  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>(
    'gemini-4-hydrogen'
  );
  const [useGoogleSearch, setUseGoogleSearch] = useState(false);
  const [enableAppTools, setEnableAppTools] = useState(true);

  // Persistent Firestore collections
  const [threads, setThreads] = useState<GeminiThreadRecord[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => `thread-${Date.now().toString(36)}`
  );
  const [threadTitle, setThreadTitle] = useState('New Gemini Singularity Session');
  const [messages, setMessages] = useState<GeminiStoredMessage[]>([
    {
      id: 'welcome-singularity',
      role: 'model',
      createdAt: new Date().toISOString(),
      text:
        'Welcome to your unified Gemini Singularity workspace for Gaia: The Nexus Generation. Your conversations, Sparks, Canvas creations, multi-account Drive digests, and Thought Profile stay persisted in your signed-in session — and you can ask me to build live Canvas apps, compile Colab notebooks, run web-grounded Deep Research, or adapt this app live.',
    },
  ]);

  const [customSparks, setCustomSparks] = useState<GeminiSparkRecord[]>([]);
  const [activeSparkId, setActiveSparkId] = useState<string>('spark-gaia-singularity');
  const [creatingSpark, setCreatingSpark] = useState(false);
  const [newSparkName, setNewSparkName] = useState('');
  const [newSparkDesc, setNewSparkDesc] = useState('');
  const [newSparkPrompt, setNewSparkPrompt] = useState('');

  // Multi-account Drive + Memory Singularity state
  const [seriesAccounts, setSeriesAccounts] = useState<GaiaSeriesAccountRecord[]>([]);
  const [memories, setMemories] = useState<GaiaMemoryRecord[]>([]);
  const [liveDriveItems, setLiveDriveItems] = useState<UnifiedAccountDriveItem[]>([]);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [enabledConnections, setEnabledConnections] = useState({
    multiDrive: true,
    gemgemMemory: true,
    threadEngrams: true,
    workspaceState: true,
  });

  // Canvas & Notebook right-pane state
  const [canvasTitle, setCanvasTitle] = useState('Gaia Interactive Canvas');
  const [canvasLanguage, setCanvasLanguage] = useState<CanvasLanguage>('html');
  const [canvasCode, setCanvasCode] = useState<string>(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; padding: 28px; }
    .card { max-width: 560px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { margin: 0; color: #475569; font-size: 14px; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Gaia: The Nexus Generation · Live Canvas</h1>
    <p>Ask Gemini in Chat or Canvas mode to generate interactive web tools, architectural SVG diagrams, or animated HTML5 storyboards directly here.</p>
  </div>
</body>
</html>`
  );
  const [canvasTab, setCanvasTab] = useState<'preview' | 'code'>('preview');

  // Notebook / Colab inline editor state
  const [notebookTitle, setNotebookTitle] = useState('gaia_singularity_analysis');
  const [notebookCells, setNotebookCells] = useState<
    Array<{ cell_type: 'markdown' | 'code'; source: string }>
  >([
    {
      cell_type: 'markdown',
      source: '# Gaia: The Nexus Generation — Unified Colab Notebook\nGenerated directly inside the Gemini Singularity workspace.',
    },
    {
      cell_type: 'code',
      source:
        "import json\nctx = globals().get('nexus_context', {})\nprint('Workspace keys:', list(ctx.keys()))\nprint('Ready for Google Colab or in-app Pyodide execution.')",
    },
  ]);

  // Embedded AI Studio Workbench state
  const [studioSystemPrompt, setStudioSystemPrompt] = useState(
    'You are an expert systems architect for Gaia: The Nexus Generation. Provide precise, structured, actionable technical output.'
  );
  const [studioPrompt, setStudioPrompt] = useState('');
  const [studioTemp, setStudioTemp] = useState(0.7);
  const [studioSearch, setStudioSearch] = useState(false);
  const [studioJsonMode, setStudioJsonMode] = useState(false);
  const [studioOutput, setStudioOutput] = useState('');
  const [studioMeta, setStudioMeta] = useState<{
    model?: string;
    latencyMs?: number;
    keySlotId?: string;
  } | null>(null);
  const [studioBusy, setStudioBusy] = useState(false);

  // Media Studio controls (Visual Art / Motion Video)
  const [mediaAspectRatio, setMediaAspectRatio] = useState<'16:9' | '1:1' | '9:16'>('16:9');
  const [mediaStyle, setMediaStyle] = useState('Clean Architectural Blueprint');
  const [mediaDuration, setMediaDuration] = useState(8);

  // Thought Profile editor & Server Key Pool status
  const [thoughtProfileDraft, setThoughtProfileDraft] = useState(liveAppConfig.thoughtProfile);
  const [keyPoolStatus, setKeyPoolStatus] = useState<KeyPoolStatusSnapshot | null>(null);
  const [keyPoolBusy, setKeyPoolBusy] = useState(false);

  // Composer & busy/status feedback
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setThoughtProfileDraft(liveAppConfig.thoughtProfile);
  }, [liveAppConfig.thoughtProfile]);

  const allSparks = useMemo(() => [...BUILT_IN_SPARKS, ...customSparks], [customSparks]);
  const activeSpark = useMemo(
    () => allSparks.find((s) => s.id === activeSparkId) || BUILT_IN_SPARKS[0],
    [allSparks, activeSparkId]
  );

  // Load server key pool telemetry (zero-secret)
  const refreshKeyPool = useCallback(async () => {
    try {
      const res = await fetch('/api/gemini/key-pool/status');
      if (res.ok) {
        const data = (await res.json()) as KeyPoolStatusSnapshot;
        setKeyPoolStatus(data);
      }
    } catch {
      // Ignore offline probe
    }
  }, []);

  useEffect(() => {
    void refreshKeyPool();
  }, [refreshKeyPool]);

  // Load Firestore persisted threads, custom sparks, series accounts, and GemGem memories when signed in
  const loadPersistedSingularityData = useCallback(async () => {
    if (!authUser?.uid) return;
    try {
      const [loadedThreads, loadedSparks, loadedAccounts, loadedMemories] = await Promise.all([
        listGeminiThreads(authUser.uid),
        listGeminiSparks(authUser.uid),
        listGaiaSeriesAccounts(authUser.uid),
        listGaiaMemories(authUser.uid),
      ]);
      setThreads(loadedThreads);
      setCustomSparks(loadedSparks);
      setSeriesAccounts(loadedAccounts);
      setMemories(loadedMemories);
    } catch (err) {
      console.warn('Singularity Firestore load warning:', err);
    }
  }, [authUser?.uid]);

  useEffect(() => {
    void loadPersistedSingularityData();
  }, [loadPersistedSingularityData]);

  // Scroll to bottom when messages change
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  // Sync all currently linked Google accounts into unified Drive index + persist digests to Firestore
  const handleSyncMultiAccountSingularity = useCallback(async () => {
    if (linkedAccounts.length === 0) {
      setNotice('Sign in or link Google accounts first to aggregate their Drives.');
      return;
    }
    setSyncingAccounts(true);
    setError(null);
    try {
      const agg = await aggregateMultiAccountDrives(linkedAccounts, {
        pageSizePerAccount: 20,
      });
      setLiveDriveItems(agg.items);

      if (authUser?.uid) {
        const updatedRoster: GaiaSeriesAccountRecord[] = [];
        for (const d of agg.perAccountDigests) {
          const existing = seriesAccounts.find(
            (a) => a.email.toLowerCase() === d.email.toLowerCase()
          );
          const saved = await saveGaiaSeriesAccount(authUser.uid, {
            id: existing?.id,
            email: d.email,
            displayName: d.displayName,
            photoURL: d.photoURL,
            seriesRole:
              existing?.seriesRole ||
              (d.email.toLowerCase() === authUser.email?.toLowerCase()
                ? 'primary_architect'
                : 'co_author'),
            sharedFolderLabel: existing?.sharedFolderLabel || 'Gaia: The Nexus Generation',
            includeInSingularity: existing?.includeInSingularity ?? true,
            indexedFileCount: d.fileCount,
            driveDigest: d.digest || existing?.driveDigest,
          });
          updatedRoster.push(saved);
        }
        const refreshed = await listGaiaSeriesAccounts(authUser.uid);
        setSeriesAccounts(refreshed.length > 0 ? refreshed : updatedRoster);
      }

      setNotice(
        `Unified ${agg.items.length} Drive files across ${agg.queriedAccounts} connected Google account(s).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Multi-account Drive sync failed.');
    } finally {
      setSyncingAccounts(false);
    }
  }, [authUser, linkedAccounts, seriesAccounts]);

  // Persist current thread cleanly to Firestore
  const persistCurrentThread = useCallback(
    async (
      nextMessages: GeminiStoredMessage[],
      nextTitle: string,
      nextCanvas?: { title: string; language: CanvasLanguage; code: string },
      nextEngram?: string
    ) => {
      if (!authUser?.uid) return;
      try {
        const saved = await saveGeminiThread(authUser.uid, {
          id: activeThreadId,
          title: nextTitle,
          model,
          sparkId: activeSparkId,
          mode,
          messages: nextMessages,
          engramSummary:
            nextEngram ||
            nextMessages
              .slice(-4)
              .map((m) => `${m.role === 'user' ? 'User' : 'Gemini'}: ${m.text.slice(0, 140)}`)
              .join(' | ')
              .slice(0, 600),
          canvasTitle: nextCanvas?.title ?? canvasTitle,
          canvasLanguage: nextCanvas?.language ?? canvasLanguage,
          canvasCode: nextCanvas?.code ?? canvasCode,
          sourceAccountEmail: activeAccountEmail || authUser.email || undefined,
        });
        setThreads((prev) => [saved, ...prev.filter((t) => t.id !== saved.id)]);
      } catch (err) {
        console.warn('Thread persistence warning:', err);
      }
    },
    [
      activeAccountEmail,
      activeSparkId,
      activeThreadId,
      authUser,
      canvasCode,
      canvasLanguage,
      canvasTitle,
      mode,
      model,
    ]
  );

  const handleStartNewChat = () => {
    const freshId = `thread-${Date.now().toString(36)}`;
    setActiveThreadId(freshId);
    setThreadTitle('New Gemini Singularity Session');
    setMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'model',
        createdAt: new Date().toISOString(),
        text: `Started a fresh session with the "${activeSpark.name}" Spark. Your multi-account context and persistent Thought Profile are ready.`,
      },
    ]);
    setError(null);
    setNotice(null);
  };

  const handleLoadThread = (thread: GeminiThreadRecord) => {
    setActiveThreadId(thread.id);
    setThreadTitle(thread.title);
    setMessages(
      thread.messages.length > 0
        ? thread.messages
        : [
            {
              id: 'empty-restore',
              role: 'model',
              createdAt: thread.updatedAt,
              text: thread.engramSummary || 'Restored conversation thread.',
            },
          ]
    );
    setMode(thread.mode);
    if (thread.sparkId) setActiveSparkId(thread.sparkId);
    if (thread.canvasCode) {
      setCanvasTitle(thread.canvasTitle || 'Restored Canvas');
      setCanvasLanguage(thread.canvasLanguage || 'html');
      setCanvasCode(thread.canvasCode);
    }
    setNotice(`Loaded conversation "${thread.title}".`);
  };

  const handleDeleteThread = async (threadId: string) => {
    if (!authUser?.uid) return;
    try {
      await deleteGeminiThread(authUser.uid, threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (threadId === activeThreadId) {
        handleStartNewChat();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete conversation.');
    }
  };

  const handleImportHistoryFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const raw = await file.text();
      const parsed = parseImportedGeminiHistory(raw, file.name);
      const newId = `thread-imp-${Date.now().toString(36)}`;
      setActiveThreadId(newId);
      setThreadTitle(parsed.title);
      setMessages(parsed.messages);

      if (authUser?.uid) {
        const saved = await saveGeminiThread(authUser.uid, {
          id: newId,
          title: parsed.title,
          model,
          sparkId: activeSparkId,
          mode: 'chat',
          messages: parsed.messages,
          engramSummary: parsed.engramSummary,
          sourceAccountEmail: activeAccountEmail || authUser.email || undefined,
        });
        setThreads((prev) => [saved, ...prev.filter((t) => t.id !== saved.id)]);

        // Also distill into GemGem persistent Memory Engrams
        const mem = await saveGaiaMemory(authUser.uid, {
          id: `mem-imp-${Date.now().toString(36)}`,
          title: parsed.title,
          sourcePath: `gemini-import/${file.name}`,
          summary: parsed.engramSummary,
          scaleLevel: 1,
          readmePriority: false,
          tags: ['gemini-history', 'imported-engram'],
        });
        setMemories((prev) => [mem, ...prev]);
      }

      setNotice(
        `Imported ${parsed.messages.length} turns from ${file.name} into persistent history and Memory Engrams.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import Gemini chat history.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateCustomSpark = async () => {
    if (!authUser?.uid || !newSparkName.trim() || !newSparkPrompt.trim()) return;
    try {
      const saved = await saveGeminiSpark(authUser.uid, {
        id: `spark-${Date.now().toString(36)}`,
        name: newSparkName.trim(),
        description: newSparkDesc.trim() || 'Custom Gaia Spark persona.',
        systemPrompt: newSparkPrompt.trim(),
        defaultMode: mode,
        connectedSources: ['multi_drive', 'gemgem_memory', 'thought_profile'],
      });
      setCustomSparks((prev) => [saved, ...prev]);
      setActiveSparkId(saved.id);
      setCreatingSpark(false);
      setNewSparkName('');
      setNewSparkDesc('');
      setNewSparkPrompt('');
      setNotice(`Saved custom Spark "${saved.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Spark.');
    }
  };

  const handleCycleServerKey = async (
    strategy?: 'failover_sticky' | 'round_robin' | 'least_used'
  ) => {
    setKeyPoolBusy(true);
    setError(null);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        setError('Sign in with Google first to manage server key-pool cycling.');
        return;
      }
      const res = await fetch('/api/gemini/key-pool/cycle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          reason: strategy
            ? `Updated cycling strategy to ${strategy}`
            : 'Manual slot rotation from Gemini Singularity workspace',
          strategy,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Key pool cycle failed.');
      setKeyPoolStatus(data as KeyPoolStatusSnapshot);
      setNotice(
        `Server key pool active slot: ${data.activeSlotId || 'slot-1'} (${data.strategy}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rotate key slot.');
    } finally {
      setKeyPoolBusy(false);
    }
  };

  const handleSaveThoughtProfile = async () => {
    try {
      await onApplyAppMutation({
        thoughtProfile: thoughtProfileDraft,
        mutationNote: 'Updated persistent Gemini Thought Profile',
        modifiedBy: 'user',
      });
      setNotice('Saved persistent Thought Profile to Firestore.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Thought Profile.');
    }
  };

  // Unified Composer Submit across Chat, Canvas, Visual Art, Motion Video, Deep Research, Notebook
  const handleSend = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? input).trim();
    if (!trimmed || busy) return;

    const userMsg: GeminiStoredMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    const resolvedTitle =
      messages.length <= 1 ? trimmed.slice(0, 64) : threadTitle;
    if (messages.length <= 1) setThreadTitle(resolvedTitle);

    setMessages(nextHistory);
    if (!overridePrompt) setInput('');
    setBusy(true);
    setError(null);
    setNotice(null);

    const connectedContext = buildSingularityContextPacket({
      workspaceSummary,
      seriesAccounts,
      liveDriveItems,
      memories,
      recentThreads: threads,
      enabledConnections,
    });

    try {
      // ── Visual Art or Motion Video (Free-tier generative SVG / HTML5 Canvas) ──
      if (mode === 'image_studio' || mode === 'video_studio') {
        const res = await fetch('/api/gemini/singularity/media', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: trimmed,
            kind: mode === 'image_studio' ? 'image_svg' : 'video_canvas',
            aspectRatio: mediaAspectRatio,
            durationSeconds: mediaDuration,
            stylePreset: mediaStyle,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Media synthesis failed.');

        const modelMsg: GeminiStoredMessage =
          mode === 'image_studio'
            ? {
                id: `m-${Date.now()}`,
                role: 'model',
                createdAt: new Date().toISOString(),
                model: data.model,
                text: `${data.title || 'Visual Composition'}\n\n${data.caption || 'Generated vector artwork.'}`,
                mediaKind: 'image_svg',
                mediaSvg: data.svgMarkup,
                mediaTitle: data.title || 'Visual Artwork',
                keySlotId: data.keyPoolSlot?.slotId,
              }
            : {
                id: `m-${Date.now()}`,
                role: 'model',
                createdAt: new Date().toISOString(),
                model: data.model,
                text: `${data.title || 'Animated Storyboard'}\n\nNarration: ${data.narrationScript || ''}\n\n${
                  Array.isArray(data.scenes)
                    ? data.scenes
                        .map(
                          (s: { timecode: string; headline: string; visualCue: string }) =>
                            `• [${s.timecode}] ${s.headline}: ${s.visualCue}`
                        )
                        .join('\n')
                    : ''
                }`,
                mediaKind: 'video_canvas',
                mediaHtml: data.htmlCanvasDocument,
                mediaTitle: data.title || 'Motion Storyboard',
                keySlotId: data.keyPoolSlot?.slotId,
              };

        // Load directly into Canvas right pane for live inspection/editing
        if (mode === 'image_studio' && data.svgMarkup) {
          setCanvasTitle(data.title || 'Generated SVG Art');
          setCanvasLanguage('svg');
          setCanvasCode(data.svgMarkup);
          setCanvasTab('preview');
          setRightPaneOpen(true);
        } else if (mode === 'video_studio' && data.htmlCanvasDocument) {
          setCanvasTitle(data.title || 'Animated Motion Storyboard');
          setCanvasLanguage('html');
          setCanvasCode(data.htmlCanvasDocument);
          setCanvasTab('preview');
          setRightPaneOpen(true);
        }

        const finalMsgs = [...nextHistory, modelMsg];
        setMessages(finalMsgs);
        await persistCurrentThread(finalMsgs, resolvedTitle);
        void refreshKeyPool();
        return;
      }

      // ── Multi-Phase Grounded Deep Research ──
      if (mode === 'deep_research') {
        const res = await fetch('/api/gemini/singularity/deep-research', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: trimmed,
            workspaceContext: connectedContext,
            depth: 'comprehensive',
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Deep Research request failed.');

        const planBlock = Array.isArray(data.planSteps)
          ? data.planSteps
              .map(
                (s: { step: number; angle: string; searchFocus: string }) =>
                  `${s.step}. ${s.angle} (${s.searchFocus})`
              )
              .join('\n')
          : '';

        const reportBody = `# ${data.reportTitle || trimmed}\n\n### Research Plan Executed\n${planBlock}\n\n---\n\n${data.reportMarkdown || ''}`;

        const modelMsg: GeminiStoredMessage = {
          id: `m-${Date.now()}`,
          role: 'model',
          createdAt: new Date().toISOString(),
          model: data.model,
          text: reportBody,
          groundingSources: data.groundingSources || [],
          keySlotId: data.keyPoolSlot?.slotId,
        };

        // Also open full report in Canvas Markdown view
        setCanvasTitle(data.reportTitle || 'Deep Research Briefing');
        setCanvasLanguage('markdown');
        setCanvasCode(reportBody);
        setCanvasTab('preview');
        setRightPaneOpen(true);

        const finalMsgs = [...nextHistory, modelMsg];
        setMessages(finalMsgs);
        await persistCurrentThread(
          finalMsgs,
          resolvedTitle,
          {
            title: data.reportTitle || 'Deep Research Briefing',
            language: 'markdown',
            code: reportBody,
          },
          `Deep Research on ${trimmed}: ${(data.reportMarkdown || '').slice(0, 450)}`
        );
        void refreshKeyPool();
        return;
      }

      // ── Standard Chat / Canvas / Notebook (with Structured Live App & Canvas Tool Calls) ──
      const modeHint =
        mode === 'canvas'
          ? '\n[Mode Directive: Build or update the Canvas artifact using create_canvas_artifact.]'
          : mode === 'notebook'
            ? '\n[Mode Directive: Compile Python/Jupyter cells using create_notebook_cells.]'
            : '';

      const res = await fetch('/api/gemini/singularity/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
          model,
          sparkName: activeSpark.name,
          sparkPrompt: `${activeSpark.systemPrompt}${modeHint}`,
          thoughtProfile: liveAppConfig.thoughtProfile,
          connectedContext,
          activeCanvas: rightPaneOpen
            ? { title: canvasTitle, language: canvasLanguage, code: canvasCode }
            : null,
          enableAppTools,
          useGoogleSearch,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gemini Singularity chat failed.');

      if (data.keyPoolStatus) {
        setKeyPoolStatus(data.keyPoolStatus as KeyPoolStatusSnapshot);
      }

      const appliedActions: Array<{ name: string; summary: string }> = [];
      let updatedCanvas: { title: string; language: CanvasLanguage; code: string } | undefined;

      if (Array.isArray(data.actions)) {
        for (const action of data.actions as Array<{
          name: string;
          args: Record<string, unknown>;
        }>) {
          if (action.name === 'create_canvas_artifact') {
            const cTitle = String(action.args.title || 'Gemini Canvas Artifact');
            const rawLang = String(action.args.language || 'html').toLowerCase();
            const cLang: CanvasLanguage =
              rawLang === 'svg' ||
              rawLang === 'javascript' ||
              rawLang === 'markdown' ||
              rawLang === 'python'
                ? rawLang
                : 'html';
            const cCode = String(action.args.code || '');
            if (cCode.trim()) {
              setCanvasTitle(cTitle);
              setCanvasLanguage(cLang);
              setCanvasCode(cCode);
              setCanvasTab('preview');
              setRightPaneOpen(true);
              updatedCanvas = { title: cTitle, language: cLang, code: cCode };
              appliedActions.push({
                name: 'Canvas Updated',
                summary: `${cTitle} (${cLang.toUpperCase()})`,
              });
            }
          } else if (action.name === 'mutate_app_workspace') {
            const patch: LiveAppMutationPatch = {
              appTitle:
                typeof action.args.appTitle === 'string' ? action.args.appTitle : undefined,
              appSubtitle:
                typeof action.args.appSubtitle === 'string'
                  ? action.args.appSubtitle
                  : undefined,
              accentTheme:
                typeof action.args.accentTheme === 'string'
                  ? (action.args.accentTheme as AppAccentTheme)
                  : undefined,
              density:
                action.args.density === 'compact' || action.args.density === 'comfortable'
                  ? action.args.density
                  : undefined,
              navigateToTab:
                typeof action.args.navigateToTab === 'string'
                  ? (action.args.navigateToTab as ActiveTab)
                  : undefined,
              thoughtProfileAppend:
                typeof action.args.thoughtProfileAppend === 'string'
                  ? action.args.thoughtProfileAppend
                  : undefined,
              customWidgetTitle:
                typeof action.args.customWidgetTitle === 'string'
                  ? action.args.customWidgetTitle
                  : undefined,
              customWidgetHtml:
                typeof action.args.customWidgetHtml === 'string'
                  ? action.args.customWidgetHtml
                  : undefined,
              mutationNote: String(
                action.args.mutationNote || 'Gemini adapted workspace configuration'
              ),
              modifiedBy: 'gemini_model',
            };
            await onApplyAppMutation(patch);
            appliedActions.push({
              name: 'Live App Adapted',
              summary: patch.mutationNote,
            });
          } else if (action.name === 'create_notebook_cells') {
            const nbTitle = String(action.args.title || 'Gaia Colab Notebook');
            const rawCells = Array.isArray(action.args.cells) ? action.args.cells : [];
            const mapped = rawCells
              .map((c: { cell_type?: string; source?: string }) => ({
                cell_type: (c.cell_type === 'markdown' ? 'markdown' : 'code') as
                  | 'markdown'
                  | 'code',
                source: String(c.source || ''),
              }))
              .filter((c) => c.source.trim().length > 0);
            if (mapped.length > 0) {
              setNotebookTitle(nbTitle);
              setNotebookCells(mapped);
              setMode('notebook');
              setRightPaneOpen(true);
              appliedActions.push({
                name: 'Colab Notebook Compiled',
                summary: `${nbTitle} (${mapped.length} cells)`,
              });
            }
          } else if (action.name === 'save_memory_engram' && authUser?.uid) {
            const mem = await saveGaiaMemory(authUser.uid, {
              id: `engram-${Date.now().toString(36)}`,
              title: String(action.args.title || 'Gemini Memory Engram'),
              sourcePath: `gemini-thread/${activeThreadId}`,
              summary: String(action.args.summary || ''),
              scaleLevel: 1,
              readmePriority: false,
              tags: Array.isArray(action.args.tags)
                ? action.args.tags.map(String).slice(0, 6)
                : ['memory-engram'],
            });
            setMemories((prev) => [mem, ...prev]);
            appliedActions.push({
              name: 'Memory Engram Saved',
              summary: mem.title,
            });
          } else if (action.name === 'cycle_api_key_slot') {
            appliedActions.push({
              name: 'Key Pool Cycled',
              summary: `Active slot: ${data.keyPoolStatus?.activeSlotId || data.keyPoolSlot?.slotId || 'slot-1'}`,
            });
          }
        }
      }

      const modelMsg: GeminiStoredMessage = {
        id: `m-${Date.now()}`,
        role: 'model',
        createdAt: new Date().toISOString(),
        model: data.model,
        text: data.text || 'Done.',
        groundingSources: data.groundingSources || [],
        appliedActions,
        keySlotId: data.keyPoolSlot?.slotId,
      };

      const finalMsgs = [...nextHistory, modelMsg];
      setMessages(finalMsgs);
      await persistCurrentThread(finalMsgs, resolvedTitle, updatedCanvas);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  // Run embedded AI Studio Workbench prompt
  const handleRunAiStudio = async () => {
    if (!studioPrompt.trim() || studioBusy) return;
    setStudioBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/gemini/singularity/aistudio-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          systemInstruction: studioSystemPrompt,
          prompt: studioPrompt,
          temperature: studioTemp,
          useGoogleSearch: studioSearch,
          jsonMode: studioJsonMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI Studio run failed.');
      setStudioOutput(data.text || '');
      setStudioMeta({
        model: data.model,
        latencyMs: data.latencyMs,
        keySlotId: data.keyPoolSlot?.slotId,
      });
      void refreshKeyPool();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Studio run failed.');
    } finally {
      setStudioBusy(false);
    }
  };

  const buildCompiledNotebookDoc = (): CompiledNotebookDoc => {
    const slug =
      notebookTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'gaia_singularity_notebook';
    return {
      title: notebookTitle,
      filename: slug.endsWith('.ipynb') ? slug : `${slug}.ipynb`,
      condaEnvName: 'gaia-nexus-env',
      pythonVersion: '3.11',
      condaChannels: ['conda-forge', 'defaults'],
      condaDependencies: ['python=3.11', 'numpy', 'pandas', 'matplotlib'],
      pipDependencies: [],
      cells: notebookCells.map((c, idx) => ({
        id: `cell-${idx}`,
        cell_type: c.cell_type,
        source: c.source,
        execution_count: null,
        outputs: [],
      })),
    };
  };

  const handleDownloadIpynb = () => {
    const doc = buildCompiledNotebookDoc();
    const ipynbPayload = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: {
          display_name: `Python ${doc.pythonVersion} (${doc.condaEnvName})`,
          language: 'python',
          name: 'python3',
        },
        language_info: {
          name: 'python',
          version: doc.pythonVersion,
        },
      },
      cells: doc.cells.map((cell) => ({
        id: cell.id,
        cell_type: cell.cell_type,
        metadata: {},
        source: cell.source.split('\n').map((line, i, arr) => (i < arr.length - 1 ? `${line}\n` : line)),
        ...(cell.cell_type === 'code' ? { execution_count: null, outputs: [] } : {}),
      })),
    };
    const json = JSON.stringify(ipynbPayload, null, 2);
    const blob = new Blob([json], { type: 'application/x-ipynb+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.filename;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Downloaded ${doc.filename} — ready to upload or open directly in Google Colab.`);
  };

  const handleDownloadCanvas = () => {
    const ext =
      canvasLanguage === 'html'
        ? 'html'
        : canvasLanguage === 'svg'
          ? 'svg'
          : canvasLanguage === 'python'
            ? 'py'
            : canvasLanguage === 'javascript'
              ? 'js'
              : 'md';
    const mime =
      canvasLanguage === 'html'
        ? 'text/html'
        : canvasLanguage === 'svg'
          ? 'image/svg+xml'
          : 'text/plain';
    const blob = new Blob([canvasCode], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${canvasTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'canvas'}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const previewHtml = useMemo(
    () => buildCanvasPreviewHtml(canvasLanguage, canvasCode, canvasTitle),
    [canvasCode, canvasLanguage, canvasTitle]
  );

  return (
    <div className="flex flex-col h-full w-full bg-white text-slate-900 overflow-hidden select-text">
      {/* ── Top Gemini-Style Workspace Bar ── */}
      <header className="h-12 px-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setLeftRailOpen((v) => !v)}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
            title="Toggle conversations & Sparks rail"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-display text-sm font-semibold tracking-tight text-slate-900 whitespace-nowrap">
              Gemini
            </span>
            <span className="text-xs text-slate-400 hidden sm:inline">·</span>
            <span className="text-xs text-slate-500 truncate hidden sm:inline">
              {activeSpark.name}
            </span>
          </div>

          <select
            value={model}
            onChange={(e) =>
              setModel(e.target.value as 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite')
            }
            aria-label="Select Gemini model"
            className="ml-1 text-xs font-medium bg-slate-50 border border-slate-200 rounded-md px-2 py-1 text-slate-700 cursor-pointer focus:outline-none focus:border-indigo-400"
          >
            <option value="gemini-4-hydrogen">Gemini 4 Hydrogen</option>
            <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite</option>
          </select>
        </div>

        {/* Mode Switcher Strip */}
        <div className="hidden lg:flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-md border border-slate-200">
          {MODE_META.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id);
                  if (m.id === 'canvas' || m.id === 'notebook') setRightPaneOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRightPaneOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
              rightPaneOpen
                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
            title="Toggle Canvas / Notebook split-pane"
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Canvas</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
            title={isFullscreen ? 'Return to floating window' : 'Expand to full Gemini workspace'}
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
            title="Close Gemini workspace"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Compact mode selector on smaller floating windows */}
      <div className="lg:hidden px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center gap-1 overflow-x-auto shrink-0">
        {MODE_META.map((m) => {
          const Icon = m.icon;
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                if (m.id === 'canvas' || m.id === 'notebook') setRightPaneOpen(true);
              }}
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>

      {/* ── Main 3-Pane Gemini Sandbox Body ── */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT RAIL: Familiar Google Gemini Sidebar (#F0F4F9) */}
        {leftRailOpen && (
          <aside className="w-[248px] shrink-0 bg-[#F0F4F9] border-r border-slate-200 flex flex-col min-h-0">
            <div className="p-3 space-y-2 border-b border-slate-200/80">
              <button
                type="button"
                onClick={handleStartNewChat}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-white hover:bg-slate-50 text-slate-900 border border-slate-200 rounded-md transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-600" />
                <span>New Chat</span>
              </button>

              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'history', label: 'Chats', icon: MessageSquare },
                    { id: 'sparks', label: 'Sparks', icon: Wand2 },
                    { id: 'connections', label: 'Mesh', icon: Users },
                    { id: 'profile_keys', label: 'Memory', icon: KeyRound },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = railSection === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRailSection(tab.id)}
                      className={`flex flex-col items-center gap-0.5 py-1.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
              {/* 1. Persistent Thread History + Gemini History Importer */}
              {railSection === 'history' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Recent ({threads.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => importInputRef.current?.click()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer"
                      title="Import Google Gemini JSON/Markdown history into memory engrams"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Import</span>
                    </button>
                    <input
                      ref={importInputRef}
                      type="file"
                      accept=".json,.md,.txt"
                      className="hidden"
                      onChange={handleImportHistoryFile}
                    />
                  </div>

                  {!authUser && (
                    <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        Sign in with Google to persist Gemini threads, Sparks, and Memory Engrams in Firestore.
                      </p>
                      <button
                        type="button"
                        onClick={onSignIn}
                        className="w-full py-1.5 text-[11px] font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                      >
                        Sign in with Google
                      </button>
                    </div>
                  )}

                  {threads.length === 0 ? (
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Your conversations auto-save here once you send a prompt or import Gemini history.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {threads.map((t) => {
                        const isActive = t.id === activeThreadId;
                        return (
                          <div
                            key={t.id}
                            className={`group flex items-center justify-between gap-1 px-2.5 py-2 rounded-md border transition-colors ${
                              isActive
                                ? 'bg-white border-indigo-300 text-slate-900'
                                : 'bg-transparent border-transparent hover:bg-white/70 text-slate-700'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleLoadThread(t)}
                              className="flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <div className="font-medium truncate">{t.title}</div>
                              <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                                {t.messageCount} turns · {t.mode}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteThread(t.id)}
                              className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              aria-label="Delete thread"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* 2. Sparks / Custom Gems */}
              {railSection === 'sparks' && (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Sparks ({allSparks.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setCreatingSpark((v) => !v)}
                      className="text-[11px] font-medium text-indigo-700 hover:underline cursor-pointer"
                    >
                      {creatingSpark ? 'Cancel' : '+ New Spark'}
                    </button>
                  </div>

                  {creatingSpark && (
                    <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
                      <input
                        type="text"
                        value={newSparkName}
                        onChange={(e) => setNewSparkName(e.target.value)}
                        placeholder="Spark name (e.g. Gaia Lore Editor)"
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded"
                      />
                      <input
                        type="text"
                        value={newSparkDesc}
                        onChange={(e) => setNewSparkDesc(e.target.value)}
                        placeholder="Short description"
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded"
                      />
                      <textarea
                        rows={3}
                        value={newSparkPrompt}
                        onChange={(e) => setNewSparkPrompt(e.target.value)}
                        placeholder="Reusable system instructions for this Spark..."
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded resize-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCreateCustomSpark()}
                        disabled={!authUser || !newSparkName.trim() || !newSparkPrompt.trim()}
                        className="w-full py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        Save Spark to Firestore
                      </button>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {allSparks.map((sp) => {
                      const active = sp.id === activeSparkId;
                      return (
                        <div
                          key={sp.id}
                          className={`p-2.5 rounded-md border transition-colors ${
                            active
                              ? 'bg-white border-indigo-400'
                              : 'bg-white/60 border-slate-200/80 hover:bg-white'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveSparkId(sp.id);
                                setMode(sp.defaultMode);
                                if (sp.defaultMode === 'canvas' || sp.defaultMode === 'notebook') {
                                  setRightPaneOpen(true);
                                }
                              }}
                              className="text-left flex-1 cursor-pointer"
                            >
                              <div className="font-semibold text-slate-900">{sp.name}</div>
                              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                {sp.description}
                              </p>
                            </button>
                            {!sp.builtIn && authUser && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteGeminiSpark(authUser.uid, sp.id);
                                  setCustomSparks((prev) => prev.filter((x) => x.id !== sp.id));
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* 3. Multi-Account Gaia Series Singularity & Personal Connections */}
              {railSection === 'connections' && (
                <>
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Personalized Connections
                    </div>
                    {(
                      [
                        { key: 'multiDrive', label: 'Multi-Account Google Drives' },
                        { key: 'gemgemMemory', label: 'GemGem Persistent Memories' },
                        { key: 'threadEngrams', label: 'Conversation Engrams' },
                        { key: 'workspaceState', label: 'Active Studio Telemetry' },
                      ] as const
                    ).map((conn) => (
                      <label
                        key={conn.key}
                        className="flex items-center justify-between bg-white px-2.5 py-2 rounded-md border border-slate-200 cursor-pointer"
                      >
                        <span className="text-[11px] font-medium text-slate-700">
                          {conn.label}
                        </span>
                        <input
                          type="checkbox"
                          checked={enabledConnections[conn.key]}
                          onChange={(e) =>
                            setEnabledConnections((prev) => ({
                              ...prev,
                              [conn.key]: e.target.checked,
                            }))
                          }
                          className="accent-indigo-600"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Gaia Series Accounts ({linkedAccounts.length} live)
                      </span>
                      <button
                        type="button"
                        onClick={onAddGoogleAccount}
                        className="text-[11px] font-medium text-indigo-700 hover:underline cursor-pointer"
                      >
                        + Add Account
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={syncingAccounts || linkedAccounts.length === 0}
                      onClick={() => void handleSyncMultiAccountSingularity()}
                      className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-[11px] font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <FolderSync
                        className={`w-3.5 h-3.5 ${syncingAccounts ? 'animate-spin' : ''}`}
                      />
                      <span>
                        {syncingAccounts
                          ? 'Aggregating Drives…'
                          : 'Sync All Accounts to Singularity'}
                      </span>
                    </button>

                    <div className="space-y-1">
                      {linkedAccounts.map((acc) => {
                        const isActive =
                          acc.email.toLowerCase() === activeAccountEmail?.toLowerCase();
                        return (
                          <button
                            key={acc.email}
                            type="button"
                            onClick={() => onSwitchAccount(acc.email)}
                            className={`w-full text-left px-2.5 py-2 rounded-md border cursor-pointer transition-colors ${
                              isActive
                                ? 'bg-white border-indigo-400'
                                : 'bg-white/70 border-slate-200 hover:bg-white'
                            }`}
                          >
                            <div className="font-medium text-slate-900 truncate">
                              {acc.displayName}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {acc.email}
                            </div>
                          </button>
                        );
                      })}
                      {seriesAccounts
                        .filter(
                          (sa) =>
                            !linkedAccounts.some(
                              (la) => la.email.toLowerCase() === sa.email.toLowerCase()
                            )
                        )
                        .map((sa) => (
                          <div
                            key={sa.id}
                            className="px-2.5 py-2 rounded-md border border-dashed border-slate-300 bg-white/50"
                          >
                            <div className="font-medium text-slate-700 truncate">
                              {sa.displayName}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {sa.email} · {sa.indexedFileCount} cached
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                </>
              )}

              {/* 4. Memory Engram Thought Profile + Zero-Secret Server Key Pool */}
              {railSection === 'profile_keys' && (
                <>
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Memory Thought Profile
                    </div>
                    <textarea
                      rows={5}
                      value={thoughtProfileDraft}
                      onChange={(e) => setThoughtProfileDraft(e.target.value)}
                      placeholder="Describe your ongoing Gaia series canon, preferred style, coding conventions, and recurring context..."
                      className="w-full p-2 text-[11px] bg-white border border-slate-200 rounded-md resize-none focus:outline-none focus:border-indigo-400"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSaveThoughtProfile()}
                        className="flex-1 py-1.5 text-[11px] font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                      >
                        Save Profile
                      </button>
                      <button
                        type="button"
                        onClick={() => void onResetAppConfig()}
                        className="px-2 py-1.5 text-[11px] font-medium bg-white border border-slate-200 text-slate-600 hover:text-rose-700 rounded-md cursor-pointer"
                        title="Reset all live model app mutations to defaults"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Zero-Secret Server Key Pool & Internal Rotation Telemetry */}
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Server Key Pool
                      </span>
                      <button
                        type="button"
                        onClick={() => void refreshKeyPool()}
                        className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                        title="Refresh server key pool status"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Configured Env Slots</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {keyPoolStatus?.healthySlots ?? 0} / {keyPoolStatus?.configuredSlots ?? 0}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Active Slot</span>
                        <span className="font-mono text-indigo-700">
                          {keyPoolStatus?.activeSlotId || 'none'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Total Rotations</span>
                        <span className="font-mono tabular-nums text-slate-800">
                          {keyPoolStatus?.totalRotations ?? 0}
                        </span>
                      </div>

                      <div className="space-y-1 pt-1 border-t border-slate-100">
                        <label className="block text-[10px] font-medium text-slate-500">
                          Cycling Strategy
                        </label>
                        <select
                          value={keyPoolStatus?.strategy || 'failover_sticky'}
                          disabled={keyPoolBusy}
                          onChange={(e) =>
                            void handleCycleServerKey(
                              e.target.value as
                                | 'failover_sticky'
                                | 'round_robin'
                                | 'least_used'
                            )
                          }
                          className="w-full px-2 py-1 text-[11px] border border-slate-200 rounded bg-slate-50"
                        >
                          <option value="failover_sticky">Failover on 429 Cooldown</option>
                          <option value="round_robin">Round-Robin Every Call</option>
                          <option value="least_used">Least-Used Healthy Slot</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        disabled={keyPoolBusy || (keyPoolStatus?.configuredSlots ?? 0) === 0}
                        onClick={() => void handleCycleServerKey()}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 rounded cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>{keyPoolBusy ? 'Cycling…' : 'Cycle Active Server Slot'}</span>
                      </button>

                      {keyPoolStatus && keyPoolStatus.slots.length > 0 && (
                        <div className="space-y-1 pt-1 border-t border-slate-100">
                          {keyPoolStatus.slots.map((s) => (
                            <div
                              key={s.slotId}
                              className="flex items-center justify-between text-[10px] font-mono text-slate-600"
                            >
                              <span className="truncate">
                                {s.slotId} · {s.envSource}
                              </span>
                              <span
                                className={
                                  s.status === 'active'
                                    ? 'text-emerald-700 font-semibold'
                                    : s.status === 'cooldown'
                                      ? 'text-amber-700'
                                      : 'text-slate-400'
                                }
                              >
                                {s.status === 'cooldown'
                                  ? `${s.cooldownSecondsRemaining}s`
                                  : s.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <p className="text-[10px] text-slate-400 leading-snug pt-1 border-t border-slate-100">
                        Keys live strictly in server secrets (<code>GEMINI_API_KEY</code>,{' '}
                        <code>GEMINI_API_KEY_2..8</code>, <code>GEMINI_API_KEY_POOL</code>) and
                        are never exposed to the browser.
                      </p>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="p-2.5 border-t border-slate-200/80 flex items-center justify-between text-[11px] text-slate-500">
              <span className="font-mono tabular-nums">
                {memories.length} engrams · {liveDriveItems.length} files
              </span>
              <button
                type="button"
                onClick={onOpenGeminiLab}
                className="text-indigo-700 hover:underline font-medium cursor-pointer"
              >
                AI Lab
              </button>
            </div>
          </aside>
        )}

        {/* CENTER STREAM: Gemini App Chat OR Embedded AI Studio Sandbox */}
        <section className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
          {/* Status / Error Bar */}
          {(error || notice) && (
            <div
              className={`px-4 py-2 text-xs flex items-center justify-between gap-3 border-b ${
                error
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <span className="truncate">{error || notice}</span>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setNotice(null);
                }}
                className="text-[11px] underline shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {mode === 'aistudio' ? (
            /* ── EMBEDDED AI STUDIO PROMPT & MODEL WORKBENCH ── */
            <div className="flex-1 overflow-y-auto p-5 max-w-4xl w-full mx-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Embedded AI Studio Sandbox
                  </h2>
                  <p className="text-xs text-slate-500">
                    Direct prompt engineering, system instructions, temperature, JSON mode, and
                    Google Search grounding inside your persistent signed-in session.
                  </p>
                </div>
                <a
                  href="https://aistudio.google.com/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open AI Studio Web</span>
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Temperature</span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {studioTemp.toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    value={studioTemp}
                    onChange={(e) => setStudioTemp(Number(e.target.value))}
                    className="w-full accent-indigo-600"
                  />
                </div>

                <label className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-slate-700">Google Search Grounding</span>
                  <input
                    type="checkbox"
                    checked={studioSearch}
                    onChange={(e) => {
                      setStudioSearch(e.target.checked);
                      if (e.target.checked) setStudioJsonMode(false);
                    }}
                    className="accent-indigo-600"
                  />
                </label>

                <label className="p-3 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-slate-700">Structured JSON Mode</span>
                  <input
                    type="checkbox"
                    checked={studioJsonMode}
                    onChange={(e) => {
                      setStudioJsonMode(e.target.checked);
                      if (e.target.checked) setStudioSearch(false);
                    }}
                    className="accent-indigo-600"
                  />
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">System Instructions</label>
                <textarea
                  rows={3}
                  value={studioSystemPrompt}
                  onChange={(e) => setStudioSystemPrompt(e.target.value)}
                  className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-indigo-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">Prompt</label>
                <textarea
                  rows={5}
                  value={studioPrompt}
                  onChange={(e) => setStudioPrompt(e.target.value)}
                  placeholder="Enter a structured prompt, code review task, schema design, or Gaia architecture query..."
                  className="w-full p-3 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-indigo-400"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] font-mono text-slate-500">
                  {studioMeta
                    ? `${studioMeta.model} · ${studioMeta.latencyMs}ms · ${studioMeta.keySlotId || 'slot-1'}`
                    : `Ready · ${model}`}
                </div>
                <button
                  type="button"
                  disabled={studioBusy || !studioPrompt.trim()}
                  onClick={() => void handleRunAiStudio()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  <Cpu className="w-3.5 h-3.5" />
                  <span>{studioBusy ? 'Running…' : 'Run in AI Studio Sandbox'}</span>
                </button>
              </div>

              {studioOutput && (
                <div className="border border-slate-200 rounded-md overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">Model Output</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCanvasTitle('AI Studio Output');
                        setCanvasLanguage(studioJsonMode ? 'javascript' : 'markdown');
                        setCanvasCode(studioOutput);
                        setRightPaneOpen(true);
                      }}
                      className="text-indigo-700 hover:underline font-medium cursor-pointer"
                    >
                      Send to Canvas
                    </button>
                  </div>
                  <pre className="p-4 text-xs whitespace-pre-wrap font-mono text-slate-800 bg-white overflow-x-auto max-h-[360px]">
                    {studioOutput}
                  </pre>
                </div>
              )}
            </div>
          ) : (
            /* ── CONVERSATION STREAM (Gemini Chat / Canvas / Visual Art / Motion Video / Deep Research / Colab) ── */
            <>
              <div className="flex-1 overflow-y-auto px-4 py-5">
                <div className="max-w-3xl mx-auto space-y-5">
                  {/* Contextual Quick Starters when conversation is fresh */}
                  {messages.length <= 1 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                      {[
                        {
                          label: 'Build a Gaia Interactive Canvas App',
                          prompt:
                            'Create a clean interactive Canvas dashboard visualizing the Gaia: The Nexus Generation project modules with a filterable timeline.',
                          targetMode: 'canvas' as GeminiWorkspaceMode,
                        },
                        {
                          label: 'Adapt This Studio Live (Theme & Widget)',
                          prompt:
                            'Adapt this Nexus Studio workspace to the teal accent theme, add a concise Gaia Singularity mission widget in the workspace header slot, and save my preference.',
                          targetMode: 'chat' as GeminiWorkspaceMode,
                        },
                        {
                          label: 'Run Web-Grounded Deep Research',
                          prompt:
                            'Compare modern local-first multi-account knowledge graph architectures and explain how they pair with Google Drive and Firestore.',
                          targetMode: 'deep_research' as GeminiWorkspaceMode,
                        },
                        {
                          label: 'Compile a Google Colab Notebook',
                          prompt:
                            'Create a runnable Python Colab notebook that analyzes our multi-account Drive artifact counts and visualizes repository module complexity.',
                          targetMode: 'notebook' as GeminiWorkspaceMode,
                        },
                      ].map((card) => (
                        <button
                          key={card.label}
                          type="button"
                          onClick={() => {
                            setMode(card.targetMode);
                            void handleSend(card.prompt);
                          }}
                          className="text-left p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 transition-colors cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-slate-900">{card.label}</div>
                          <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                            {card.prompt}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-xl px-4 py-3 text-[13px] leading-relaxed ${
                          m.role === 'user'
                            ? 'bg-[#E8F0FE] text-slate-900'
                            : 'bg-white border border-slate-200 text-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-1 text-[10px] text-slate-400 font-mono">
                          <span>
                            {m.role === 'user'
                              ? activeAccountEmail || authUser?.email || 'You'
                              : m.model || 'Gemini'}
                          </span>
                          {m.keySlotId && <span>{m.keySlotId}</span>}
                        </div>

                        <div className="whitespace-pre-wrap break-words">{m.text}</div>

                        {/* Applied Live Workspace / Canvas / Memory Actions */}
                        {m.appliedActions && m.appliedActions.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1">
                            {m.appliedActions.map((act, i) => (
                              <div
                                key={`${act.name}-${i}`}
                                className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5"
                              >
                                <span className="font-semibold text-indigo-700">{act.name}</span>
                                <span className="text-slate-600 truncate">{act.summary}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Inline Sandboxed SVG Visual Art or Animated HTML5 Video Preview */}
                        {m.mediaKind === 'image_svg' && m.mediaSvg && (
                          <div className="mt-3 border border-slate-200 rounded-md overflow-hidden bg-slate-50">
                            <iframe
                              title={m.mediaTitle || 'Generated Visual Art'}
                              sandbox="allow-scripts"
                              srcDoc={buildCanvasPreviewHtml(
                                'svg',
                                m.mediaSvg,
                                m.mediaTitle || 'Artwork'
                              )}
                              className="w-full h-64 border-0 bg-white"
                            />
                          </div>
                        )}

                        {m.mediaKind === 'video_canvas' && m.mediaHtml && (
                          <div className="mt-3 border border-slate-200 rounded-md overflow-hidden bg-slate-900">
                            <iframe
                              title={m.mediaTitle || 'Generated Motion Storyboard'}
                              sandbox="allow-scripts"
                              srcDoc={m.mediaHtml}
                              className="w-full h-72 border-0"
                            />
                          </div>
                        )}

                        {/* Verified Google Search Grounding Links */}
                        {m.groundingSources && m.groundingSources.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                              Verified Web Sources
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {m.groundingSources.slice(0, 6).map((src) => (
                                <a
                                  key={src.uri}
                                  href={src.uri}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-indigo-700 hover:underline"
                                >
                                  <Globe className="w-3 h-3 shrink-0" />
                                  <span className="truncate max-w-[200px]">{src.title}</span>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}

                  {busy && (
                    <div className="flex justify-start">
                      <div className="px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 inline-flex items-center gap-2">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                        <span>
                          {mode === 'deep_research'
                            ? 'Executing multi-phase Google Search Deep Research…'
                            : mode === 'video_studio'
                              ? 'Composing HTML5 Canvas animated motion storyboard…'
                              : mode === 'image_studio'
                                ? 'Generating vector artwork composition…'
                                : 'Gemini is synthesizing with your unified context…'}
                        </span>
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              </div>

              {/* ── Clean Gemini-Style Bottom Composer ── */}
              <div className="px-4 pb-4 pt-2 border-t border-slate-200 bg-white shrink-0">
                <div className="max-w-3xl mx-auto space-y-2">
                  {/* Mode-Specific Inline Options */}
                  {(mode === 'image_studio' || mode === 'video_studio') && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                      <span className="font-medium text-slate-700">
                        {mode === 'image_studio'
                          ? 'Free-Tier Vector Art:'
                          : 'Free-Tier HTML5 Motion Storyboard:'}
                      </span>
                      <select
                        value={mediaAspectRatio}
                        onChange={(e) =>
                          setMediaAspectRatio(e.target.value as '16:9' | '1:1' | '9:16')
                        }
                        className="px-2 py-0.5 border border-slate-200 rounded bg-slate-50"
                      >
                        <option value="16:9">16:9</option>
                        <option value="1:1">1:1</option>
                        <option value="9:16">9:16</option>
                      </select>
                      <input
                        type="text"
                        value={mediaStyle}
                        onChange={(e) => setMediaStyle(e.target.value)}
                        className="px-2 py-0.5 border border-slate-200 rounded bg-slate-50 w-44"
                        placeholder="Visual style"
                      />
                      {mode === 'video_studio' && (
                        <select
                          value={mediaDuration}
                          onChange={(e) => setMediaDuration(Number(e.target.value))}
                          className="px-2 py-0.5 border border-slate-200 rounded bg-slate-50"
                        >
                          <option value={6}>6s clip</option>
                          <option value={8}>8s clip</option>
                          <option value={12}>12s clip</option>
                          <option value={16}>16s clip</option>
                        </select>
                      )}
                    </div>
                  )}

                  <div className="border border-slate-300 focus-within:border-indigo-500 rounded-xl bg-slate-50/60 p-2.5 transition-colors">
                    <textarea
                      rows={2}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={
                        mode === 'canvas'
                          ? 'Ask Gemini to build or modify a live Canvas app, dashboard, or diagram…'
                          : mode === 'deep_research'
                            ? 'Enter a Deep Research question to synthesize with live Google Search citations…'
                            : mode === 'image_studio'
                              ? 'Describe a visual artwork or architectural diagram to generate…'
                              : mode === 'video_studio'
                                ? 'Describe an animated explainer or motion storyboard scene…'
                                : mode === 'notebook'
                                  ? 'Describe the Python / Google Colab notebook to compile…'
                                  : 'Ask Gemini anything — or ask me to adapt this app, save a memory engram, or build in Canvas…'
                      }
                      className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 resize-none focus:outline-none"
                    />

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                      <div className="flex items-center gap-3 text-[11px] text-slate-600">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={useGoogleSearch}
                            onChange={(e) => setUseGoogleSearch(e.target.checked)}
                            className="accent-indigo-600"
                          />
                          <span>Google Search</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={enableAppTools}
                            onChange={(e) => setEnableAppTools(e.target.checked)}
                            className="accent-indigo-600"
                          />
                          <span>Live App &amp; Canvas Tools</span>
                        </label>
                      </div>

                      <button
                        type="button"
                        disabled={busy || !input.trim()}
                        onClick={() => void handleSend()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-lg disabled:opacity-40 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        {/* RIGHT SPLIT-PANE: Live Canvas OR Integrated Colab / Notebook Studio */}
        {rightPaneOpen && (
          <aside className="w-[46%] min-w-[320px] max-w-[680px] border-l border-slate-200 bg-slate-50 flex flex-col min-h-0">
            {mode === 'notebook' ? (
              /* ── Integrated Colab / Jupyter Notebook Studio ── */
              <>
                <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-amber-600 shrink-0" />
                    <input
                      type="text"
                      value={notebookTitle}
                      onChange={(e) => setNotebookTitle(e.target.value)}
                      className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none truncate"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleDownloadIpynb}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded cursor-pointer"
                      title="Download .ipynb for Google Colab"
                    >
                      <Download className="w-3 h-3" />
                      <span>.ipynb</span>
                    </button>
                    <a
                      href="https://colab.research.google.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Colab</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => onOpenNotebookCompiler(buildCompiledNotebookDoc())}
                      className="px-2 py-1 text-[11px] font-medium bg-slate-900 text-white hover:bg-slate-800 rounded cursor-pointer"
                    >
                      Run in Pyodide
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {notebookCells.map((cell, idx) => (
                    <div
                      key={idx}
                      className="bg-white border border-slate-200 rounded-md overflow-hidden"
                    >
                      <div className="px-2.5 py-1 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[10px] font-mono text-slate-500">
                        <span>
                          [{idx + 1}] {cell.cell_type.toUpperCase()}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setNotebookCells((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                      <textarea
                        rows={cell.cell_type === 'code' ? 6 : 3}
                        value={cell.source}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNotebookCells((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, source: val } : c))
                          );
                        }}
                        className="w-full p-2.5 text-xs font-mono text-slate-800 focus:outline-none resize-y"
                      />
                    </div>
                  ))}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setNotebookCells((prev) => [
                          ...prev,
                          { cell_type: 'code', source: '# New Python cell\nprint("Ready")' },
                        ])
                      }
                      className="px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                    >
                      + Code Cell
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setNotebookCells((prev) => [
                          ...prev,
                          { cell_type: 'markdown', source: '## Section Notes' },
                        ])
                      }
                      className="px-2.5 py-1.5 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                    >
                      + Markdown Cell
                    </button>
                  </div>
                </div>
              </>
            ) : (
              /* ── Live Interactive Canvas Preview & Editor ── */
              <>
                <div className="px-3 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                    <input
                      type="text"
                      value={canvasTitle}
                      onChange={(e) => setCanvasTitle(e.target.value)}
                      className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none truncate"
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setCanvasTab('preview')}
                      className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer ${
                        canvasTab === 'preview'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setCanvasTab('code')}
                      className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer ${
                        canvasTab === 'code'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Code
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCanvas}
                      className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                      title="Download Canvas artifact"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenLabWithCode(
                          canvasCode,
                          canvasLanguage === 'html' || canvasLanguage === 'svg'
                            ? 'html'
                            : canvasLanguage === 'javascript'
                              ? 'javascript'
                              : 'markdown',
                          canvasTitle
                        )
                      }
                      className="px-2 py-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded cursor-pointer"
                    >
                      Open in Lab
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 flex flex-col">
                  {canvasTab === 'preview' ? (
                    <iframe
                      title={canvasTitle}
                      sandbox="allow-scripts"
                      srcDoc={previewHtml}
                      className="w-full h-full border-0 bg-white"
                    />
                  ) : (
                    <div className="flex-1 flex flex-col min-h-0">
                      <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-[11px]">
                        <select
                          value={canvasLanguage}
                          onChange={(e) => setCanvasLanguage(e.target.value as CanvasLanguage)}
                          className="bg-white border border-slate-200 rounded px-2 py-0.5 text-[11px]"
                        >
                          <option value="html">HTML / Web App</option>
                          <option value="svg">SVG Vector Art</option>
                          <option value="markdown">Markdown</option>
                          <option value="javascript">JavaScript</option>
                          <option value="python">Python</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            void onApplyAppMutation({
                              customWidgetTitle: canvasTitle,
                              customWidgetHtml: previewHtml,
                              mutationNote: `Pinned "${canvasTitle}" into the live workspace widget slot`,
                              modifiedBy: 'user',
                            })
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline cursor-pointer"
                        >
                          <Settings2 className="w-3 h-3" />
                          <span>Pin to Live App Slot</span>
                        </button>
                      </div>
                      <textarea
                        value={canvasCode}
                        onChange={(e) => setCanvasCode(e.target.value)}
                        className="flex-1 w-full p-3 text-xs font-mono bg-slate-900 text-slate-100 focus:outline-none resize-none"
                      />
                    </div>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
