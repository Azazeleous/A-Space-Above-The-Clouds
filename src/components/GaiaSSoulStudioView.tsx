import React, { Component, ErrorInfo, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookMarked,
  Box,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  ExternalLink,
  Film,
  FolderSearch,
  GitBranch,
  KeyRound,
  Layers,
  Link2,
  Mail,
  Play,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Video,
  Volume2,
  Workflow,
} from 'lucide-react';
import gemgemAvatarImg from '../assets/images/avatar_gemgem_studio_1796634290693.jpg';
import gaiaPresenterImg from '../assets/images/avatar_gaia_presenter_1796634289947.jpg';
import { GeneratedProjectFile, ScannedArtifact } from '../types/forensics';
import {
  createDefaultPresenterProfile,
  deleteGaiaAiCard,
  deleteGaiaMemory,
  deleteGaiaOrb,
  GaiaAiCardModuleType,
  GaiaAiCardRecord,
  GaiaAiCardTriggerType,
  GaiaMemoryRecord,
  GaiaOrbRecord,
  GaiaPresenterMode,
  GaiaPresenterProfile,
  listGaiaAiCards,
  listGaiaMemories,
  listGaiaOrbs,
  listGaiaSecrets,
  loadGaiaPresenterProfile,
  saveGaiaAiCard,
  saveGaiaMemory,
  saveGaiaOrb,
  saveGaiaPresenterProfile,
  testGaiaFirestoreConnection,
} from '../utils/gaiaFirestore';
import {
  buildFfeeProgramFromGaiaSections,
  buildGaiaRepositoryBundle,
  CompiledRepoFile,
  computeInverseFfeeSpectrum,
  downloadGaiaZipBundle,
  DriveIndexedEntry,
  encodeTextToPrismOrb,
  scanDriveReadmeFirst,
  SqrtScaledSection,
  upsertGaiaMemoryGoogleDoc,
} from '../utils/gaiaPrismEngine';
import { getFirebaseIdToken } from '../utils/googleAuth';
import { seededPostJson } from '../utils/seededApiClient';
import { createGmailDraft, createGoogleMeetSpace } from '../utils/workspaceClient';

type GaiaSubTab = 'memory' | 'aicards' | 'sqrt' | 'prism' | 'avatar' | 'publish';

interface RelayMeshDevice {
  peerId: string;
  nick: string;
  deviceName: string;
  deviceRole: 'chromebook' | 'phone' | 'desktop' | 'tablet';
  priority: number;
  audioDuckEnabled: boolean;
  lastSeen: string;
}

interface RelayAlertLog {
  alertId: string;
  fromDevice: string;
  primaryTargetName: string;
  isPrimaryTarget: boolean;
  severity: 'info' | 'priority' | 'sos';
  duckGain: number;
  message: string;
  timestamp: string;
}

interface PendingConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

export interface GaiaSSoulStudioViewProps {
  authUser: User | null;
  accessToken: string | null;
  artifacts: ScannedArtifact[];
  onSignIn: () => void;
  onReconnectDrive: () => void;
  onSendToArena: (seed: { name: string; medium: string; content: string }) => void;
  onSendToXjterm: (projectName: string, files: GeneratedProjectFile[]) => void;
  onOpenInLab: (doc: { title: string; mode: 'html' | 'javascript' | 'markdown'; content: string }) => void;
  onOpenEnclaveVault?: () => void;
}

const DEFAULT_SAMPLE_CARDS: Array<Omit<GaiaAiCardRecord, 'ownerId' | 'createdAt' | 'updatedAt'>> = [
  {
    id: 'card-drive-readme-ingest',
    name: 'README-First 3TB Drive Indexer',
    moduleType: 'ingest',
    description: 'Paginates Google Drive metadata, prioritizes README/Markdown architecture specs, and skips heavy binary downloads.',
    snippet: `export async function ingestDriveReadmes(files) {\n  return files.filter((f) => /readme|\\.md$/i.test(f.name)).slice(0, 24);\n}`,
    inputs: 'Google Drive paginated metadata stream',
    outputs: 'Prioritized README & schema memory descriptors',
    triggerType: 'drive_readme',
    nextCardIds: ['card-sqrt-ffee-compiler'],
  },
  {
    id: 'card-sqrt-ffee-compiler',
    name: '√-Scale Inverse FF-EE Compiler',
    moduleType: 'ffee',
    description: 'Compresses context to Level 0, scales recursively by (√2)^k, and synthesizes Inverse Fast Fourier Euler-Enhanced harmonics per section.',
    snippet: `export function inverseFfeeHarmonic(freq, phaseRad, n, N = 64) {\n  return Math.cos((2 * Math.PI * freq * n) / N + phaseRad);\n}`,
    inputs: 'Indexed memories & relational schema tables',
    outputs: '√-scaled sections + Inverse FF-EE spectral envelope',
    triggerType: 'manual',
    nextCardIds: ['card-prism-qr-vault'],
  },
  {
    id: 'card-prism-qr-vault',
    name: '16→12 Odia/Burmese Prism Encoder',
    moduleType: 'transform',
    description: 'Packs memory payloads into 16→12 overlapping bitmasks mapped to Odia & Burmese script codepoints with additive HSL shifts and scannable QR manifests.',
    snippet: `export function bitmask16To12(word16) {\n  return (word16 & 0x0fff) ^ (((word16 >>> 4) & 0x0fff) << 2 & 0x0fff);\n}`,
    inputs: 'Project summary & conversation memories',
    outputs: '4th-Prism orbs + 20 GB shard allocation + QR payload',
    triggerType: 'cron_daily',
    nextCardIds: ['card-relayd-mesh-alert'],
  },
  {
    id: 'card-relayd-mesh-alert',
    name: 'relayd Nearest-Device Audio Duck',
    moduleType: 'alert',
    description: 'Routes priority notifications across the WebSocket mesh, smoothly ducking audio gain on the nearest active Chromebook, phone, or smart speaker.',
    snippet: `export function computeDuckEnvelope(gainNode, ctx, targetGain = 0.2) {\n  gainNode.gain.exponentialRampToValueAtTime(targetGain, ctx.currentTime + 0.18);\n}`,
    inputs: 'Pipeline completion or S.O.S alert payload',
    outputs: 'Ducked audio chime + voice announcement + optional Gmail/Meet fallback',
    triggerType: 'mesh_alert',
    nextCardIds: [],
  },
];

const DEFAULT_SECTIONS: SqrtScaledSection[] = [
  {
    id: 'sec-ethernet-sos',
    heading: 'The S.O.S from The Ethernet — Signal Architecture',
    compressedCore: 'Persistent README-first Drive indexing and dual Firestore/Docs memory anchor cross-session continuity.',
    expandedBody:
      'GaiaSSoul: The Nexus Generation establishes a durable knowledge fabric spanning 3TB+ Google Drive archives, Firestore collections, and a user-controlled Google Docs Memory Journal so context never evaporates between sessions.',
    dominantFreq: 2,
    phaseRad: 0.42,
    energy: 1.45,
    inverseFourierNote: 'Low-frequency carrier anchors global project identity across all recursive scale layers.',
  },
  {
    id: 'sec-aicard-chain',
    heading: 'Modular AICard Trigger-Link Pipeline',
    compressedCore: 'Codebases and schemas decompose into runnable snippet cards linked by shortcut triggers.',
    expandedBody:
      'Every dataset, SQL DDL file, or Markdown README can be decomposed into composable AICards with typed inputs, outputs, and trigger bindings (manual, drive_readme, cron_daily, mesh_alert) for repeatable project generation.',
    dominantFreq: 5,
    phaseRad: 1.57,
    energy: 1.25,
    inverseFourierNote: 'Mid-band harmonic captures modular execution cadence and dependency handoffs.',
  },
  {
    id: 'sec-prism-sharding',
    heading: '16→12 Bitwise Odia/Burmese 4th-Prism & 20 GB Shards',
    compressedCore: 'Overlapping 12-bit masks map memories into Odia/Burmese glyphs, additive HSL coordinates, and QR vaults.',
    expandedBody:
      'To keep repositories lightweight and portable within GitHub modular 20 GB shard budgets, each memory orb derives deterministic Odia and Burmese glyph signatures, additive HSL prism geometry, and an offline-scannable QR manifest.',
    dominantFreq: 9,
    phaseRad: 3.14,
    energy: 1.65,
    inverseFourierNote: 'High-frequency harmonic resolves fine-grained bitmask phase transitions across prism quadrants.',
  },
];

const DEFAULT_NARRATION =
  'Welcome to GaiaSSoul: The Nexus Generation, The S.O.S from The Ethernet. This studio reads your Google Drive README architecture first, stores permanent non-temporary memories in Firestore and your Google Docs Memory Journal, and decomposes complex databases into modular AICard shortcut pipelines. Using square-root recursive scaling and Inverse Fast Fourier Euler-Enhanced harmonics, every section maps directly into our 3D Enclave Arena and our 16 to 12 bitwise Odia and Burmese Fourth-Prism vault. Finally, our automated GitHub Pages and Google Sites publisher stays synchronized via scheduled workflows while relayd gently ducks audio on your nearest active device whenever an important update arrives.';

export class GaiaErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected GaiaSSoul error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('GaiaSSoulStudioView boundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 max-w-2xl mx-auto">
          <div className="bg-white border border-rose-300 rounded-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-rose-700 font-semibold text-sm">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>GaiaSSoul Studio Encountered a Recoverable Error</span>
            </div>
            <p className="text-xs text-slate-600 font-mono break-all bg-slate-50 border border-slate-200 p-3 rounded">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              Reload GaiaSSoul Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export const GaiaSSoulStudioView: React.FC<GaiaSSoulStudioViewProps> = ({
  authUser,
  accessToken,
  artifacts,
  onSignIn,
  onReconnectDrive,
  onSendToArena,
  onSendToXjterm,
  onOpenInLab,
  onOpenEnclaveVault,
}) => {
  const [subTab, setSubTab] = useState<GaiaSubTab>('memory');
  const [vaultSecretsCount, setVaultSecretsCount] = useState(0);
  const [projectTitle, setProjectTitle] = useState(
    'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet'
  );
  const [banner, setBanner] = useState<{ kind: 'info' | 'error' | 'success'; text: string } | null>(
    null
  );
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // ── Firestore Persistent State ──
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [memories, setMemories] = useState<GaiaMemoryRecord[]>([]);
  const [aiCards, setAiCards] = useState<GaiaAiCardRecord[]>([]);
  const [orbs, setOrbs] = useState<GaiaOrbRecord[]>([]);
  const [presenterProfile, setPresenterProfile] = useState<GaiaPresenterProfile>(() =>
    createDefaultPresenterProfile(authUser?.uid || 'local-preview')
  );
  const [syncingFirestore, setSyncingFirestore] = useState(false);

  // ── Tab 1: README-First 3TB+ Drive Deep Dive & Memory Journal ──
  const [driveQuery, setDriveQuery] = useState('');
  const [driveScanning, setDriveScanning] = useState(false);
  const [driveScanStatus, setDriveScanStatus] = useState('');
  const [driveEntries, setDriveEntries] = useState<DriveIndexedEntry[]>([]);
  const [driveStats, setDriveStats] = useState({ totalMetadata: 0, readmes: 0 });
  const [newMemoryTitle, setNewMemoryTitle] = useState('');
  const [newMemoryPath, setNewMemoryPath] = useState('conversation/gemgem-note.md');
  const [newMemorySummary, setNewMemorySummary] = useState('');
  const [journalDocLink, setJournalDocLink] = useState<{ id: string; url: string; name: string } | null>(
    null
  );

  // ── Tab 2: AICard Snippet Chains ──
  const [decomposeTitle, setDecomposeTitle] = useState('IRDatabase & GaiaSSoul Core Schema');
  const [decomposeInput, setDecomposeInput] = useState('');
  const [decomposeObjective, setDecomposeObjective] = useState(
    'Break this project structure into modular shortcut AICards covering ingest, schema, Inverse FF-EE transform, GitHub Pages publish, and relayd alerts.'
  );
  const [decomposing, setDecomposing] = useState(false);
  const [chainTrace, setChainTrace] = useState<string[]>([]);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  // ── Tab 3: √-Scale Compression/Expansion & Inverse FF-EE ──
  const [scaleLevel, setScaleLevel] = useState(2);
  const [scalingBusy, setScalingBusy] = useState(false);
  const [headlineSummary, setHeadlineSummary] = useState(
    'Streamlined multi-scale synthesis connecting Drive READMEs, modular AICards, and Inverse FF-EE spectral reconstruction.'
  );
  const [inverseFfeeNote, setInverseFfeeNote] = useState(
    'Each section projects a distinct Euler harmonic so the 3D Enclave Arena reconstructs structural flow without data loss.'
  );
  const [sections, setSections] = useState<SqrtScaledSection[]>(DEFAULT_SECTIONS);
  const [compilingProject, setCompilingProject] = useState(false);
  const [architectureOverview, setArchitectureOverview] = useState(
    'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet unifies README-first 3TB+ Google Drive discovery, persistent Firestore & Google Docs memory, modular AICard automation chains, 16→12 bitwise Odia/Burmese 4th-Prism QR vaults, and active-device relayd audio-ducking alerts.'
  );
  const [compiledModules, setCompiledModules] = useState<CompiledRepoFile[]>([]);

  // ── Tab 4: 4th-Prism Orbs & QR Vault ──
  const [prismCanvasMode, setPrismCanvasMode] = useState<'canvas' | 'html4'>('canvas');
  const [newOrbLabel, setNewOrbLabel] = useState('');
  const [newOrbText, setNewOrbText] = useState('');
  const [selectedOrbId, setSelectedOrbId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const prismCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // ── Tab 5: Adaptive Accessible Avatar, Gemini TTS & .webm Video Recorder ──
  const [activePresenterMode, setActivePresenterMode] = useState<
    'lifelike_avatar' | 'prism_orbital' | 'accessible_captions'
  >('lifelike_avatar');
  const [avatarPortraitChoice, setAvatarPortraitChoice] = useState<'gemgem' | 'gaia'>('gemgem');
  const [avatarImgFailed, setAvatarImgFailed] = useState(false);
  const [decisionRationale, setDecisionRationale] = useState(
    'Auto-learning enabled: click "Let Model Decide" to score your presentation style with gemini-decision-1.'
  );
  const [decidingStyle, setDecidingStyle] = useState(false);
  const [narrationScript, setNarrationScript] = useState(DEFAULT_NARRATION);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsAudioBase64, setTtsAudioBase64] = useState<string | null>(null);
  const [isPlayingNarration, setIsPlayingNarration] = useState(false);
  const [activeCaptionIndex, setActiveCaptionIndex] = useState(0);
  const [recordingVideo, setRecordingVideo] = useState(false);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const loadedPortraitImgRef = useRef<HTMLImageElement | null>(null);

  // ── Tab 6: Pages / Sites / Cron & relayd Active-Device Audio-Ducking Mesh ──
  const [selectedBundlePath, setSelectedBundlePath] = useState('README.md');
  const [meshConnected, setMeshConnected] = useState(false);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState('Chromebook-Studio');
  const [deviceRole, setDeviceRole] = useState<'chromebook' | 'phone' | 'desktop' | 'tablet'>(
    'chromebook'
  );
  const [devicePriority, setDevicePriority] = useState(90);
  const [audioDuckGain, setAudioDuckGain] = useState(0.18);
  const [meshDevices, setMeshDevices] = useState<RelayMeshDevice[]>([]);
  const [alertMessage, setAlertMessage] = useState(
    'GaiaSSoul pipeline sync complete. New README memory and 4th-Prism QR orb ready.'
  );
  const [alertSeverity, setAlertSeverity] = useState<'info' | 'priority' | 'sos'>('priority');
  const [alertLogs, setAlertLogs] = useState<RelayAlertLog[]>([]);
  const [ambientPlaying, setAmbientPlaying] = useState(false);
  const [isDuckingNow, setIsDuckingNow] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookAssistant, setWebhookAssistant] = useState('Amazon Echo / Alexa');
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [gmailFallbackTo, setGmailFallbackTo] = useState(authUser?.email || '');
  const wsRef = useRef<WebSocket | null>(null);
  const ambientCtxRef = useRef<AudioContext | null>(null);
  const ambientGainRef = useRef<GainNode | null>(null);
  const ambientOscRef = useRef<OscillatorNode | null>(null);

  // Keep default email synchronized when user logs in
  useEffect(() => {
    if (authUser?.email && !gmailFallbackTo) {
      setGmailFallbackTo(authUser.email);
    }
  }, [authUser?.email, gmailFallbackTo]);

  // ── Initialize Firestore Connection Check & Hydrate Persistent User Data ──
  useEffect(() => {
    let active = true;
    void testGaiaFirestoreConnection().then((res) => {
      if (active) setFirestoreReady(res.ok);
    });
    return () => {
      active = false;
    };
  }, []);

  const hydrateFromFirestore = async (uid: string) => {
    setSyncingFirestore(true);
    try {
      const [mems, cards, loadedOrbs, prof, secrets] = await Promise.all([
        listGaiaMemories(uid),
        listGaiaAiCards(uid),
        listGaiaOrbs(uid),
        loadGaiaPresenterProfile(uid),
        listGaiaSecrets(uid),
      ]);
      setMemories(mems);
      setVaultSecretsCount(secrets.length);
      setAiCards(
        cards.length > 0
          ? cards
          : DEFAULT_SAMPLE_CARDS.map((c) => ({
              ...c,
              ownerId: uid,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }))
      );
      if (loadedOrbs.length > 0) {
        setOrbs(loadedOrbs);
        setSelectedOrbId((prev) => prev || loadedOrbs[0].id);
      } else {
        const seedOrb = encodeTextToPrismOrb({
          label: 'GaiaSSoul Root Anchor',
          content: projectTitle,
          scaleLevel: 2,
          estimatedSizeMb: 420,
        });
        const initial: GaiaOrbRecord = {
          ...seedOrb,
          ownerId: uid,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        setOrbs([initial]);
        setSelectedOrbId(initial.id);
      }
      setPresenterProfile(prof);
      setAudioDuckGain(prof.audioDuckGain || 0.2);
      if (prof.preferredMode !== 'auto') {
        setActivePresenterMode(prof.preferredMode);
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync GaiaSSoul Firestore data.',
      });
    } finally {
      setSyncingFirestore(false);
    }
  };

  useEffect(() => {
    if (authUser?.uid) {
      void hydrateFromFirestore(authUser.uid);
    } else {
      // Populate local preview cards & root prism orb cleanly before sign-in
      const now = new Date().toISOString();
      setAiCards(
        DEFAULT_SAMPLE_CARDS.map((c) => ({
          ...c,
          ownerId: 'local-preview',
          createdAt: now,
          updatedAt: now,
        }))
      );
      const seedOrb = encodeTextToPrismOrb({
        label: 'GaiaSSoul Root Anchor',
        content: 'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet',
        scaleLevel: 2,
        estimatedSizeMb: 420,
      });
      setOrbs([{ ...seedOrb, ownerId: 'local-preview', createdAt: now, updatedAt: now }]);
      setSelectedOrbId(seedOrb.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.uid]);

  // ── Derived Spectral & Repository Structures ──
  const spectrum = useMemo(() => computeInverseFfeeSpectrum(sections, 64), [sections]);

  const totalShardGb = useMemo(
    () => Number(orbs.reduce((acc, o) => acc + Number(o.shardSlotGb || 0), 0).toFixed(2)),
    [orbs]
  );

  const selectedOrb = useMemo(
    () => orbs.find((o) => o.id === selectedOrbId) ?? orbs[0] ?? null,
    [orbs, selectedOrbId]
  );

  const repoBundleFiles = useMemo(
    () =>
      buildGaiaRepositoryBundle({
        projectTitle,
        architectureOverview,
        narrationScript,
        memories,
        cards: aiCards,
        orbs,
        sections,
        compiledModules,
      }),
    [
      projectTitle,
      architectureOverview,
      narrationScript,
      memories,
      aiCards,
      orbs,
      sections,
      compiledModules,
    ]
  );

  const captionSentences = useMemo(
    () =>
      narrationScript
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [narrationScript]
  );

  // ── Generate Real Scannable QR Code for Selected Orb ──
  useEffect(() => {
    if (!selectedOrb) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(selectedOrb.qrPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOrb]);

  // ── Animate 4th-Prism Orbital Canvas (Tab 4) ──
  useEffect(() => {
    if (subTab !== 'prism' || prismCanvasMode !== 'canvas') return;
    const canvas = prismCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const render = () => {
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;

      ctx.fillStyle = '#050A14';
      ctx.fillRect(0, 0, w, h);

      // Draw 4th-prism quadrant axes & concentric orbital rings
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.lineWidth = 1;
      for (let r = 44; r <= 148; r += 34) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.beginPath();
      ctx.moveTo(cx - 190, cy);
      ctx.lineTo(cx + 190, cy);
      ctx.moveTo(cx, cy - 150);
      ctx.lineTo(cx, cy + 150);
      ctx.stroke();

      // Core 4th-prism diamond
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tick * 0.2);
      ctx.strokeStyle = 'rgba(20, 184, 166, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(24, 0);
      ctx.lineTo(0, 24);
      ctx.lineTo(-24, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // Draw each orb with additive HSL prism halo + Odia / Burmese glyphs
      orbs.forEach((orb, idx) => {
        const angle = tick * (0.28 + (idx % 3) * 0.1) + (idx * Math.PI * 2) / Math.max(1, orbs.length);
        const rx = 86 + (idx % 3) * 48;
        const ry = 54 + (idx % 2) * 38;
        const ox = cx + Math.cos(angle) * rx;
        const oy = cy + Math.sin(angle) * ry;
        const isSel = selectedOrb?.id === orb.id;

        // Orbit tether line
        ctx.strokeStyle = `hsla(${orb.hue}, ${orb.saturation}%, ${orb.lightness}%, ${isSel ? 0.55 : 0.2})`;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ox, oy);
        ctx.stroke();

        // Additive glow halo
        const grad = ctx.createRadialGradient(ox, oy, 2, ox, oy, isSel ? 28 : 20);
        grad.addColorStop(0, `hsla(${orb.hue}, ${orb.saturation}%, ${Math.min(82, orb.lightness + 18)}%, 0.95)`);
        grad.addColorStop(1, `hsla(${orb.hue}, ${orb.saturation}%, ${orb.lightness}%, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(ox, oy, isSel ? 28 : 20, 0, Math.PI * 2);
        ctx.fill();

        // Solid orb body
        ctx.fillStyle = `hsl(${orb.hue}, ${orb.saturation}%, ${orb.lightness}%)`;
        ctx.beginPath();
        ctx.arc(ox, oy, isSel ? 11 : 8, 0, Math.PI * 2);
        ctx.fill();

        if (isSel) {
          ctx.strokeStyle = '#f8fafc';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ox, oy, 15, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = '#f8fafc';
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`${orb.odiaGlyphs.slice(0, 3)} ${orb.burmeseGlyphs.slice(0, 3)}`, ox + 16, oy - 2);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`${orb.bitmask12} · ${orb.label.slice(0, 18)}`, ox + 16, oy + 12);
      });

      tick += 0.016;
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [subTab, prismCanvasMode, orbs, selectedOrb?.id]);

  // ── Preload Portrait Image onto Offscreen Image Ref for Canvas Video Stage ──
  useEffect(() => {
    setAvatarImgFailed(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = avatarPortraitChoice === 'gemgem' ? gemgemAvatarImg : gaiaPresenterImg;
    img.onload = () => {
      loadedPortraitImgRef.current = img;
    };
    img.onerror = () => {
      loadedPortraitImgRef.current = null;
      setAvatarImgFailed(true);
    };
  }, [avatarPortraitChoice]);

  // ── Animate Adaptive Presenter & Video Stage Canvas (Tab 5) ──
  useEffect(() => {
    if (subTab !== 'avatar') return;
    const canvas = stageCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const drawStage = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#050A14';
      ctx.fillRect(0, 0, w, h);

      // Subtle architectural header strip
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, 40);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('GAIASSOUL STUDIO · ADAPTIVE PRESENTER STAGE', 18, 24);
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      ctx.fillText(activePresenterMode.replace('_', ' ').toUpperCase(), w - 18, 24);
      ctx.textAlign = 'left';

      const activeCaption =
        captionSentences[activeCaptionIndex % Math.max(1, captionSentences.length)] ||
        narrationScript.slice(0, 160);

      if (activePresenterMode === 'lifelike_avatar') {
        const img = loadedPortraitImgRef.current;
        const cx = 175;
        const cy = 175;
        const radius = 92;
        const pulse = isPlayingNarration || recordingVideo ? Math.sin(tick * 6) * 5 : Math.sin(tick * 1.5) * 1.5;

        // Speaking harmonic ring
        ctx.strokeStyle = isPlayingNarration || recordingVideo ? '#14b8a6' : '#334155';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, radius + 10 + pulse, 0, Math.PI * 2);
        ctx.stroke();

        // Circular portrait crop
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.clip();
        if (img && !avatarImgFailed) {
          ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
        } else {
          ctx.fillStyle = '#1e293b';
          ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
          ctx.fillStyle = '#f8fafc';
          ctx.font = 'bold 34px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('GG', cx, cy + 12);
          ctx.textAlign = 'left';
        }
        ctx.restore();

        // Right-side title & live waveform bars
        ctx.fillStyle = '#f8fafc';
        ctx.font = '600 18px sans-serif';
        ctx.fillText(projectTitle.slice(0, 42), 305, 118);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '13px sans-serif';
        ctx.fillText(
          `Voice: ${presenterProfile.voiceName} · Pacing: ${presenterProfile.pacing} · Captions: ${presenterProfile.captionDensity}`,
          305,
          144
        );

        // Minimal voice activity bars
        for (let b = 0; b < 24; b++) {
          const amp =
            isPlayingNarration || recordingVideo
              ? 8 + Math.abs(Math.sin(tick * 5 + b * 0.6)) * 34
              : 6 + Math.abs(Math.sin(tick + b * 0.4)) * 6;
          ctx.fillStyle = b % 2 === 0 ? '#14b8a6' : '#38bdf8';
          ctx.fillRect(305 + b * 14, 212 - amp / 2, 8, amp);
        }
      } else if (activePresenterMode === 'prism_orbital') {
        const cx = w / 2;
        const cy = 170;
        for (let r = 36; r <= 110; r += 36) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        orbs.slice(0, 6).forEach((orb, idx) => {
          const angle = tick * 0.6 + (idx * Math.PI * 2) / Math.max(1, Math.min(6, orbs.length));
          const x = cx + Math.cos(angle) * (76 + (idx % 2) * 34);
          const y = cy + Math.sin(angle) * (46 + (idx % 2) * 26);
          ctx.fillStyle = `hsl(${orb.hue}, ${orb.saturation}%, ${orb.lightness}%)`;
          ctx.beginPath();
          ctx.arc(x, y, 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#f8fafc';
          ctx.font = '12px ui-monospace, monospace';
          ctx.fillText(`${orb.odiaGlyphs.slice(0, 2)} ${orb.burmeseGlyphs.slice(0, 2)} ${orb.bitmask12}`, x + 16, y + 4);
        });
      } else {
        // High-Contrast Accessible Captions Mode
        ctx.fillStyle = '#020617';
        ctx.fillRect(24, 58, w - 48, 200);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.strokeRect(24, 58, w - 48, 200);
        ctx.fillStyle = '#facc15';
        ctx.font = '700 13px ui-monospace, monospace';
        ctx.fillText('HIGH-CONTRAST ACCESSIBLE WALKTHROUGH', 42, 86);
        ctx.fillStyle = '#ffffff';
        ctx.font = '600 19px sans-serif';
        wrapCanvasText(ctx, activeCaption, 42, 126, w - 84, 28, 4);
      }

      // Synchronized WCAG-AA bottom caption bar
      ctx.fillStyle = 'rgba(2, 6, 23, 0.94)';
      ctx.fillRect(0, h - 82, w, 82);
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(0, h - 82);
      ctx.lineTo(w, h - 82);
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = '500 14px sans-serif';
      wrapCanvasText(ctx, activeCaption, 22, h - 54, w - 44, 22, 2);

      tick += 0.025;
      rafId = requestAnimationFrame(drawStage);
    };

    rafId = requestAnimationFrame(drawStage);
    return () => cancelAnimationFrame(rafId);
  }, [
    subTab,
    activePresenterMode,
    avatarImgFailed,
    isPlayingNarration,
    recordingVideo,
    projectTitle,
    presenterProfile.voiceName,
    presenterProfile.pacing,
    presenterProfile.captionDensity,
    orbs,
    captionSentences,
    activeCaptionIndex,
    narrationScript,
  ]);

  // Advance captions smoothly while audio plays
  useEffect(() => {
    if (!isPlayingNarration && !recordingVideo) return;
    if (captionSentences.length <= 1) return;
    const intervalMs = Math.max(2400, Math.round(22000 / captionSentences.length));
    const id = window.setInterval(() => {
      setActiveCaptionIndex((idx) => (idx + 1) % captionSentences.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isPlayingNarration, recordingVideo, captionSentences.length]);

  // Cleanup WebSocket & AudioContext on unmount
  useEffect(() => {
    return () => {
      wsRef.current?.close();
      try {
        ambientOscRef.current?.stop();
        void ambientCtxRef.current?.close();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  // ── Actions: Tab 1 (Drive Deep Dive, Firestore Memory & Google Docs Mirror) ──
  const handleScanDriveReadmeFirst = async () => {
    if (!accessToken) {
      setBanner({
        kind: 'error',
        text: 'Reconnect Google Workspace OAuth to deep-dive your Drive READMEs.',
      });
      return;
    }
    setDriveScanning(true);
    setBanner(null);
    try {
      const result = await scanDriveReadmeFirst(accessToken, {
        queryTerm: driveQuery,
        maxPages: 3,
        maxTextReads: 12,
        onProgress: (msg) => setDriveScanStatus(msg),
      });
      setDriveEntries(result.entries);
      setDriveStats({
        totalMetadata: result.totalMetadataScanned,
        readmes: result.readmeCount,
      });
      setDriveScanStatus(
        `Indexed ${result.entries.length} prioritized files (${result.readmeCount} README/Markdown) across ${result.totalMetadataScanned} metadata entries without downloading large binaries.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Drive README scan failed.';
      setBanner({
        kind: 'error',
        text:
          msg === 'AUTH_EXPIRED'
            ? 'Google Drive token expired. Click Reconnect Drive to continue.'
            : msg,
      });
    } finally {
      setDriveScanning(false);
    }
  };

  const handleSaveEntryToMemory = async (entry: DriveIndexedEntry) => {
    if (!authUser?.uid) {
      setBanner({ kind: 'error', text: 'Sign in with Google to persist GemGem memories in Firestore.' });
      return;
    }
    try {
      const saved = await saveGaiaMemory(authUser.uid, {
        id: `drive-${entry.id.slice(0, 24)}`,
        title: entry.name,
        sourceDriveId: entry.id,
        sourcePath: `drive/${entry.name}`,
        summary: entry.excerpt || `Indexed Drive item (${entry.mimeType}).`,
        scaleLevel,
        readmePriority: entry.isReadmePriority,
        tags: [entry.isReadmePriority ? 'readme' : 'manifest', 'drive-deep-dive'],
      });
      setMemories((prev) => [saved, ...prev.filter((m) => m.id !== saved.id)]);
      setBanner({ kind: 'success', text: `Saved "${saved.title}" to persistent Firestore memory.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save memory.' });
    }
  };

  const handleCreateManualMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser?.uid) {
      setBanner({ kind: 'error', text: 'Sign in with Google to store persistent memories in Firestore.' });
      return;
    }
    if (!newMemoryTitle.trim() || !newMemorySummary.trim()) return;
    try {
      const saved = await saveGaiaMemory(authUser.uid, {
        id: `mem-${Date.now().toString(36)}`,
        title: newMemoryTitle.trim(),
        sourcePath: newMemoryPath.trim() || 'conversation/gemgem-note.md',
        summary: newMemorySummary.trim(),
        scaleLevel,
        readmePriority: true,
        tags: ['gemgem-memory', 'conversation'],
      });
      setMemories((prev) => [saved, ...prev]);
      setNewMemoryTitle('');
      setNewMemorySummary('');
      setBanner({ kind: 'success', text: `Persisted "${saved.title}" to GemGem Firestore memory.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save memory.' });
    }
  };

  const handleDeleteMemory = async (memoryId: string) => {
    if (!authUser?.uid) return;
    try {
      await deleteGaiaMemory(authUser.uid, memoryId);
      setMemories((prev) => prev.filter((m) => m.id !== memoryId));
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to delete memory.' });
    }
  };

  const requestMirrorToGoogleDoc = () => {
    if (!accessToken) {
      setBanner({
        kind: 'error',
        text: 'Reconnect Google Workspace OAuth before writing to your Google Docs Memory Journal.',
      });
      return;
    }
    const docTitle = `GemGem Memory Journal — ${projectTitle.slice(0, 60)}`;
    setPendingConfirm({
      title: 'Mirror GemGem Memories to Google Docs?',
      description: `This will ${journalDocLink ? 'update' : 'create'} the Google Doc "${docTitle}" in your Google Drive using your authorized drive.file scope with ${memories.length} persistent memory record(s) and ${aiCards.length} AICards.`,
      confirmLabel: journalDocLink ? 'Update Google Doc Journal' : 'Create Google Doc Journal',
      onConfirm: async () => {
        const body = [
          `GEMGEM PERSISTENT MEMORY JOURNAL`,
          `Project: ${projectTitle}`,
          `Updated: ${new Date().toISOString()}`,
          '',
          '=== INDEXED MEMORIES ===',
          ...memories.map(
            (m, i) =>
              `\n[${i + 1}] ${m.title} (${m.sourcePath}, scale k=${m.scaleLevel})\n${m.summary}`
          ),
          '',
          '=== MODULAR AICARD PIPELINE ===',
          ...aiCards.map(
            (c) => `\n- ${c.name} [${c.moduleType} / ${c.triggerType}]: ${c.description}`
          ),
        ].join('\n');

        const result = await upsertGaiaMemoryGoogleDoc(
          accessToken,
          docTitle,
          body,
          journalDocLink?.id
        );
        setJournalDocLink({ id: result.id, name: result.name, url: result.webViewLink });
        setBanner({
          kind: 'success',
          text: `Mirrored GemGem Memory Journal to Google Doc "${result.name}".`,
        });
      },
    });
  };

  // ── Actions: Tab 2 (AICard Decomposer & Live Chain Runner) ──
  const handleDecomposeToAiCards = async () => {
    const sourceText =
      decomposeInput.trim() ||
      memories.map((m) => `# ${m.title}\n${m.summary}`).join('\n\n') ||
      artifacts
        .slice(0, 8)
        .map((a) => `${a.path}: ${a.excerptPreview || a.notes}`)
        .join('\n\n') ||
      architectureOverview;

    setDecomposing(true);
    setBanner(null);
    try {
      const data = await seededPostJson<{
        pipelineSummary?: string;
        cards?: Array<{
          id: string;
          name: string;
          moduleType: GaiaAiCardModuleType;
          description: string;
          snippet: string;
          inputs?: string;
          outputs?: string;
          triggerType: GaiaAiCardTriggerType;
          nextCardIds?: string[];
        }>;
      }>('/api/gaiassoul/decompose', {
        sourceTitle: decomposeTitle,
        sourceContent: sourceText,
        objective: decomposeObjective,
      });

      const now = new Date().toISOString();
      const incoming: GaiaAiCardRecord[] = (data.cards ?? []).map((c, idx) => ({
        id: c.id || `card-${idx + 1}`,
        ownerId: authUser?.uid || 'local-preview',
        name: c.name,
        moduleType: c.moduleType,
        description: c.description,
        snippet: c.snippet,
        inputs: c.inputs || '',
        outputs: c.outputs || '',
        triggerType: c.triggerType,
        nextCardIds: Array.isArray(c.nextCardIds) ? c.nextCardIds : [],
        createdAt: now,
        updatedAt: now,
      }));

      if (incoming.length > 0) {
        setAiCards(incoming);
        setSelectedCardId(incoming[0].id);
        if (authUser?.uid) {
          await Promise.all(incoming.map((card) => saveGaiaAiCard(authUser.uid, card)));
        }
        setBanner({
          kind: 'success',
          text: data.pipelineSummary || `Decomposed ${incoming.length} modular AICards.`,
        });
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'AICard decomposition failed.',
      });
    } finally {
      setDecomposing(false);
    }
  };

  const handleRunShortcutChain = () => {
    const trace: string[] = [];
    const visited = new Set<string>();
    const map = new Map(aiCards.map((c) => [c.id, c]));

    const visit = (card: GaiaAiCardRecord, step: number) => {
      if (visited.has(card.id)) return;
      visited.add(card.id);
      trace.push(
        `[STEP ${step}] ${card.name} (${card.moduleType.toUpperCase()} · trigger=${card.triggerType}) -> output: ${card.outputs || 'Structured payload ready'}`
      );
      for (const nextId of card.nextCardIds) {
        const nextCard = map.get(nextId);
        if (nextCard) visit(nextCard, step + 1);
      }
    };

    aiCards.forEach((c) => {
      if (!visited.has(c.id)) visit(c, trace.length + 1);
    });
    trace.push(`[DONE] Executed ${visited.size} chained AICard module(s) cleanly at ${new Date().toLocaleTimeString()}.`);
    setChainTrace(trace);
  };

  const handleSaveAiCard = async (card: GaiaAiCardRecord) => {
    if (!authUser?.uid) {
      setBanner({ kind: 'error', text: 'Sign in with Google to save AICards to Firestore.' });
      return;
    }
    try {
      const saved = await saveGaiaAiCard(authUser.uid, card);
      setAiCards((prev) => prev.map((c) => (c.id === card.id ? saved : c)));
      setBanner({ kind: 'success', text: `Saved AICard "${saved.name}" to Firestore.` });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to save AICard.' });
    }
  };

  const handleDeleteAiCard = async (cardId: string) => {
    setAiCards((prev) => prev.filter((c) => c.id !== cardId));
    if (authUser?.uid) {
      try {
        await deleteGaiaAiCard(authUser.uid, cardId);
      } catch {
        // Card may have been unsaved default card
      }
    }
  };

  // ── Actions: Tab 3 (√-Scale Compression/Expansion & Full Project Compiler) ──
  const handleRunSqrtScale = async (targetLevel: number) => {
    setScaleLevel(targetLevel);
    setScalingBusy(true);
    setBanner(null);
    try {
      const combinedContext = [
        `Project Title: ${projectTitle}`,
        memories.length > 0
          ? `Memories:\n${memories.slice(0, 8).map((m) => `- ${m.title}: ${m.summary.slice(0, 600)}`).join('\n')}`
          : '',
        aiCards.length > 0
          ? `AICards:\n${aiCards.map((c) => `- ${c.name} (${c.moduleType}): ${c.description}`).join('\n')}`
          : '',
        `Current Overview:\n${architectureOverview}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const data = await seededPostJson<{
        headlineSummary?: string;
        inverseFfeeSynthesis?: string;
        sections?: SqrtScaledSection[];
      }>('/api/gaiassoul/sqrt-scale', {
        projectTitle,
        baseContext: combinedContext,
        level: targetLevel,
      });

      if (data.headlineSummary) setHeadlineSummary(data.headlineSummary);
      if (data.inverseFfeeSynthesis) setInverseFfeeNote(data.inverseFfeeSynthesis);
      if (Array.isArray(data.sections) && data.sections.length > 0) {
        setSections(data.sections);
      }
      setBanner({
        kind: 'success',
        text: `Computed √-Scale Level k=${targetLevel} (${Math.pow(Math.SQRT2, targetLevel).toFixed(3)}×) with Inverse FF-EE section harmonics.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : '√-scale expansion failed.',
      });
    } finally {
      setScalingBusy(false);
    }
  };

  const handleCompileFullProject = async () => {
    setCompilingProject(true);
    setBanner(null);
    try {
      const data = await seededPostJson<{
        architectureOverview?: string;
        narrationScript?: string;
        modules?: CompiledRepoFile[];
      }>('/api/gaiassoul/compile-project', {
        projectTitle,
        memoriesSummary: memories.map((m) => `${m.title}: ${m.summary.slice(0, 350)}`).join('\n'),
        aiCardsSummary: aiCards.map((c) => `${c.name} [${c.moduleType}/${c.triggerType}]: ${c.description}`).join('\n'),
        sqrtSummary: sections.map((s) => `${s.heading}: ${s.compressedCore}`).join('\n'),
      });

      if (data.architectureOverview) setArchitectureOverview(data.architectureOverview);
      if (data.narrationScript) setNarrationScript(data.narrationScript);
      if (Array.isArray(data.modules)) setCompiledModules(data.modules);
      setBanner({
        kind: 'success',
        text: `Compiled "${projectTitle}" (${(data.modules ?? []).length} source modules + GitHub Pages HTML4/Canvas site + Cron workflow + narration script).`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Project compilation failed.',
      });
    } finally {
      setCompilingProject(false);
    }
  };

  const handleLaunchInArena = () => {
    const program = buildFfeeProgramFromGaiaSections(
      projectTitle,
      headlineSummary,
      sections,
      aiCards
    );
    onSendToArena({
      name: 'gaiassoul_inverse_ffee.json',
      medium: 'ffee',
      content: JSON.stringify(program, null, 2),
    });
  };

  // ── Actions: Tab 4 (4th-Prism Orbs & QR Vault) ──
  const handleCreatePrismOrb = async (label: string, content: string) => {
    if (!label.trim() || !content.trim()) return;
    const encoded = encodeTextToPrismOrb({
      label: label.trim(),
      content: content.trim(),
      scaleLevel,
    });
    const now = new Date().toISOString();
    const localRecord: GaiaOrbRecord = {
      ...encoded,
      ownerId: authUser?.uid || 'local-preview',
      createdAt: now,
      updatedAt: now,
    };

    try {
      const finalRecord = authUser?.uid ? await saveGaiaOrb(authUser.uid, encoded) : localRecord;
      setOrbs((prev) => [finalRecord, ...prev.filter((o) => o.id !== finalRecord.id)]);
      setSelectedOrbId(finalRecord.id);
      setNewOrbLabel('');
      setNewOrbText('');
      setBanner({
        kind: 'success',
        text: `Encoded 4th-Prism Orb "${finalRecord.label}" (${finalRecord.odiaGlyphs} / ${finalRecord.burmeseGlyphs}, mask ${finalRecord.bitmask12}).`,
      });
    } catch (err) {
      setBanner({ kind: 'error', text: err instanceof Error ? err.message : 'Could not save orb.' });
    }
  };

  const handleDeleteOrb = async (orbId: string) => {
    setOrbs((prev) => prev.filter((o) => o.id !== orbId));
    if (authUser?.uid) {
      try {
        await deleteGaiaOrb(authUser.uid, orbId);
      } catch {
        // Ignore if unsaved preview orb
      }
    }
  };

  // ── Actions: Tab 5 (Adaptive Presenter Style Learning, Gemini TTS & .webm Video Recorder) ──
  const persistProfileUpdate = async (next: GaiaPresenterProfile) => {
    setPresenterProfile(next);
    if (authUser?.uid) {
      try {
        await saveGaiaPresenterProfile(authUser.uid, next);
      } catch {
        // Keep UI responsive even if offline
      }
    }
  };

  const handleAskModelDecideStyle = async () => {
    setDecidingStyle(true);
    setBanner(null);
    try {
      const data = await seededPostJson<{
        recommendedMode: 'lifelike_avatar' | 'prism_orbital' | 'accessible_captions';
        rationale: string;
        model: string;
      }>('/api/gaiassoul/style-decide', {
        profile: presenterProfile,
        contentType: sections.length > 0 ? 'Inverse FF-EE & project walkthrough' : 'project onboarding',
        contentSummary: narrationScript.slice(0, 900),
      });
      setActivePresenterMode(data.recommendedMode);
      setDecisionRationale(`${data.rationale} (via ${data.model})`);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Adaptive presenter decision failed.',
      });
    } finally {
      setDecidingStyle(false);
    }
  };

  const handleSynthesizeTts = async (): Promise<string | null> => {
    setTtsBusy(true);
    setBanner(null);
    try {
      const data = await seededPostJson<{
        audioBase64: string;
        mimeType: string;
        voiceName: string;
      }>('/api/gaiassoul/tts-narrate', {
        script: narrationScript,
        voiceName: presenterProfile.voiceName,
        pacing: presenterProfile.pacing,
      });

      const url = `data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`;
      setTtsAudioBase64(data.audioBase64);
      setTtsAudioUrl(url);
      setBanner({
        kind: 'success',
        text: `Synthesized Gemini TTS voice (${data.voiceName}, WAV audio ready for playback & video recording).`,
      });
      return data.audioBase64;
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Gemini TTS narration failed.',
      });
      return null;
    } finally {
      setTtsBusy(false);
    }
  };

  const recordStyleSessionUsage = async (
    mode: 'lifelike_avatar' | 'prism_orbital' | 'accessible_captions'
  ) => {
    const next: GaiaPresenterProfile = {
      ...presenterProfile,
      avatarSessionsCount:
        presenterProfile.avatarSessionsCount + (mode === 'lifelike_avatar' ? 1 : 0),
      prismSessionsCount: presenterProfile.prismSessionsCount + (mode === 'prism_orbital' ? 1 : 0),
      captionSessionsCount:
        presenterProfile.captionSessionsCount + (mode === 'accessible_captions' ? 1 : 0),
    };
    await persistProfileUpdate(next);
  };

  const handleRecordWebmWalkthrough = async () => {
    const canvas = stageCanvasRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined') {
      setBanner({
        kind: 'error',
        text: 'This browser does not support canvas MediaRecorder video capture.',
      });
      return;
    }

    setRecordingVideo(true);
    setRecordedVideoUrl(null);
    setActiveCaptionIndex(0);

    try {
      // Ensure we have real Gemini TTS WAV audio to mux into the video
      const base64Audio = ttsAudioBase64 || (await handleSynthesizeTts());
      const videoStream = canvas.captureStream(24);
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

      let muxCtx: AudioContext | null = null;
      let durationMs = 8000;

      if (base64Audio) {
        const binary = atob(base64Audio);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

        muxCtx = new AudioContext();
        const audioBuffer = await muxCtx.decodeAudioData(bytes.buffer.slice(0));
        durationMs = Math.min(45000, Math.max(4000, Math.round(audioBuffer.duration * 1000) + 400));

        const src = muxCtx.createBufferSource();
        src.buffer = audioBuffer;
        const dest = muxCtx.createMediaStreamDestination();
        src.connect(dest);
        src.connect(muxCtx.destination);
        tracks.push(...dest.stream.getAudioTracks());
        src.start();
      }

      const combinedStream = new MediaStream(tracks);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const recorder = new MediaRecorder(combinedStream, { mimeType });
      const chunks: Blob[] = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });

      recorder.start(250);
      await new Promise((resolve) => window.setTimeout(resolve, durationMs));
      if (recorder.state !== 'inactive') recorder.stop();
      const videoBlob = await donePromise;

      if (muxCtx) {
        await muxCtx.close().catch(() => {});
      }

      const url = URL.createObjectURL(videoBlob);
      setRecordedVideoUrl(url);
      await recordStyleSessionUsage(activePresenterMode);
      setBanner({
        kind: 'success',
        text: `Recorded ${(videoBlob.size / 1024).toFixed(0)} KB .webm walkthrough video with synchronized captions and learned your session preference.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Walkthrough video recording failed.',
      });
    } finally {
      setRecordingVideo(false);
    }
  };

  // ── Actions: Tab 6 (relayd Active-Device Audio-Ducking Mesh, Webhooks & Workspace Fallbacks) ──
  const triggerLocalAudioDuck = (message: string, targetGain: number) => {
    setIsDuckingNow(true);
    try {
      const ctx = ambientCtxRef.current || new AudioContext();
      ambientCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      // Smoothly duck active ambient bed if running
      if (ambientGainRef.current) {
        const g = ambientGainRef.current.gain;
        g.cancelScheduledValues(ctx.currentTime);
        g.setValueAtTime(Math.max(0.05, g.value), ctx.currentTime);
        g.exponentialRampToValueAtTime(Math.max(0.05, targetGain * 0.25), ctx.currentTime + 0.16);
      }

      // Crisp two-tone relayd notification chime
      const chimeOsc = ctx.createOscillator();
      const chimeGain = ctx.createGain();
      chimeOsc.type = 'sine';
      chimeOsc.frequency.setValueAtTime(587.33, ctx.currentTime);
      chimeOsc.frequency.setValueAtTime(880, ctx.currentTime + 0.14);
      chimeGain.gain.setValueAtTime(0.18, ctx.currentTime);
      chimeGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      chimeOsc.connect(chimeGain);
      chimeGain.connect(ctx.destination);
      chimeOsc.start();
      chimeOsc.stop(ctx.currentTime + 0.46);

      // Voice announcement via browser speechSynthesis (non-blocking)
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(message);
        utter.rate = 1.02;
        utter.onend = () => {
          if (ambientGainRef.current && ambientCtxRef.current) {
            ambientGainRef.current.gain.exponentialRampToValueAtTime(
              0.22,
              ambientCtxRef.current.currentTime + 0.35
            );
          }
          setIsDuckingNow(false);
        };
        window.speechSynthesis.speak(utter);
      } else {
        globalThis.setTimeout(() => {
          if (ambientGainRef.current && ambientCtxRef.current) {
            ambientGainRef.current.gain.exponentialRampToValueAtTime(
              0.22,
              ambientCtxRef.current.currentTime + 0.35
            );
          }
          setIsDuckingNow(false);
        }, 2200);
      }
    } catch {
      setIsDuckingNow(false);
    }
  };

  const toggleAmbientTestAudio = () => {
    if (ambientPlaying) {
      try {
        ambientOscRef.current?.stop();
      } catch {
        // ignore
      }
      ambientOscRef.current = null;
      ambientGainRef.current = null;
      setAmbientPlaying(false);
      return;
    }

    const ctx = ambientCtxRef.current || new AudioContext();
    ambientCtxRef.current = ctx;
    if (ctx.state === 'suspended') void ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, ctx.currentTime);
    gain.gain.setValueAtTime(0.22, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    ambientOscRef.current = osc;
    ambientGainRef.current = gain;
    setAmbientPlaying(true);
  };

  const handleConnectRelayMesh = async () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.close();
      setMeshConnected(false);
      return;
    }

    const idToken = await getFirebaseIdToken();
    if (!idToken) {
      setBanner({ kind: 'error', text: 'Sign in with Google first to join the authenticated relayd mesh.' });
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const nick = encodeURIComponent(deviceName.slice(0, 24));
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/gateway?token=${encodeURIComponent(idToken)}&nick=${nick}`);
    wsRef.current = ws;

    ws.onopen = () => {
      setMeshConnected(true);
      ws.send(
        JSON.stringify({
          type: 'relayd:register',
          deviceName,
          deviceRole,
          priority: devicePriority,
          audioDuckEnabled: true,
        })
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === 'gateway:welcome' && typeof msg.peerId === 'string') {
          setMyPeerId(msg.peerId);
        } else if (msg.type === 'relayd:devices' && Array.isArray(msg.devices)) {
          setMeshDevices(msg.devices as RelayMeshDevice[]);
        } else if (msg.type === 'relayd:alert') {
          const entry: RelayAlertLog = {
            alertId: String(msg.alertId || Date.now()),
            fromDevice: String(msg.fromDevice || 'mesh'),
            primaryTargetName: String(msg.primaryTargetName || 'active-device'),
            isPrimaryTarget: Boolean(msg.isPrimaryTarget),
            severity: (msg.severity as RelayAlertLog['severity']) || 'info',
            duckGain: Number(msg.duckGain ?? 0.2),
            message: String(msg.message || ''),
            timestamp: String(msg.timestamp || new Date().toISOString()),
          };
          setAlertLogs((prev) => [entry, ...prev].slice(0, 20));
          if (entry.isPrimaryTarget) {
            triggerLocalAudioDuck(entry.message, entry.duckGain);
          }
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onclose = () => {
      setMeshConnected(false);
      setMyPeerId(null);
    };
  };

  const handleDispatchMeshAlert = () => {
    if (!alertMessage.trim()) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'relayd:alert',
          message: alertMessage.trim(),
          severity: alertSeverity,
          duckGain: audioDuckGain,
        })
      );
      void persistProfileUpdate({
        ...presenterProfile,
        audioDuckGain,
        preferredDeviceRole: deviceRole,
      });
    } else {
      // Allow local device preview even before connecting multiple peers
      triggerLocalAudioDuck(alertMessage.trim(), audioDuckGain);
      setAlertLogs((prev) => [
        {
          alertId: `local-${Date.now()}`,
          fromDevice: deviceName,
          primaryTargetName: `${deviceName} (local)`,
          isPrimaryTarget: true,
          severity: alertSeverity,
          duckGain: audioDuckGain,
          message: alertMessage.trim(),
          timestamp: new Date().toISOString(),
        },
        ...prev,
      ]);
    }
  };

  const handleSendAssistantWebhook = async () => {
    if (!webhookUrl.trim()) return;
    const idToken = await getFirebaseIdToken();
    if (!idToken) {
      setBanner({ kind: 'error', text: 'Sign in with Google to dispatch Echo/Alexa/Google Home webhooks.' });
      return;
    }
    setWebhookBusy(true);
    try {
      const res = await fetch('/api/gaiassoul/relayd-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          targetAssistant: webhookAssistant,
          message: alertMessage.trim(),
          severity: alertSeverity,
        }),
      });
      const json = (await res.json()) as { detail?: string; error?: string };
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setBanner({ kind: 'success', text: json.detail || 'Assistant webhook dispatched.' });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Assistant webhook dispatch failed.',
      });
    } finally {
      setWebhookBusy(false);
    }
  };

  const requestGmailFallbackDraft = () => {
    if (!accessToken) {
      setBanner({ kind: 'error', text: 'Reconnect Google Workspace OAuth to create a Gmail fallback draft.' });
      return;
    }
    const targetEmail = gmailFallbackTo.trim() || authUser?.email || '';
    if (!targetEmail) {
      setBanner({ kind: 'error', text: 'Enter a recipient email for the fallback draft.' });
      return;
    }
    setPendingConfirm({
      title: 'Create Gmail Fallback Alert Draft?',
      description: `Creates a Gmail draft addressed to ${targetEmail} with subject "[GaiaSSoul ${alertSeverity.toUpperCase()}] ${projectTitle.slice(0, 40)}". Nothing is sent automatically until you review it in Gmail.`,
      confirmLabel: 'Create Gmail Draft',
      onConfirm: async () => {
        await createGmailDraft(
          accessToken,
          targetEmail,
          `[GaiaSSoul ${alertSeverity.toUpperCase()}] ${projectTitle.slice(0, 48)}`,
          `${alertMessage}\n\nShard Footprint: ${totalShardGb}/20 GB across ${orbs.length} 4th-Prism Orbs.\nAICards Active: ${aiCards.length}`
        );
        setBanner({ kind: 'success', text: `Created Gmail fallback draft for ${targetEmail}.` });
      },
    });
  };

  const requestMeetFallbackRoom = () => {
    if (!accessToken) {
      setBanner({ kind: 'error', text: 'Reconnect Google Workspace OAuth to create a Google Meet escalation room.' });
      return;
    }
    setPendingConfirm({
      title: 'Create Google Meet Escalation Space?',
      description:
        'Creates a new Google Meet space via your authorized meetings.space.created scope so you can escalate a face-to-face walkthrough or alert.',
      confirmLabel: 'Create Meet Space',
      onConfirm: async () => {
        const space = await createGoogleMeetSpace(accessToken);
        setBanner({
          kind: 'success',
          text: `Google Meet space created: ${space.meetingUri || space.meetingCode}`,
        });
      },
    });
  };

  const selectedBundleFile =
    repoBundleFiles.find((f) => f.path === selectedBundlePath) ?? repoBundleFiles[0];

  const tabs: Array<{ id: GaiaSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'memory', label: 'Drive & Memory', icon: FolderSearch },
    { id: 'aicards', label: 'AICard Chains', icon: Workflow },
    { id: 'sqrt', label: '√-Scale & FF-EE', icon: Cpu },
    { id: 'prism', label: '4th-Prism & QR', icon: QrCode },
    { id: 'avatar', label: 'Avatar & Video', icon: Video },
    { id: 'publish', label: 'Pages & relayd', icon: Radio },
  ];

  return (
    <div className="p-6 max-w-[1440px] w-full mx-auto space-y-5">
      {/* ── Studio Header & Compact Metrics Strip ── */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 font-mono">
              GaiaSSoul Studio · GemGem Persistent Engine
            </p>
            <input
              type="text"
              value={projectTitle}
              onChange={(e) => setProjectTitle(e.target.value)}
              aria-label="GaiaSSoul project title"
              className="mt-1 w-full lg:w-[580px] text-lg font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-teal-600 focus:outline-none pb-0.5"
            />
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-600 font-mono tabular-nums">
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">Memories</span>
              <span className="text-sm font-semibold text-slate-900">{memories.length}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">AICards</span>
              <span className="text-sm font-semibold text-slate-900">{aiCards.length}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">√-Scale</span>
              <span className="text-sm font-semibold text-teal-700">
                k={scaleLevel} ({Math.pow(Math.SQRT2, scaleLevel).toFixed(2)}×)
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase tracking-wider text-slate-400">Shard Budget</span>
              <span className="text-sm font-semibold text-slate-900">{totalShardGb} / 20 GB</span>
            </div>
            {authUser ? (
              <button
                type="button"
                onClick={() => void hydrateFromFirestore(authUser.uid)}
                disabled={syncingFirestore}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-sans font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingFirestore ? 'animate-spin' : ''}`} />
                <span>{firestoreReady ? 'Sync Firestore' : 'Connect Firestore'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-sans font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <span>Sign In for Persistent Memory</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-navigation bar */}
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

      {/* Inline status banner */}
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

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 1: README-FIRST 3TB+ DRIVE DEEP DIVE & GEMGEM PERSISTENT MEMORY     */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'memory' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  README-First 3TB+ Google Drive Deep Dive
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scans READMEs, Markdown, Docs, and schemas via paginated metadata first—never bulk-downloading large binary archives.
                </p>
              </div>
              {!accessToken && (
                <button
                  type="button"
                  onClick={onReconnectDrive}
                  className="px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
                >
                  Reconnect Google Drive
                </button>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={driveQuery}
                onChange={(e) => setDriveQuery(e.target.value)}
                placeholder="Optional Drive filter (e.g., gaia, nexus, schema, README)..."
                className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
              />
              <button
                type="button"
                onClick={() => void handleScanDriveReadmeFirst()}
                disabled={driveScanning || !accessToken}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>{driveScanning ? 'Indexing Drive…' : 'Deep-Dive Drive READMEs'}</span>
              </button>
            </div>

            {driveScanStatus && (
              <p className="text-xs text-slate-600 font-mono bg-slate-50 border border-slate-200 px-3 py-2 rounded">
                {driveScanStatus}
                {driveStats.totalMetadata > 0 &&
                  ` · ${driveStats.readmes} README priority · ${driveStats.totalMetadata} metadata scanned`}
              </p>
            )}

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-[460px] overflow-y-auto">
              {driveEntries.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Run the README-first Drive scan above to index architecture files from your Google Drive, or record manual memories on the right.
                </div>
              ) : (
                driveEntries.map((entry) => (
                  <div key={entry.id} className="p-3.5 hover:bg-slate-50 space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {entry.isReadmePriority ? '[README] ' : ''}
                          {entry.name}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {entry.mimeType} · {(entry.sizeBytes / 1024).toFixed(1)} KB
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleSaveEntryToMemory(entry)}
                          className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded text-slate-700 hover:bg-white cursor-pointer"
                        >
                          Save Memory
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDecomposeTitle(entry.name);
                            setDecomposeInput(entry.excerpt || entry.name);
                            setSubTab('aicards');
                          }}
                          className="px-2.5 py-1 text-[11px] font-medium bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
                        >
                          To AICards
                        </button>
                      </div>
                    </div>
                    {entry.excerpt && (
                      <p className="text-[11px] text-slate-600 line-clamp-2 font-mono">
                        {entry.excerpt}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right column: GemGem Persistent Firestore Memory + Google Docs Journal Mirror */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  GemGem Persistent Memory Vault
                </h2>
                <p className="text-xs text-slate-500">
                  Stored permanently in Firestore with optional Google Docs Journal mirror.
                </p>
              </div>
              <button
                type="button"
                onClick={requestMirrorToGoogleDoc}
                disabled={!accessToken}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>Mirror to Doc</span>
              </button>
            </div>

            {journalDocLink && (
              <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 px-3 py-2 rounded flex items-center justify-between gap-2">
                <span className="truncate">Google Doc Journal: {journalDocLink.name}</span>
                <a
                  href={journalDocLink.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium underline shrink-0"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            <form onSubmit={(e) => void handleCreateManualMemory(e)} className="space-y-2.5 pt-1 border-t border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newMemoryTitle}
                  onChange={(e) => setNewMemoryTitle(e.target.value)}
                  placeholder="Memory title (e.g., Ethernet S.O.S Note)"
                  className="px-3 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
                />
                <input
                  type="text"
                  value={newMemoryPath}
                  onChange={(e) => setNewMemoryPath(e.target.value)}
                  placeholder="Source path"
                  className="px-3 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
                />
              </div>
              <textarea
                rows={3}
                value={newMemorySummary}
                onChange={(e) => setNewMemorySummary(e.target.value)}
                placeholder="Capture conversation insight, project context, or schema notes to retain permanently..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
              />
              <button
                type="submit"
                disabled={!authUser || !newMemoryTitle.trim() || !newMemorySummary.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Persist Memory to Firestore</span>
              </button>
            </form>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-[280px] overflow-y-auto">
              {memories.length === 0 ? (
                <p className="p-4 text-xs text-slate-500 text-center">
                  No Firestore memories saved yet. Index a Drive README or add a note above.
                </p>
              ) : (
                memories.map((mem) => (
                  <div key={mem.id} className="p-3 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{mem.title}</p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {mem.sourcePath} · k={mem.scaleLevel}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            void handleCreatePrismOrb(mem.title, mem.summary);
                            setSubTab('prism');
                          }}
                          title="Encode as 4th-Prism Orb"
                          className="p-1 text-slate-500 hover:text-teal-700 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMemory(mem.id)}
                          title="Delete memory"
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600 line-clamp-2">{mem.summary}</p>
                  </div>
                ))
              )}
            </div>

            {onOpenEnclaveVault && (
              <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-teal-700" />
                    <span>GemGem Encrypted Env & Secret Vault</span>
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {vaultSecretsCount} encrypted env var(s) persisted in Firestore
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenEnclaveVault}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-800 hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  Open Secret & Env Vault
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 2: AICARD SNIPPET CHAINS & TRIGGER-LINK WORKFLOW AUTOMATION         */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'aicards' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Decompose Code / Database into Modular AICards
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Paste any code structure, SQL schema, or dataset—or leave blank to synthesize directly from your indexed Drive memories.
              </p>
            </div>
            <input
              type="text"
              value={decomposeTitle}
              onChange={(e) => setDecomposeTitle(e.target.value)}
              placeholder="Module / project title"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
            />
            <textarea
              rows={6}
              value={decomposeInput}
              onChange={(e) => setDecomposeInput(e.target.value)}
              placeholder="Paste SQL DDL, JSON schema, TypeScript/Python module, or README context..."
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
            />
            <input
              type="text"
              value={decomposeObjective}
              onChange={(e) => setDecomposeObjective(e.target.value)}
              placeholder="Trigger pipeline objective"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleDecomposeToAiCards()}
                disabled={decomposing}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{decomposing ? 'Decomposing…' : 'Decompose into AICards'}</span>
              </button>
              <button
                type="button"
                onClick={handleRunShortcutChain}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Shortcut Chain</span>
              </button>
            </div>

            {chainTrace.length > 0 && (
              <div className="bg-slate-950 text-slate-100 rounded-md p-3 font-mono text-[11px] space-y-1 max-h-[200px] overflow-y-auto">
                {chainTrace.map((line, i) => (
                  <div key={i} className={line.startsWith('[DONE]') ? 'text-teal-400' : 'text-slate-200'}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Chained AICard Modules ({aiCards.length})
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                trigger → snippet → nextCardIds
              </span>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {aiCards.map((card, idx) => {
                const expanded = selectedCardId === card.id || (selectedCardId === null && idx === 0);
                return (
                  <div key={card.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedCardId(expanded ? '' : card.id)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono text-slate-400 tabular-nums">
                            0{idx + 1}
                          </span>
                          <span className="text-xs font-semibold text-slate-900">{card.name}</span>
                          <span className="text-[11px] font-mono uppercase text-teal-700">
                            {card.moduleType}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            trigger:{card.triggerType}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">{card.description}</p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleSaveAiCard(card)}
                          title="Save card to Firestore"
                          className="p-1.5 text-slate-500 hover:text-teal-700 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAiCard(card.id)}
                          title="Delete card"
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-600">
                          <div>IN: {card.inputs || 'Context stream'}</div>
                          <div>OUT: {card.outputs || 'Structured result'}</div>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500">
                          <Link2 className="w-3.5 h-3.5 text-teal-700" />
                          <span>Next trigger links: {card.nextCardIds.join(' → ') || 'Terminal node'}</span>
                        </div>
                        <textarea
                          rows={4}
                          value={card.snippet}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAiCards((prev) =>
                              prev.map((c) => (c.id === card.id ? { ...c, snippet: val } : c))
                            );
                          }}
                          className="w-full p-2.5 text-[11px] font-mono bg-slate-950 text-teal-300 rounded border border-slate-800 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 3: √-SCALED COMPRESSION/EXPANSION + INVERSE FF-EE COMPILER          */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'sqrt' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Recursive √-Scale Compression & Expansion + Inverse FF-EE Synthesis
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scale project summaries outward by (√2)^k (doubling length every 2 levels) with Inverse Fast Fourier Euler-Enhanced harmonics per section.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLaunchInArena}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>Open in 3D Enclave Arena</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCompileFullProject()}
                  disabled={compilingProject}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{compilingProject ? 'Compiling Project…' : 'Compile Full GaiaSSoul Repo'}</span>
                </button>
              </div>
            </div>

            {/* Interactive √2^k level selector */}
            <div className="flex flex-wrap items-center gap-2">
              {[0, 1, 2, 3, 4].map((lvl) => {
                const factor = Math.pow(Math.SQRT2, lvl).toFixed(3);
                const active = scaleLevel === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    disabled={scalingBusy}
                    onClick={() => void handleRunSqrtScale(lvl)}
                    className={`px-3.5 py-2 text-xs font-mono tabular-nums rounded-md border transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    k={lvl} · {factor}×
                  </button>
                );
              })}
              {scalingBusy && (
                <span className="text-xs text-teal-700 font-mono">
                  Synthesizing recursive expansion…
                </span>
              )}
            </div>

            {/* Inverse FF-EE Live Waveform Visualization */}
            <div className="bg-[#050A14] border border-slate-800 rounded-md p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="text-sky-400">
                  INVERSE FF-EE RECONSTRUCTED WAVEFORM · x[n] = (1/N) Σ A_k cos(2π f_k n/N + φ_k)
                </span>
                <span className="text-slate-300 tabular-nums">
                  Peak {spectrum.peakAmplitude} · Torque {spectrum.eulerTorque} rad · Coherence{' '}
                  {spectrum.spectralCoherence}
                </span>
              </div>
              <svg
                viewBox="0 0 640 120"
                className="w-full h-28"
                role="img"
                aria-label="Inverse FF-EE reconstructed spectral waveform"
              >
                <line x1="0" y1="60" x2="640" y2="60" stroke="#1e293b" strokeWidth="1" />
                <polyline
                  fill="none"
                  stroke="#14b8a6"
                  strokeWidth="2.2"
                  points={spectrum.samples
                    .map((val, idx) => {
                      const x = (idx / Math.max(1, spectrum.samples.length - 1)) * 640;
                      const norm = spectrum.peakAmplitude > 0 ? val / spectrum.peakAmplitude : 0;
                      const y = 60 - norm * 46;
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(' ')}
                />
              </svg>
              <p className="text-xs text-slate-300">{inverseFfeeNote}</p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Expanded Sections ({sections.length}) — {headlineSummary}
            </h3>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {sections.map((sec, idx) => (
                <div key={sec.id || idx} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-slate-900">{sec.heading}</h4>
                    <span className="text-[11px] font-mono tabular-nums text-teal-700">
                      f={sec.dominantFreq} · φ={Number(sec.phaseRad).toFixed(2)} rad · E=
                      {Number(sec.energy).toFixed(2)}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-slate-700">{sec.compressedCore}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">{sec.expandedBody}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Inverse FF-EE: {sec.inverseFourierNote}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 4: 16->12 BITWISE ODIA/BURMESE 4TH-PRISM ORBITAL CANVAS & QR VAULT  */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'prism' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  16→12 Bitwise Odia / Burmese 4th-Prism Orbital Canvas
                </h2>
                <p className="text-xs text-slate-500">
                  Deterministic overlapping 12-bit masks mapped to Odia (U+0B05–U+0B38) & Burmese (U+1000–U+1021) codepoints driving additive HSL orbits.
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrismCanvasMode('canvas')}
                  className={`px-3 py-1 text-xs font-medium rounded border cursor-pointer ${
                    prismCanvasMode === 'canvas'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'border-slate-300 text-slate-700'
                  }`}
                >
                  HTML5 Canvas
                </button>
                <button
                  type="button"
                  onClick={() => setPrismCanvasMode('html4')}
                  className={`px-3 py-1 text-xs font-medium rounded border cursor-pointer ${
                    prismCanvasMode === 'html4'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'border-slate-300 text-slate-700'
                  }`}
                >
                  HTML4 Table Fallback
                </button>
              </div>
            </div>

            {prismCanvasMode === 'canvas' ? (
              <canvas
                ref={prismCanvasRef}
                width={760}
                height={340}
                className="w-full h-[320px] rounded-md border border-slate-800 bg-[#050A14]"
              />
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-mono text-[11px]">
                    <tr>
                      <th className="px-3 py-2 border-b border-slate-200">Orb</th>
                      <th className="px-3 py-2 border-b border-slate-200">Odia</th>
                      <th className="px-3 py-2 border-b border-slate-200">Burmese</th>
                      <th className="px-3 py-2 border-b border-slate-200">12-Bit Mask</th>
                      <th className="px-3 py-2 border-b border-slate-200">HSL</th>
                      <th className="px-3 py-2 border-b border-slate-200">Shard GB</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                    {orbs.map((o) => (
                      <tr
                        key={o.id}
                        onClick={() => setSelectedOrbId(o.id)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-sans font-medium text-slate-900">{o.label}</td>
                        <td className="px-3 py-2">{o.odiaGlyphs}</td>
                        <td className="px-3 py-2">{o.burmeseGlyphs}</td>
                        <td className="px-3 py-2 text-teal-700">{o.bitmask12}</td>
                        <td className="px-3 py-2">
                          {o.hue}°, {o.saturation}%, {o.lightness}%
                        </td>
                        <td className="px-3 py-2">{o.shardSlotGb} GB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 20 GB Modular GitHub Shard Allocation Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-slate-600">Modular GitHub 20 GB Shard Allocation</span>
                <span className="font-semibold text-slate-900">
                  {totalShardGb} GB / 20.00 GB ({Math.min(100, (totalShardGb / 20) * 100).toFixed(1)}%)
                </span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-teal-600 transition-all"
                  style={{ width: `${Math.min(100, (totalShardGb / 20) * 100)}%` }}
                />
              </div>
            </div>

            {/* Encode New Orb Form */}
            <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                value={newOrbLabel}
                onChange={(e) => setNewOrbLabel(e.target.value)}
                placeholder="New orb label (e.g., S.O.S Ethernet Memory)"
                className="sm:col-span-4 px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
              />
              <input
                type="text"
                value={newOrbText}
                onChange={(e) => setNewOrbText(e.target.value)}
                placeholder="Memory or dataset summary to encode into 16→12 bitwise prism..."
                className="sm:col-span-5 px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600"
              />
              <button
                type="button"
                onClick={() => void handleCreatePrismOrb(newOrbLabel, newOrbText)}
                disabled={!newOrbLabel.trim() || !newOrbText.trim()}
                className="sm:col-span-3 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Encode Prism Orb
              </button>
            </div>
          </div>

          {/* Right column: Selected Orb Inspector & Scannable QR Code */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">4th-Prism QR Vault</h3>

            {selectedOrb ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-4 h-4 rounded-full shrink-0 border border-slate-300"
                      style={{
                        backgroundColor: `hsl(${selectedOrb.hue}, ${selectedOrb.saturation}%, ${selectedOrb.lightness}%)`,
                      }}
                    />
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {selectedOrb.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteOrb(selectedOrb.id)}
                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Delete orb"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-slate-50 border border-slate-200 p-3 rounded">
                  <div>
                    <span className="block text-[10px] text-slate-400">ODIA SCRIPT</span>
                    <span className="text-slate-900">{selectedOrb.odiaGlyphs}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">BURMESE SCRIPT</span>
                    <span className="text-slate-900">{selectedOrb.burmeseGlyphs}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">12-BIT MASK</span>
                    <span className="text-teal-700 font-semibold">{selectedOrb.bitmask12}</span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-400">HSL / SHARD</span>
                    <span className="text-slate-900">
                      {selectedOrb.hue}° · {selectedOrb.shardSlotGb} GB
                    </span>
                  </div>
                </div>

                {qrDataUrl && (
                  <div className="flex flex-col items-center gap-2 p-3 border border-slate-200 rounded-md bg-white">
                    <img
                      src={qrDataUrl}
                      alt={`QR manifest for ${selectedOrb.label}`}
                      className="w-44 h-44"
                    />
                    <a
                      href={qrDataUrl}
                      download={`${selectedOrb.id}.png`}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Scannable QR PNG</span>
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Select or encode an orb to inspect its QR manifest.</p>
            )}

            <div className="pt-2 border-t border-slate-200 space-y-1.5 max-h-[180px] overflow-y-auto">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Vault Orbs ({orbs.length})
              </p>
              {orbs.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setSelectedOrbId(o.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs flex items-center justify-between cursor-pointer ${
                    selectedOrb?.id === o.id
                      ? 'bg-slate-900 text-white'
                      : 'hover:bg-slate-100 text-slate-700'
                  }`}
                >
                  <span className="truncate">{o.label}</span>
                  <span className="font-mono text-[11px] opacity-80">{o.bitmask12}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 5: ADAPTIVE ACCESSIBLE AI AVATAR, GEMINI TTS & .WEBM VIDEO EXPLAINER */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'avatar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Adaptive Accessible Walkthrough Stage & Video Recorder
                </h2>
                <p className="text-xs text-slate-500">
                  Model learns your preferred presentation style per session in Firestore and synthesizes real Gemini TTS WAV narration into a downloadable .webm video.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleAskModelDecideStyle()}
                disabled={decidingStyle}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{decidingStyle ? 'Evaluating Style…' : 'Let Model Decide'}</span>
              </button>
            </div>

            <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 px-3 py-2 rounded">
              {decisionRationale}
            </p>

            {/* Live Stage Canvas (also captured directly for .webm export) */}
            <canvas
              ref={stageCanvasRef}
              width={720}
              height={360}
              className="w-full aspect-[2/1] rounded-md border border-slate-800 bg-[#050A14]"
            />

            {/* Controls bar */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSynthesizeTts()}
                disabled={ttsBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>{ttsBusy ? 'Synthesizing Voice…' : 'Synthesize Gemini TTS'}</span>
              </button>

              {ttsAudioUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const el = audioElRef.current;
                    if (!el) return;
                    if (isPlayingNarration) {
                      el.pause();
                      setIsPlayingNarration(false);
                    } else {
                      setActiveCaptionIndex(0);
                      void el.play();
                      setIsPlayingNarration(true);
                      void recordStyleSessionUsage(activePresenterMode);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  {isPlayingNarration ? (
                    <Square className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>{isPlayingNarration ? 'Stop Playback' : 'Play Synchronized Narration'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleRecordWebmWalkthrough()}
                disabled={recordingVideo || ttsBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                <Film className="w-3.5 h-3.5" />
                <span>{recordingVideo ? 'Recording .webm…' : 'Record .webm Video'}</span>
              </button>

              {recordedVideoUrl && (
                <a
                  href={recordedVideoUrl}
                  download="gaiassoul-walkthrough.webm"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .webm Video</span>
                </a>
              )}
            </div>

            {ttsAudioUrl && (
              <audio
                ref={audioElRef}
                src={ttsAudioUrl}
                onEnded={() => setIsPlayingNarration(false)}
                controls
                className="w-full h-9"
              />
            )}
          </div>

          {/* Right column: Learned Style Profile & Narration Script */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Learned Presenter Profile & Script
            </h3>

            {/* Portrait Switcher */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAvatarPortraitChoice('gemgem')}
                className={`p-2 border rounded-md flex items-center gap-2.5 text-left cursor-pointer ${
                  avatarPortraitChoice === 'gemgem'
                    ? 'border-teal-600 bg-teal-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <img
                  src={gemgemAvatarImg}
                  alt="GemGem Studio Presenter"
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">GemGem Host</p>
                  <p className="text-[11px] text-slate-500">Warm Studio</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAvatarPortraitChoice('gaia')}
                className={`p-2 border rounded-md flex items-center gap-2.5 text-left cursor-pointer ${
                  avatarPortraitChoice === 'gaia'
                    ? 'border-teal-600 bg-teal-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <img
                  src={gaiaPresenterImg}
                  alt="Gaia Nexus Presenter"
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-cover shrink-0 border border-slate-200"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 truncate">Gaia Host</p>
                  <p className="text-[11px] text-slate-500">Architecture Brief</p>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">Adaptive Mode</span>
                <select
                  value={presenterProfile.preferredMode}
                  onChange={(e) => {
                    const mode = e.target.value as GaiaPresenterMode;
                    if (mode !== 'auto') setActivePresenterMode(mode);
                    void persistProfileUpdate({ ...presenterProfile, preferredMode: mode });
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-xs"
                >
                  <option value="auto">Auto (Model Learns)</option>
                  <option value="lifelike_avatar">Lifelike Studio Avatar</option>
                  <option value="prism_orbital">4th-Prism Orbital</option>
                  <option value="accessible_captions">High-Contrast Captions</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">Gemini TTS Voice</span>
                <select
                  value={presenterProfile.voiceName}
                  onChange={(e) =>
                    void persistProfileUpdate({ ...presenterProfile, voiceName: e.target.value })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-xs"
                >
                  {['Kore', 'Aoede', 'Puck', 'Charon', 'Zephyr', 'Fenrir', 'Leda', 'Orus'].map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">Pacing</span>
                <select
                  value={presenterProfile.pacing}
                  onChange={(e) =>
                    void persistProfileUpdate({
                      ...presenterProfile,
                      pacing: e.target.value as GaiaPresenterProfile['pacing'],
                    })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-xs"
                >
                  <option value="calm">Calm (Accessible)</option>
                  <option value="balanced">Balanced</option>
                  <option value="rapid">Rapid Briefing</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">Caption Density</span>
                <select
                  value={presenterProfile.captionDensity}
                  onChange={(e) =>
                    void persistProfileUpdate({
                      ...presenterProfile,
                      captionDensity: e.target.value as GaiaPresenterProfile['captionDensity'],
                    })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-xs"
                >
                  <option value="concise">Concise</option>
                  <option value="standard">Standard</option>
                  <option value="detailed">Detailed</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center font-mono tabular-nums bg-slate-50 border border-slate-200 rounded p-2.5 text-xs">
              <div>
                <span className="block text-[10px] text-slate-400">AVATAR</span>
                <span className="font-semibold text-slate-900">
                  {presenterProfile.avatarSessionsCount}
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-slate-400">PRISM</span>
                <span className="font-semibold text-slate-900">
                  {presenterProfile.prismSessionsCount}
                </span>
              </div>
              <div>
                <span className="block text-[10px] text-slate-400">CAPTIONS</span>
                <span className="font-semibold text-slate-900">
                  {presenterProfile.captionSessionsCount}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-medium text-slate-600">
                Walkthrough Narration Script
              </span>
              <textarea
                rows={6}
                value={narrationScript}
                onChange={(e) => setNarrationScript(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-600 leading-relaxed"
              />
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* TAB 6: GITHUB PAGES / GOOGLE SITES / CRON & RELAYD AUDIO-DUCKING MESH   */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {subTab === 'publish' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: GitHub Pages, Google Sites & Cron Bundle */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  GitHub Pages (HTML4/Canvas), Google Sites & Cron Sync Bundle
                </h2>
                <p className="text-xs text-slate-500">
                  Export directly as a .zip archive, preview in Document Lab, or publish to GitHub via xjterm.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void downloadGaiaZipBundle(repoBundleFiles)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .zip</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const htmlFile = repoBundleFiles.find((f) => f.path === 'docs/index.html');
                    if (htmlFile) {
                      onOpenInLab({
                        title: 'docs/index.html',
                        mode: 'html',
                        content: htmlFile.content,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Preview Pages HTML</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const slug =
                      projectTitle
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, '')
                        .slice(0, 40) || 'gaiassoul-nexus';
                    onSendToXjterm(
                      slug,
                      repoBundleFiles.map((f) => ({
                        path: f.path,
                        language: f.language,
                        summary: f.purpose,
                        content: f.content,
                      }))
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>Push via xjterm</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2.5">
              {repoBundleFiles.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedBundlePath(f.path)}
                  className={`px-2.5 py-1 text-[11px] font-mono rounded cursor-pointer ${
                    selectedBundleFile?.path === f.path
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {f.path}
                </button>
              ))}
            </div>

            {selectedBundleFile && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{selectedBundleFile.purpose}</span>
                  <span className="font-mono">{selectedBundleFile.language}</span>
                </div>
                <pre className="p-3.5 bg-slate-950 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-[380px] overflow-y-auto leading-relaxed">
                  {selectedBundleFile.content}
                </pre>
              </div>
            )}
          </div>

          {/* Right: relayd Active-Device Audio-Ducking Mesh + Echo/Alexa/Google Home + Workspace Fallbacks */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  relayd Active-Device Audio-Ducking Mesh
                </h2>
                <p className="text-xs text-slate-500">
                  Routes alerts to your nearest active device (Chromebook, phone, desktop) and ducks Web Audio gain smoothly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleConnectRelayMesh()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer shrink-0 ${
                  meshConnected
                    ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>{meshConnected ? 'Mesh Online' : 'Join relayd Mesh'}</span>
              </button>
            </div>

            {/* Device Registration Settings */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="This device name"
                className="px-2.5 py-1.5 border border-slate-300 rounded-md"
              />
              <select
                value={deviceRole}
                onChange={(e) =>
                  setDeviceRole(e.target.value as 'chromebook' | 'phone' | 'desktop' | 'tablet')
                }
                className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="chromebook">Chromebook</option>
                <option value="phone">Phone</option>
                <option value="desktop">Desktop</option>
                <option value="tablet">Tablet</option>
              </select>
              <label className="space-y-0.5">
                <span className="text-[11px] font-mono text-slate-500">
                  Priority: {devicePriority}
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={devicePriority}
                  onChange={(e) => setDevicePriority(Number(e.target.value))}
                  className="w-full"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] font-mono text-slate-500">
                  Duck Gain: {Math.round(audioDuckGain * 100)}%
                </span>
                <input
                  type="range"
                  min={5}
                  max={80}
                  value={Math.round(audioDuckGain * 100)}
                  onChange={(e) => setAudioDuckGain(Number(e.target.value) / 100)}
                  className="w-full"
                />
              </label>
            </div>

            {/* Active Mesh Devices List */}
            {meshDevices.length > 0 && (
              <div className="border border-slate-200 rounded-md divide-y divide-slate-200 text-xs">
                {meshDevices.map((d, idx) => (
                  <div key={d.peerId} className="px-3 py-2 flex items-center justify-between">
                    <div>
                      <span className="font-medium text-slate-900">{d.deviceName}</span>
                      <span className="ml-2 text-[11px] font-mono text-slate-500">
                        {d.deviceRole}
                        {d.peerId === myPeerId ? ' (this device)' : ''}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-teal-700">
                      {idx === 0 ? 'NEAREST · ' : ''}P{d.priority}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Alert Message + Ducking Test */}
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">Audio-Duck Alert Payload</span>
                <select
                  value={alertSeverity}
                  onChange={(e) => setAlertSeverity(e.target.value as 'info' | 'priority' | 'sos')}
                  className="px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                >
                  <option value="info">INFO</option>
                  <option value="priority">PRIORITY</option>
                  <option value="sos">S.O.S</option>
                </select>
              </div>
              <textarea
                rows={2}
                value={alertMessage}
                onChange={(e) => setAlertMessage(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={toggleAmbientTestAudio}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-md cursor-pointer ${
                    ambientPlaying
                      ? 'border-teal-600 text-teal-800 bg-teal-50'
                      : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>{ambientPlaying ? 'Stop Test Audio Bed' : 'Start Test Audio Bed'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDispatchMeshAlert}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>{isDuckingNow ? 'Ducking Audio…' : 'Duck & Alert Nearest Device'}</span>
                </button>
              </div>
            </div>

            {/* Echo / Alexa / Google Home HTTPS Webhook */}
            <div className="space-y-2 pt-3 border-t border-slate-200">
              <span className="text-xs font-semibold text-slate-800">
                Echo / Alexa / Google Home Assistant Webhook (HTTPS)
              </span>
              <div className="flex gap-2">
                <select
                  value={webhookAssistant}
                  onChange={(e) => setWebhookAssistant(e.target.value)}
                  className="px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="Amazon Echo / Alexa">Echo / Alexa</option>
                  <option value="Google Home / Nest">Google Home</option>
                  <option value="Home Assistant Relay">Home Assistant</option>
                </select>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.example.com/relayd"
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  onClick={() => void handleSendAssistantWebhook()}
                  disabled={webhookBusy || !webhookUrl.trim()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </div>

            {/* Confirmation-Gated Gmail & Google Meet Escalation Fallbacks */}
            <div className="space-y-2 pt-3 border-t border-slate-200">
              <span className="text-xs font-semibold text-slate-800">
                Google Workspace Fallback Channels
              </span>
              <div className="flex flex-wrap gap-2">
                <input
                  type="email"
                  value={gmailFallbackTo}
                  onChange={(e) => setGmailFallbackTo(e.target.value)}
                  placeholder="Fallback email"
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <button
                  type="button"
                  onClick={requestGmailFallbackDraft}
                  disabled={!accessToken}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Gmail Draft</span>
                </button>
                <button
                  type="button"
                  onClick={requestMeetFallbackRoom}
                  disabled={!accessToken}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Meet Space</span>
                </button>
              </div>
            </div>

            {alertLogs.length > 0 && (
              <div className="border border-slate-200 rounded-md divide-y divide-slate-200 max-h-[140px] overflow-y-auto text-[11px] font-mono">
                {alertLogs.map((log) => (
                  <div key={log.alertId} className="px-3 py-2 space-y-0.5">
                    <div className="flex items-center justify-between text-slate-500">
                      <span>
                        [{log.severity.toUpperCase()}] → {log.primaryTargetName}
                      </span>
                      <span>duck {Math.round(log.duckGain * 100)}%</span>
                    </div>
                    <p className="text-slate-800 font-sans">{log.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Explicit Confirmation Modal for Google Docs / Gmail / Meet Writes ── */}
      {pendingConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gaia-confirm-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 id="gaia-confirm-title" className="text-sm font-semibold text-slate-900">
              {pendingConfirm.title}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">{pendingConfirm.description}</p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="px-3.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await pendingConfirm.onConfirm();
                    setPendingConfirm(null);
                  } catch (err) {
                    setBanner({
                      kind: 'error',
                      text: err instanceof Error ? err.message : 'Authorized Workspace action failed.',
                    });
                    setPendingConfirm(null);
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-medium bg-teal-700 text-white rounded-md hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
              >
                {confirmBusy ? 'Executing…' : pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
) {
  const words = text.split(/\s+/);
  let line = '';
  let linesDrawn = 0;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, y + linesDrawn * lineHeight);
      linesDrawn++;
      if (linesDrawn >= maxLines) return;
      line = words[i];
    } else {
      line = testLine;
    }
  }
  if (line && linesDrawn < maxLines) {
    ctx.fillText(line, x, y + linesDrawn * lineHeight);
  }
}
