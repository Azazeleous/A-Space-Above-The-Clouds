import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  gaiaDb,
  handleFirestoreError,
  OperationType,
  sanitizeFirestoreDocId,
} from './gaiaFirestore';

function toIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export type GeminiWorkspaceMode =
  | 'chat'
  | 'canvas'
  | 'image_studio'
  | 'video_studio'
  | 'deep_research'
  | 'notebook'
  | 'aistudio';

export type CanvasLanguage = 'html' | 'javascript' | 'markdown' | 'python' | 'svg';

export interface GeminiStoredMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: string;
  model?: string;
  groundingSources?: Array<{ title: string; uri: string; sourceType?: 'web' | 'maps' }>;
  appliedActions?: Array<{ name: string; summary: string }>;
  mediaKind?: 'image_svg' | 'video_canvas';
  mediaSvg?: string;
  mediaHtml?: string;
  mediaTitle?: string;
  keySlotId?: string;
}

export interface GeminiThreadRecord {
  id: string;
  ownerId: string;
  title: string;
  model: string;
  sparkId?: string;
  mode: GeminiWorkspaceMode;
  messages: GeminiStoredMessage[];
  engramSummary?: string;
  canvasTitle?: string;
  canvasLanguage?: CanvasLanguage;
  canvasCode?: string;
  sourceAccountEmail?: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GeminiSparkRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  systemPrompt: string;
  defaultMode: GeminiWorkspaceMode;
  connectedSources: string[];
  builtIn?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SeriesAccountRole =
  | 'primary_architect'
  | 'co_author'
  | 'media_vault'
  | 'research_node'
  | 'enclave_sync';

export interface GaiaSeriesAccountRecord {
  id: string;
  ownerId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  seriesRole: SeriesAccountRole;
  sharedFolderLabel?: string;
  includeInSingularity: boolean;
  indexedFileCount: number;
  driveDigest?: string;
  createdAt: string;
  updatedAt: string;
}

export type AppAccentTheme = 'slate' | 'teal' | 'indigo' | 'emerald' | 'amber';
export type AppDensity = 'comfortable' | 'compact';

export interface GaiaLiveAppConfigRecord {
  id: string;
  ownerId: string;
  appTitle: string;
  appSubtitle: string;
  accentTheme: AppAccentTheme;
  density: AppDensity;
  defaultTab: string;
  pinnedTabs: string[];
  hiddenTabs: string[];
  thoughtProfile: string;
  customWidgetTitle?: string;
  customWidgetHtml?: string;
  lastModifiedBy: 'user' | 'gemini_model';
  lastMutationNote?: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

const VALID_MODES = new Set<GeminiWorkspaceMode>([
  'chat',
  'canvas',
  'image_studio',
  'video_studio',
  'deep_research',
  'notebook',
  'aistudio',
]);

const VALID_CANVAS_LANGS = new Set<CanvasLanguage>([
  'html',
  'javascript',
  'markdown',
  'python',
  'svg',
]);

const VALID_SERIES_ROLES = new Set<SeriesAccountRole>([
  'primary_architect',
  'co_author',
  'media_vault',
  'research_node',
  'enclave_sync',
]);

const VALID_THEMES = new Set<AppAccentTheme>(['slate', 'teal', 'indigo', 'emerald', 'amber']);

export const BUILT_IN_SPARKS: GeminiSparkRecord[] = [
  {
    id: 'spark-gaia-singularity',
    ownerId: 'builtin',
    name: 'Gaia Series Singularity',
    description: 'Unites all linked Google accounts, Drive digests, and GemGem memory engrams for Gaia: The Nexus Generation.',
    systemPrompt:
      'You are the unified Gaia: The Nexus Generation intelligence. Synthesize insights across all linked Google accounts, Drive documents, and GemGem memory engrams. Offer clear architectural structure, call live app mutation tools when asked to evolve the workspace, and save key series decisions as memory engrams.',
    defaultMode: 'chat',
    connectedSources: ['multi_drive', 'gemgem_memory', 'thought_profile'],
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'spark-canvas-architect',
    ownerId: 'builtin',
    name: 'Canvas Interactive Builder',
    description: 'Generates live interactive HTML/CSS/JS tools, visual dashboards, and SVG blueprints inside the split-pane Canvas.',
    systemPrompt:
      'Always build polished, self-contained interactive HTML/JS or SVG Canvas artifacts using the create_canvas_artifact tool. Design with crisp typography, responsive layout, clean accessible contrast, and zero external dependencies.',
    defaultMode: 'canvas',
    connectedSources: ['multi_drive', 'thought_profile'],
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'spark-colab-notebook',
    ownerId: 'builtin',
    name: 'Colab & Notebook Engineer',
    description: 'Drafts runnable Python & Jupyter (.ipynb) workflows directly ready for in-app Pyodide or Google Colab.',
    systemPrompt:
      'Compile structured Python / Jupyter notebooks using create_notebook_cells. Keep code clean, well-commented, compatible with both Google Colab and browser Pyodide, and grounded in the user\'s Drive/workspace datasets.',
    defaultMode: 'notebook',
    connectedSources: ['multi_drive', 'gemgem_memory'],
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'spark-deep-research',
    ownerId: 'builtin',
    name: 'Deep Research Analyst',
    description: 'Plans multi-angle web-grounded briefings with live Google Search citations and comparison matrices.',
    systemPrompt:
      'Act as a rigorous Deep Research analyst. Compare verified web evidence with the user\'s Drive artifacts, organize findings into executive summaries and structured tables, and highlight open gaps honestly.',
    defaultMode: 'deep_research',
    connectedSources: ['google_search', 'multi_drive', 'gemgem_memory'],
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'spark-app-mutator',
    ownerId: 'builtin',
    name: 'Live App Self-Adapter',
    description: 'Reshapes Nexus Studio live—themes, titles, pinned tabs, thought profile, and sandboxed dashboard widgets.',
    systemPrompt:
      'When the user asks to adapt, rebrand, reorganize, or add a custom live widget to Nexus Studio, invoke mutate_app_workspace with clean structured parameters and confirm what changed so the operator can inspect or undo it anytime.',
    defaultMode: 'chat',
    connectedSources: ['thought_profile', 'gemgem_memory'],
    builtIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export function createDefaultLiveAppConfig(uid: string): GaiaLiveAppConfigRecord {
  const now = new Date().toISOString();
  return {
    id: 'live',
    ownerId: uid,
    appTitle: 'Nexus Studio',
    appSubtitle: 'Gaia: The Nexus Generation · Unified Singularity',
    accentTheme: 'slate',
    density: 'comfortable',
    defaultTab: 'gaiassoul',
    pinnedTabs: ['gaiassoul', 'workspace-hub', 'cloud-discovery', 'enclave-drive'],
    hiddenTabs: [],
    thoughtProfile:
      'Series focus: Gaia: The Nexus Generation. Prefer clear modular code, accessible layouts, multi-account Google Drive continuity, and persistent non-temporary memory engrams.',
    lastModifiedBy: 'user',
    revision: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function safeParseMessages(jsonStr: unknown): GeminiStoredMessage[] {
  if (typeof jsonStr !== 'string') return [];
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-40).map((m, idx) => ({
      id: typeof m?.id === 'string' ? m.id : `msg-${idx}`,
      role: m?.role === 'model' ? 'model' : 'user',
      text: String(m?.text ?? ''),
      createdAt: typeof m?.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
      model: typeof m?.model === 'string' ? m.model : undefined,
      groundingSources: Array.isArray(m?.groundingSources) ? m.groundingSources : undefined,
      appliedActions: Array.isArray(m?.appliedActions) ? m.appliedActions : undefined,
      mediaKind: m?.mediaKind === 'image_svg' || m?.mediaKind === 'video_canvas' ? m.mediaKind : undefined,
      mediaSvg: typeof m?.mediaSvg === 'string' ? m.mediaSvg : undefined,
      mediaHtml: typeof m?.mediaHtml === 'string' ? m.mediaHtml : undefined,
      mediaTitle: typeof m?.mediaTitle === 'string' ? m.mediaTitle : undefined,
      keySlotId: typeof m?.keySlotId === 'string' ? m.keySlotId : undefined,
    }));
  } catch {
    return [];
  }
}

function serializeMessagesBounded(messages: GeminiStoredMessage[]): string {
  const trimmed = messages.slice(-36).map((m) => ({
    ...m,
    text: m.text.slice(0, 14000),
    mediaSvg: m.mediaSvg ? m.mediaSvg.slice(0, 28000) : undefined,
    mediaHtml: m.mediaHtml ? m.mediaHtml.slice(0, 28000) : undefined,
  }));
  let json = JSON.stringify(trimmed);
  while (json.length > 195000 && trimmed.length > 2) {
    trimmed.shift();
    json = JSON.stringify(trimmed);
  }
  if (json.length > 198000) {
    return JSON.stringify(trimmed.slice(-4).map((m) => ({ ...m, mediaSvg: undefined, mediaHtml: undefined })));
  }
  return json;
}

// ── 1. Persistent Gemini Conversation Threads (/users/{uid}/gemini_threads) ──
export async function listGeminiThreads(uid: string): Promise<GeminiThreadRecord[]> {
  const colPath = `users/${uid}/gemini_threads`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const messages = safeParseMessages(data.messagesJson);
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          title: String(data.title || 'Gemini Session'),
          model: String(data.model || 'gemini-4-hydrogen'),
          sparkId: typeof data.sparkId === 'string' ? data.sparkId : undefined,
          mode: VALID_MODES.has(data.mode) ? (data.mode as GeminiWorkspaceMode) : 'chat',
          messages,
          engramSummary: typeof data.engramSummary === 'string' ? data.engramSummary : undefined,
          canvasTitle: typeof data.canvasTitle === 'string' ? data.canvasTitle : undefined,
          canvasLanguage: VALID_CANVAS_LANGS.has(data.canvasLanguage)
            ? (data.canvasLanguage as CanvasLanguage)
            : undefined,
          canvasCode: typeof data.canvasCode === 'string' ? data.canvasCode : undefined,
          sourceAccountEmail:
            typeof data.sourceAccountEmail === 'string' ? data.sourceAccountEmail : undefined,
          messageCount: Number(data.messageCount ?? messages.length),
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGeminiThread(
  uid: string,
  thread: Omit<GeminiThreadRecord, 'ownerId' | 'createdAt' | 'updatedAt' | 'messageCount'>
): Promise<GeminiThreadRecord> {
  const id = sanitizeFirestoreDocId(thread.id, 'thread');
  const docPath = `users/${uid}/gemini_threads/${id}`;
  const ref = doc(gaiaDb, docPath);

  const safeMode: GeminiWorkspaceMode = VALID_MODES.has(thread.mode) ? thread.mode : 'chat';
  const messagesJson = serializeMessagesBounded(thread.messages);
  const messageCount = Math.max(0, Math.min(500, thread.messages.length));
  const cleanTitle = (thread.title.trim() || 'Gemini Conversation').slice(0, 180);
  const cleanModel = (thread.model.trim() || 'gemini-4-hydrogen').slice(0, 64);

  const mutableFields: Record<string, unknown> = {
    title: cleanTitle,
    model: cleanModel,
    mode: safeMode,
    messagesJson,
    messageCount,
  };
  if (thread.sparkId?.trim()) mutableFields.sparkId = thread.sparkId.trim().slice(0, 128);
  if (thread.engramSummary?.trim()) {
    mutableFields.engramSummary = thread.engramSummary.trim().slice(0, 4000);
  }
  if (thread.canvasTitle?.trim()) {
    mutableFields.canvasTitle = thread.canvasTitle.trim().slice(0, 180);
  }
  if (thread.canvasLanguage && VALID_CANVAS_LANGS.has(thread.canvasLanguage)) {
    mutableFields.canvasLanguage = thread.canvasLanguage;
  }
  if (typeof thread.canvasCode === 'string' && thread.canvasCode.length > 0) {
    mutableFields.canvasCode = thread.canvasCode.slice(0, 64000);
  }
  if (thread.sourceAccountEmail?.trim()) {
    mutableFields.sourceAccountEmail = thread.sourceAccountEmail.trim().slice(0, 180);
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...mutableFields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      ...thread,
      id,
      ownerId: uid,
      title: cleanTitle,
      model: cleanModel,
      mode: safeMode,
      messageCount,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGeminiThread(uid: string, threadId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(threadId, 'thread');
  const docPath = `users/${uid}/gemini_threads/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 2. Custom Gemini Sparks (/users/{uid}/gemini_sparks) ──
export async function listGeminiSparks(uid: string): Promise<GeminiSparkRecord[]> {
  const colPath = `users/${uid}/gemini_sparks`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          name: String(data.name || 'Custom Spark'),
          description: String(data.description || ''),
          systemPrompt: String(data.systemPrompt || ''),
          defaultMode: VALID_MODES.has(data.defaultMode)
            ? (data.defaultMode as GeminiWorkspaceMode)
            : 'chat',
          connectedSources: Array.isArray(data.connectedSources)
            ? data.connectedSources.map(String).slice(0, 10)
            : [],
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGeminiSpark(
  uid: string,
  spark: Omit<GeminiSparkRecord, 'ownerId' | 'createdAt' | 'updatedAt' | 'builtIn'>
): Promise<GeminiSparkRecord> {
  const id = sanitizeFirestoreDocId(spark.id, 'spark');
  const docPath = `users/${uid}/gemini_sparks/${id}`;
  const ref = doc(gaiaDb, docPath);

  const fields = {
    name: (spark.name.trim() || 'Custom Spark').slice(0, 120),
    description: (spark.description.trim() || 'Personalized workflow Spark.').slice(0, 600),
    systemPrompt: (spark.systemPrompt.trim() || 'Assist thoughtfully and concisely.').slice(0, 8000),
    defaultMode: VALID_MODES.has(spark.defaultMode) ? spark.defaultMode : 'chat',
    connectedSources: (spark.connectedSources || [])
      .map((s) => s.trim().slice(0, 64))
      .filter(Boolean)
      .slice(0, 10),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      ...fields,
      id,
      ownerId: uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGeminiSpark(uid: string, sparkId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(sparkId, 'spark');
  const docPath = `users/${uid}/gemini_sparks/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 3. Gaia Series Multi-Account Shared Roster (/users/{uid}/gaia_series_accounts) ──
export async function listGaiaSeriesAccounts(uid: string): Promise<GaiaSeriesAccountRecord[]> {
  const colPath = `users/${uid}/gaia_series_accounts`;
  try {
    const q = query(collection(gaiaDb, colPath), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || uid),
          email: String(data.email || ''),
          displayName: String(data.displayName || data.email || 'Series Account'),
          photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
          seriesRole: VALID_SERIES_ROLES.has(data.seriesRole)
            ? (data.seriesRole as SeriesAccountRole)
            : 'co_author',
          sharedFolderLabel:
            typeof data.sharedFolderLabel === 'string' ? data.sharedFolderLabel : undefined,
          includeInSingularity: Boolean(data.includeInSingularity ?? true),
          indexedFileCount: Math.max(0, Math.round(Number(data.indexedFileCount ?? 0))),
          driveDigest: typeof data.driveDigest === 'string' ? data.driveDigest : undefined,
          createdAt: toIso(data.createdAt),
          updatedAt: toIso(data.updatedAt),
        };
      })
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function saveGaiaSeriesAccount(
  uid: string,
  account: Omit<GaiaSeriesAccountRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> & {
    id?: string;
  }
): Promise<GaiaSeriesAccountRecord> {
  const cleanEmail = account.email.trim().toLowerCase().slice(0, 180);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('A valid Google account email is required.');
  }
  const id = sanitizeFirestoreDocId(
    account.id || `acc-${cleanEmail.replace(/[^a-z0-9]/g, '-')}`,
    'acc'
  );
  const docPath = `users/${uid}/gaia_series_accounts/${id}`;
  const ref = doc(gaiaDb, docPath);

  const safeRole: SeriesAccountRole = VALID_SERIES_ROLES.has(account.seriesRole)
    ? account.seriesRole
    : 'co_author';

  const mutableFields: Record<string, unknown> = {
    displayName: (account.displayName.trim() || cleanEmail.split('@')[0]).slice(0, 140),
    seriesRole: safeRole,
    includeInSingularity: Boolean(account.includeInSingularity),
    indexedFileCount: Math.max(0, Math.min(100000, Math.round(Number(account.indexedFileCount ?? 0)))),
  };
  if (account.photoURL?.trim()) mutableFields.photoURL = account.photoURL.trim().slice(0, 500);
  if (account.sharedFolderLabel?.trim()) {
    mutableFields.sharedFolderLabel = account.sharedFolderLabel.trim().slice(0, 180);
  }
  if (account.driveDigest?.trim()) {
    mutableFields.driveDigest = account.driveDigest.trim().slice(0, 8000);
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...mutableFields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        email: cleanEmail,
        ...mutableFields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      id,
      ownerId: uid,
      email: cleanEmail,
      displayName: String(mutableFields.displayName),
      photoURL: typeof mutableFields.photoURL === 'string' ? mutableFields.photoURL : undefined,
      seriesRole: safeRole,
      sharedFolderLabel:
        typeof mutableFields.sharedFolderLabel === 'string'
          ? mutableFields.sharedFolderLabel
          : undefined,
      includeInSingularity: Boolean(mutableFields.includeInSingularity),
      indexedFileCount: Number(mutableFields.indexedFileCount),
      driveDigest:
        typeof mutableFields.driveDigest === 'string' ? mutableFields.driveDigest : undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function deleteGaiaSeriesAccount(uid: string, accountId: string): Promise<void> {
  const id = sanitizeFirestoreDocId(accountId, 'acc');
  const docPath = `users/${uid}/gaia_series_accounts/${id}`;
  try {
    await deleteDoc(doc(gaiaDb, docPath));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

// ── 4. Persistent Thought Profile & Self-Adapting Live App Config (/users/{uid}/gaia_app_config/live) ──
export async function loadGaiaLiveAppConfig(uid: string): Promise<GaiaLiveAppConfigRecord> {
  const docPath = `users/${uid}/gaia_app_config/live`;
  try {
    const snap = await getDoc(doc(gaiaDb, docPath));
    if (!snap.exists()) return createDefaultLiveAppConfig(uid);
    const d = snap.data();
    return {
      id: snap.id,
      ownerId: uid,
      appTitle: String(d.appTitle || 'Nexus Studio').slice(0, 80),
      appSubtitle: String(d.appSubtitle || '').slice(0, 180),
      accentTheme: VALID_THEMES.has(d.accentTheme) ? (d.accentTheme as AppAccentTheme) : 'slate',
      density: d.density === 'compact' ? 'compact' : 'comfortable',
      defaultTab: String(d.defaultTab || 'gaiassoul').slice(0, 48),
      pinnedTabs: Array.isArray(d.pinnedTabs) ? d.pinnedTabs.map(String).slice(0, 20) : [],
      hiddenTabs: Array.isArray(d.hiddenTabs) ? d.hiddenTabs.map(String).slice(0, 20) : [],
      thoughtProfile: String(d.thoughtProfile || '').slice(0, 8000),
      customWidgetTitle:
        typeof d.customWidgetTitle === 'string' ? d.customWidgetTitle.slice(0, 120) : undefined,
      customWidgetHtml:
        typeof d.customWidgetHtml === 'string' ? d.customWidgetHtml.slice(0, 32000) : undefined,
      lastModifiedBy: d.lastModifiedBy === 'gemini_model' ? 'gemini_model' : 'user',
      lastMutationNote:
        typeof d.lastMutationNote === 'string' ? d.lastMutationNote.slice(0, 400) : undefined,
      revision: Math.max(0, Math.round(Number(d.revision ?? 0))),
      createdAt: toIso(d.createdAt),
      updatedAt: toIso(d.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function saveGaiaLiveAppConfig(
  uid: string,
  config: Omit<GaiaLiveAppConfigRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<GaiaLiveAppConfigRecord> {
  const docPath = `users/${uid}/gaia_app_config/live`;
  const ref = doc(gaiaDb, docPath);

  const fields: Record<string, unknown> = {
    appTitle: (config.appTitle.trim() || 'Nexus Studio').slice(0, 80),
    appSubtitle: String(config.appSubtitle || '').trim().slice(0, 180),
    accentTheme: VALID_THEMES.has(config.accentTheme) ? config.accentTheme : 'slate',
    density: config.density === 'compact' ? 'compact' : 'comfortable',
    defaultTab: (config.defaultTab.trim() || 'gaiassoul').slice(0, 48),
    pinnedTabs: (config.pinnedTabs || [])
      .map((t) => t.trim().slice(0, 48))
      .filter(Boolean)
      .slice(0, 20),
    hiddenTabs: (config.hiddenTabs || [])
      .map((t) => t.trim().slice(0, 48))
      .filter(Boolean)
      .slice(0, 20),
    thoughtProfile: String(config.thoughtProfile || '').slice(0, 8000),
    lastModifiedBy: config.lastModifiedBy === 'gemini_model' ? 'gemini_model' : 'user',
    revision: Math.max(0, Math.min(100000, Math.round(Number(config.revision ?? 0)))),
  };

  if (typeof config.customWidgetTitle === 'string') {
    fields.customWidgetTitle = config.customWidgetTitle.slice(0, 120);
  }
  if (typeof config.customWidgetHtml === 'string') {
    fields.customWidgetHtml = config.customWidgetHtml.slice(0, 32000);
  }
  if (typeof config.lastMutationNote === 'string') {
    fields.lastMutationNote = config.lastMutationNote.slice(0, 400);
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const nowIso = new Date().toISOString();
    return {
      ...config,
      id: 'live',
      ownerId: uid,
      appTitle: String(fields.appTitle),
      appSubtitle: String(fields.appSubtitle),
      accentTheme: fields.accentTheme as AppAccentTheme,
      density: fields.density as AppDensity,
      defaultTab: String(fields.defaultTab),
      pinnedTabs: fields.pinnedTabs as string[],
      hiddenTabs: fields.hiddenTabs as string[],
      thoughtProfile: String(fields.thoughtProfile),
      lastModifiedBy: fields.lastModifiedBy as 'user' | 'gemini_model',
      revision: Number(fields.revision),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

// ── 5. Import External Google Gemini Chat History (Google Takeout JSON / Markdown / Plain Transcript) ──
export function parseImportedGeminiHistory(
  rawText: string,
  filename = 'gemini-history.json'
): { title: string; messages: GeminiStoredMessage[]; engramSummary: string } {
  const trimmed = rawText.trim();
  const baseTitle = filename.replace(/\.(json|md|txt)$/i, '').slice(0, 120) || 'Imported Gemini Session';
  const nowIso = new Date().toISOString();

  // Attempt JSON formats (Google Takeout MyActivity JSON or custom chat array)
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.messages)
          ? parsed.messages
          : Array.isArray(parsed.conversations)
            ? parsed.conversations
            : [];

      const messages: GeminiStoredMessage[] = [];
      for (let i = 0; i < arr.length && messages.length < 36; i += 1) {
        const entry = arr[i];
        if (!entry || typeof entry !== 'object') continue;

        // Google Takeout Gemini Apps Activity format
        if (typeof entry.title === 'string' && entry.title.toLowerCase().startsWith('prompted ')) {
          messages.push({
            id: `imp-u-${i}`,
            role: 'user',
            text: entry.title.replace(/^Prompted\s+/i, '').trim(),
            createdAt: typeof entry.time === 'string' ? entry.time : nowIso,
          });
          if (Array.isArray(entry.safeHtmlItem) && entry.safeHtmlItem[0]?.html) {
            const plain = String(entry.safeHtmlItem[0].html)
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            if (plain) {
              messages.push({
                id: `imp-m-${i}`,
                role: 'model',
                text: plain.slice(0, 6000),
                createdAt: typeof entry.time === 'string' ? entry.time : nowIso,
              });
            }
          }
          continue;
        }

        // Standard role/text or role/content format
        const roleRaw = String(entry.role || entry.author || '').toLowerCase();
        const textVal =
          typeof entry.text === 'string'
            ? entry.text
            : typeof entry.content === 'string'
              ? entry.content
              : Array.isArray(entry.parts)
                ? entry.parts.map((p: { text?: string }) => p?.text || '').join('\n')
                : '';
        if (textVal.trim()) {
          messages.push({
            id: `imp-${i}`,
            role: roleRaw.includes('model') || roleRaw.includes('assistant') || roleRaw.includes('gemini')
              ? 'model'
              : 'user',
            text: textVal.trim().slice(0, 10000),
            createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : nowIso,
          });
        }
      }

      if (messages.length > 0) {
        const preview = messages
          .slice(0, 4)
          .map((m) => `${m.role === 'user' ? 'User' : 'Gemini'}: ${m.text.slice(0, 180)}`)
          .join(' | ');
        return {
          title: `Imported · ${baseTitle}`,
          messages,
          engramSummary: `Imported ${messages.length} turns from ${filename}. Highlights: ${preview}`.slice(
            0,
            1200
          ),
        };
      }
    } catch {
      // Fall through to Markdown / transcript parser
    }
  }

  // Markdown / plain transcript parser (User:/Gemini:/Assistant: headings)
  const blocks = trimmed.split(/\n(?=(?:##\s*)?(?:User|You|Prompt|Gemini|Model|Assistant)\s*:)/i);
  const messages: GeminiStoredMessage[] = [];
  blocks.forEach((blk, idx) => {
    const clean = blk.trim();
    if (!clean) return;
    const isModel = /^(?:##\s*)?(?:Gemini|Model|Assistant)\s*:/i.test(clean);
    const body = clean.replace(/^(?:##\s*)?(?:User|You|Prompt|Gemini|Model|Assistant)\s*:\s*/i, '');
    if (body.trim()) {
      messages.push({
        id: `imp-md-${idx}`,
        role: isModel ? 'model' : 'user',
        text: body.trim().slice(0, 10000),
        createdAt: nowIso,
      });
    }
  });

  if (messages.length === 0) {
    messages.push({
      id: 'imp-raw-0',
      role: 'user',
      text: trimmed.slice(0, 12000),
      createdAt: nowIso,
    });
  }

  return {
    title: `Imported · ${baseTitle}`,
    messages: messages.slice(0, 36),
    engramSummary: `Imported ${messages.length} turns from ${filename}: ${messages[0].text.slice(0, 240)}`,
  };
}
