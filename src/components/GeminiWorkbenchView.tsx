import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CheckCircle2,
  FileText,
  FileUp,
  Languages,
  Mic,
  MicOff,
  Radio,
  Scale,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  INITIAL_ZENITH_QUESTIONS,
  ZENITH_BRIDGE_ANCHOR,
} from '../data/forensicBaseline';
import { ScannedArtifact, SerializedAiSession } from '../types/forensics';
import { computeSha256Hex, redactSensitiveText } from '../utils/forensicScanner';

interface GeminiWorkbenchViewProps {
  artifacts: ScannedArtifact[];
  externalDecisionInput?: string | null;
  onAddSerializedSession: (session: SerializedAiSession) => void;
}

type LabSubTab = 'decisions' | 'docs' | 'search' | 'live';

interface DecisionAnswer {
  type: 'noul' | 'choice' | 'score';
  noul?: number;
  choice?: string;
  score?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
}

interface DocAnalysisResult {
  filename: string;
  mimeType: string;
  summary: string;
  keyPoints: string[];
  extractedEntities: string[];
  answer: string;
  evidenceNotes: string;
}

interface SearchMatch {
  id: string;
  title: string;
  subtitle: string;
  snippet: string;
  similarity: number;
}

const TRANSLATE_LANGUAGES = [
  { code: 'es', label: 'Spanish (es)' },
  { code: 'fr', label: 'French (fr)' },
  { code: 'de', label: 'German (de)' },
  { code: 'ja', label: 'Japanese (ja)' },
  { code: 'ko', label: 'Korean (ko)' },
  { code: 'zh', label: 'Mandarin (zh)' },
  { code: 'pt', label: 'Portuguese (pt)' },
  { code: 'it', label: 'Italian (it)' },
  { code: 'ar', label: 'Arabic (ar)' },
  { code: 'hi', label: 'Hindi (hi)' },
  { code: 'en', label: 'English (en)' },
];

const LIVE_VOICES = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];

function float32ToPcm16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(Math.floor(len / 2));
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function inferOfficeMime(file: File): string {
  if (file.type) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'csv':
      return 'text/csv';
    case 'md':
      return 'text/markdown';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'webm':
      return 'audio/webm';
    case 'm4a':
      return 'audio/mp4';
    default:
      return 'text/plain';
  }
}

export const GeminiWorkbenchView: React.FC<GeminiWorkbenchViewProps> = ({
  artifacts,
  externalDecisionInput,
  onAddSerializedSession,
}) => {
  const [subTab, setSubTab] = useState<LabSubTab>('decisions');

  // 1. Decisions API (`gemini-decision-1`)
  const [decisionPreset, setDecisionPreset] = useState<'forensic_triage' | 'enclave_policy'>(
    'forensic_triage'
  );
  const [decisionInput, setDecisionInput] = useState(
    `GAIA/NEXUS Memory Bridge reports 56 attributed records, append-only head ${ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256}, and ZENITH index with 62 source artifacts / 115 blocks (only 20 promoted). Recovery archive SHA-256: ${ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256}.`
  );
  const [customDecisionQ, setCustomDecisionQ] = useState(
    'Is independent source verification still required before certifying Core Fusion?'
  );
  const [isDeciding, setIsDeciding] = useState(false);
  const [decisionAnswers, setDecisionAnswers] = useState<Record<string, DecisionAnswer> | null>(
    null
  );
  const [decisionError, setDecisionError] = useState<string | null>(null);

  useEffect(() => {
    if (externalDecisionInput) {
      setSubTab('decisions');
      setDecisionInput(externalDecisionInput);
      setCustomDecisionQ(
        'Are the HDY2/2YDH binary ledger round-trip, chained SHA-256 verification, and 6-medium isomorphism structurally sound?'
      );
      setDecisionAnswers(null);
      setDecisionError(null);
    }
  }, [externalDecisionInput]);

  // 2. Document & Audio Analyzer (`gemini-4-hydrogen` + `gemini-3.5-transcribe`)
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docQuestion, setDocQuestion] = useState('');
  const [isAnalyzingDoc, setIsAnalyzingDoc] = useState(false);
  const [docResult, setDocResult] = useState<DocAnalysisResult | null>(null);
  const [docError, setDocError] = useState<string | null>(null);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [isTranscribingFile, setIsTranscribingFile] = useState(false);
  const [audioTranscript, setAudioTranscript] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  // 3. Semantic Embeddings Search (`gemini-embedding-2`)
  const [searchQuery, setSearchQuery] = useState(
    'Sovereign Link transport protocol between Samsung Termux and HPAIO GAIASWINDOW'
  );
  const [searchMediaFile, setSearchMediaFile] = useState<File | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchDims, setSearchDims] = useState<number | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // 4. Live API (Voice / Translate / Transcribe via `/ws/live`)
  const [liveMode, setLiveMode] = useState<'voice' | 'translate' | 'transcribe'>('voice');
  const [liveVoice, setLiveVoice] = useState('Zephyr');
  const [targetLang, setTargetLang] = useState('es');
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'connected'>('idle');
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveLog, setLiveLog] = useState<
    { id: string; speaker: 'YOU' | 'GEMINI' | 'INTERIM'; text: string; ts: string }[]
  >([]);
  const [interimLine, setInterimLine] = useState('');
  const [liveTextInput, setLiveTextInput] = useState('');
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);

  const stopLiveSession = () => {
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;

    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;

    try {
      void inputCtxRef.current?.close();
    } catch {
      // ignore
    }
    inputCtxRef.current = null;

    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;

    try {
      void outputCtxRef.current?.close();
    } catch {
      // ignore
    }
    outputCtxRef.current = null;

    setLiveStatus('idle');
    setInterimLine('');
  };

  useEffect(() => {
    return () => stopLiveSession();
  }, []);

  const schedulePcm24kChunk = (base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    const samples = pcm16Base64ToFloat32(base64Pcm);
    if (samples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
    audioBuffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;
    activeSourcesRef.current.push(source);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
    };
  };

  const clearScheduledPlayback = () => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current = [];
    nextStartTimeRef.current = outputCtxRef.current?.currentTime ?? 0;
  };

  const startLiveSession = async () => {
    stopLiveSession();
    setLiveError(null);
    setLiveStatus('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        mode: liveMode,
        voice: liveVoice,
        targetLang,
      });
      const ws = new WebSocket(`${wsProto}//${window.location.host}/ws/live?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (wsRef.current?.readyState !== WebSocket.OPEN) return;
          const pcmBase64 = float32ToPcm16Base64(ev.inputBuffer.getChannelData(0));
          wsRef.current.send(JSON.stringify({ audio: pcmBase64 }));
        };

        source.connect(processor);
        processor.connect(inputCtx.destination);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            status?: string;
            audio?: string;
            interrupted?: boolean;
            inputTranscript?: string;
            outputTranscript?: string;
            interimTranscript?: string;
            transcript?: string;
            error?: string;
          };

          if (msg.error) {
            setLiveError(msg.error);
            stopLiveSession();
            return;
          }
          if (msg.status === 'connected') {
            setLiveStatus('connected');
          } else if (msg.status === 'closed') {
            stopLiveSession();
          }
          if (msg.interrupted) {
            clearScheduledPlayback();
          }
          if (msg.audio) {
            schedulePcm24kChunk(msg.audio);
          }
          if (msg.interimTranscript) {
            setInterimLine(msg.interimTranscript);
          }
          if (msg.transcript) {
            setInterimLine('');
            setLiveLog((prev) => [
              ...prev,
              {
                id: `tr-${Date.now()}-${Math.random()}`,
                speaker: 'YOU',
                text: msg.transcript!,
                ts: new Date().toISOString().slice(11, 19),
              },
            ]);
          }
          if (msg.inputTranscript) {
            setLiveLog((prev) => [
              ...prev,
              {
                id: `in-${Date.now()}-${Math.random()}`,
                speaker: 'YOU',
                text: msg.inputTranscript!,
                ts: new Date().toISOString().slice(11, 19),
              },
            ]);
          }
          if (msg.outputTranscript) {
            setLiveLog((prev) => [
              ...prev,
              {
                id: `out-${Date.now()}-${Math.random()}`,
                speaker: 'GEMINI',
                text: msg.outputTranscript!,
                ts: new Date().toISOString().slice(11, 19),
              },
            ]);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        setLiveError('WebSocket connection error with Live API bridge.');
        stopLiveSession();
      };

      ws.onclose = () => {
        setLiveStatus('idle');
      };
    } catch (err) {
      setLiveError(
        err instanceof Error
          ? err.message
          : 'Microphone access denied or Live API unavailable.'
      );
      stopLiveSession();
    }
  };

  const handleSendLiveText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!liveTextInput.trim() || wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ text: liveTextInput.trim() }));
    setLiveLog((prev) => [
      ...prev,
      {
        id: `txt-${Date.now()}`,
        speaker: 'YOU',
        text: liveTextInput.trim(),
        ts: new Date().toISOString().slice(11, 19),
      },
    ]);
    setLiveTextInput('');
  };

  const handleCatalogTranscript = async (title: string, rawText: string) => {
    const { text: redacted, redactionCount } = redactSensitiveText(rawText);
    const bytes = new TextEncoder().encode(redacted);
    const sha256 = await computeSha256Hex(bytes.buffer);
    onAddSerializedSession({
      id: `live-${Date.now()}`,
      provider: 'Gemini',
      title,
      capturedUtc: new Date().toISOString(),
      sha256,
      turnCount: Math.max(1, rawText.split('\n').filter(Boolean).length),
      redactionCount,
      captureMethod: 'transcript_paste',
      redactedTranscript: redacted,
      linkedProject: 'Gemini Live / Audio Lab',
    });
    setCatalogNotice(`Cataloged "${title}" into Forensic Lineage (SHA-256 ${sha256.slice(0, 10)}…).`);
  };

  const handleRunDecisions = async () => {
    if (!decisionInput.trim() || isDeciding) return;
    setIsDeciding(true);
    setDecisionError(null);
    setDecisionAnswers(null);

    try {
      const res = await fetch('/api/gemini/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputText: decisionInput.trim(),
          preset: decisionPreset,
          customQuestion: customDecisionQ.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        answers?: Record<string, DecisionAnswer>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Decision evaluation failed.');
      setDecisionAnswers(data.answers ?? {});
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : 'Unable to run gemini-decision-1.');
    } finally {
      setIsDeciding(false);
    }
  };

  const handleAnalyzeDoc = async () => {
    if (!docFile || isAnalyzingDoc) return;
    setIsAnalyzingDoc(true);
    setDocError(null);
    setDocResult(null);

    try {
      const base64Data = await readFileAsBase64(docFile);
      const mimeType = inferOfficeMime(docFile);
      const res = await fetch('/api/gemini/analyze-doc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: docFile.name,
          mimeType,
          base64Data,
          question: docQuestion.trim() || undefined,
        }),
      });
      const data = (await res.json()) as DocAnalysisResult & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Document analysis failed.');
      setDocResult(data);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Failed to analyze document.');
    } finally {
      setIsAnalyzingDoc(false);
    }
  };

  const handleTranscribeAudioFile = async () => {
    if (!audioFile || isTranscribingFile) return;
    setIsTranscribingFile(true);
    setAudioError(null);
    setAudioTranscript(null);

    try {
      const base64Data = await readFileAsBase64(audioFile);
      const mimeType = inferOfficeMime(audioFile);
      const res = await fetch('/api/gemini/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: audioFile.name,
          mimeType,
          base64Data,
        }),
      });
      const data = (await res.json()) as { transcript?: string; error?: string };
      if (!res.ok) throw new Error(data.error || 'Audio transcription failed.');
      setAudioTranscript(data.transcript || '');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to transcribe audio file.');
    } finally {
      setIsTranscribingFile(false);
    }
  };

  const handleSemanticSearch = async () => {
    if ((!searchQuery.trim() && !searchMediaFile) || isSearching) return;
    setIsSearching(true);
    setSearchError(null);
    setSearchResults([]);

    try {
      // Combine audited Drive artifacts + ZENITH baseline questions so search works immediately
      const candidates = [
        ...artifacts.slice(0, 30).map((a) => ({
          id: a.id,
          title: a.name,
          subtitle: `${a.path} · ${a.evidenceClass}`,
          text: `${a.excerptPreview || ''} ${a.keywordHits.map((k) => k.term).join(' ')} ${a.notes}`,
        })),
        ...INITIAL_ZENITH_QUESTIONS.map((q) => ({
          id: `zenith-q-${q.code}`,
          title: `ZENITH Question ${q.code}`,
          subtitle: `${q.evidenceClass} · Core Fusion / Sovereign Link Inquiry`,
          text: `${q.question} ${q.finding}`,
        })),
      ];

      let queryMediaBase64: string | undefined;
      let queryMediaMimeType: string | undefined;
      if (searchMediaFile) {
        queryMediaBase64 = await readFileAsBase64(searchMediaFile);
        queryMediaMimeType = inferOfficeMime(searchMediaFile);
      }

      const res = await fetch('/api/gemini/embed-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queryText: searchQuery.trim() || undefined,
          queryMediaBase64,
          queryMediaMimeType,
          candidates,
        }),
      });
      const data = (await res.json()) as {
        dimensions?: number;
        results?: SearchMatch[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Embedding search failed.');
      setSearchDims(data.dimensions ?? null);
      setSearchResults(data.results ?? []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Semantic match failed.');
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50 overflow-y-auto">
      {/* Sub-navigation bar */}
      <div className="bg-white border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-base font-bold text-slate-900">
            Gemini Intelligence Lab
          </h1>
          <p className="text-xs text-slate-500">
            Decisions API (`gemini-decision-1`), Document & Audio Analysis, Multimodal Embeddings, and Real-Time Live Voice / Translation / Transcription.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['decisions', 'Sort, Score & Decide', Scale],
              ['docs', 'Docs & Audio', FileText],
              ['search', 'Smart Search & Match', Search],
              ['live', 'Live Voice / Translate', Radio],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                subTab === id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {catalogNotice && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-6 py-2 text-xs text-emerald-900 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            {catalogNotice}
          </span>
          <button
            type="button"
            onClick={() => setCatalogNotice(null)}
            className="underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="p-6 max-w-6xl w-full mx-auto space-y-6">
        {/* ── TAB 1: DECISIONS API (`gemini-decision-1`) ── */}
        {subTab === 'decisions' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-md p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Calibrated Forensic Triage & Policy Scorer
                  </h2>
                  <p className="text-xs text-slate-500 font-mono">
                    model: gemini-decision-1 · v1beta Decisions API · 0 output tokens
                  </p>
                </div>
                <select
                  value={decisionPreset}
                  onChange={(e) =>
                    setDecisionPreset(e.target.value as 'forensic_triage' | 'enclave_policy')
                  }
                  className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="forensic_triage">Forensic Evidence Triage</option>
                  <option value="enclave_policy">Enclave & Subsystem Routing</option>
                </select>
              </div>

              {artifacts.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const art = artifacts.find((a) => a.id === e.target.value);
                    if (art) {
                      setDecisionInput(
                        `Path: ${art.path}\nSHA-256: ${art.sha256}\nKeywords: ${art.keywordHits.map((k) => k.term).join(', ')}\n\n${art.excerptPreview || art.notes}`
                      );
                    }
                  }}
                  className="w-full text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-slate-50"
                >
                  <option value="">Load an audited Google Drive / local artifact...</option>
                  {artifacts.slice(0, 30).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.evidenceClass})
                    </option>
                  ))}
                </select>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Artifact Excerpt, Claim, or Record to Evaluate
                </label>
                <textarea
                  rows={6}
                  value={decisionInput}
                  onChange={(e) => setDecisionInput(e.target.value)}
                  className="w-full text-xs font-mono border border-slate-300 rounded-md p-3 focus:outline-none focus:border-slate-900"
                />
              </div>

              {decisionPreset === 'forensic_triage' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Optional Custom Yes/No (`noul`) Question
                  </label>
                  <input
                    type="text"
                    value={customDecisionQ}
                    onChange={(e) => setCustomDecisionQ(e.target.value)}
                    className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-slate-900"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={isDeciding || !decisionInput.trim()}
                onClick={() => void handleRunDecisions()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer"
              >
                <Scale className="w-4 h-4" />
                <span>{isDeciding ? 'Scoring with gemini-decision-1...' : 'Run Calibrated Decision Check'}</span>
              </button>

              {decisionError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                  {decisionError}
                </div>
              )}
            </div>

            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-md p-5 space-y-4">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Calibrated Probabilities & Rubric Output
              </h2>

              {!decisionAnswers ? (
                <div className="text-xs text-slate-500 py-10 text-center border border-dashed border-slate-200 rounded-md">
                  Run a decision check to view calibrated Yes/No (`noul`), Choice routing, and Rubric Score distributions.
                </div>
              ) : (
                <div className="space-y-4">
                  {Object.entries(decisionAnswers).map(([key, ans]) => (
                    <div
                      key={key}
                      className="border border-slate-200 rounded-md p-3.5 space-y-2 bg-slate-50/60"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {key}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                          type={ans.type} · conf={((ans.confidence ?? 0) * 100).toFixed(1)}%
                        </span>
                      </div>

                      {ans.type === 'noul' && typeof ans.noul === 'number' && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs font-mono tabular-nums">
                            <span className={ans.noul >= 0.5 ? 'text-teal-800 font-semibold' : 'text-rose-800 font-semibold'}>
                              {ans.noul >= 0.5 ? 'YES' : 'NO'} (P(true) = {(ans.noul * 100).toFixed(1)}%)
                            </span>
                          </div>
                          <div className="h-2 bg-slate-200 rounded overflow-hidden">
                            <div
                              className="h-full bg-teal-700"
                              style={{ width: `${Math.round(ans.noul * 100)}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {ans.type === 'choice' && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-semibold text-slate-900">
                            Selected: <span className="font-mono text-teal-800">{ans.choice}</span>
                          </div>
                          {ans.probabilities &&
                            Object.entries(ans.probabilities)
                              .sort(([, a], [, b]) => b - a)
                              .map(([opt, prob]) => (
                                <div key={opt} className="space-y-0.5">
                                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-700">
                                    <span>{opt}</span>
                                    <span>{(prob * 100).toFixed(1)}%</span>
                                  </div>
                                  <div className="h-1.5 bg-slate-200 rounded overflow-hidden">
                                    <div
                                      className="h-full bg-slate-800"
                                      style={{ width: `${Math.round(prob * 100)}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                        </div>
                      )}

                      {ans.type === 'score' && typeof ans.score === 'number' && (
                        <div className="space-y-1.5">
                          <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                            Expected Rubric Score: {ans.score.toFixed(2)} /{' '}
                            {Math.max(1, Object.keys(ans.legend ?? {}).length - 1)}
                          </div>
                          {ans.legend &&
                            Object.entries(ans.legend).map(([idxKey, desc]) => {
                              const p = ans.probabilities?.[idxKey] ?? 0;
                              return (
                                <div key={idxKey} className="text-[11px] space-y-0.5">
                                  <div className="flex justify-between gap-2 text-slate-700">
                                    <span className="truncate">
                                      [{idxKey}] {desc}
                                    </span>
                                    <span className="font-mono tabular-nums shrink-0">
                                      {(p * 100).toFixed(1)}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 bg-slate-200 rounded overflow-hidden">
                                    <div
                                      className="h-full bg-teal-700"
                                      style={{ width: `${Math.round(p * 100)}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 2: DOCS & AUDIO ANALYZER (`gemini-4-hydrogen` + `gemini-3.5-transcribe`) ── */}
        {subTab === 'docs' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Document Analyzer */}
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Analyze Documents & Office Files
                </h2>
                <p className="text-xs text-slate-500">
                  Upload PDF (`.pdf`), Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), CSV, or Markdown for grounded extraction via `gemini-4-hydrogen`.
                </p>
              </div>

              <label className="flex items-center justify-center gap-2 border border-dashed border-slate-300 rounded-md p-5 bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs text-slate-700">
                <FileUp className="w-4 h-4 text-slate-500" />
                <span>
                  {docFile ? `${docFile.name} (${(docFile.size / 1024).toFixed(1)} KB)` : 'Select .pdf, .docx, .xlsx, .pptx, .csv, or .md'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.xlsx,.pptx,.csv,.md,.txt"
                  className="hidden"
                  onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <input
                type="text"
                value={docQuestion}
                onChange={(e) => setDocQuestion(e.target.value)}
                placeholder="Optional grounded question (e.g. Extract all endpoints, tables, or SHA-256 hashes)"
                className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-slate-900"
              />

              <button
                type="button"
                disabled={!docFile || isAnalyzingDoc}
                onClick={() => void handleAnalyzeDoc()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isAnalyzingDoc ? 'Analyzing document...' : 'Analyze Uploaded File'}</span>
              </button>

              {docError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                  {docError}
                </div>
              )}

              {docResult && (
                <div className="border border-slate-200 rounded-md p-4 bg-slate-50 space-y-3 text-xs">
                  <div className="font-semibold text-slate-900">{docResult.filename}</div>
                  <p className="text-slate-700 leading-relaxed">{docResult.summary}</p>
                  {docResult.keyPoints.length > 0 && (
                    <div>
                      <div className="font-medium text-slate-900 mb-1">Key Points</div>
                      <ul className="list-disc pl-5 space-y-1 text-slate-700">
                        {docResult.keyPoints.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {docResult.answer && (
                    <div className="bg-white border border-slate-200 rounded p-3 text-slate-800 whitespace-pre-wrap">
                      {docResult.answer}
                    </div>
                  )}
                  <div className="text-[11px] font-mono text-slate-500">
                    {docResult.evidenceNotes}
                  </div>
                </div>
              )}
            </div>

            {/* Pre-Recorded Audio Transcriber */}
            <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Transcribe Pre-Recorded Audio
                </h2>
                <p className="text-xs text-slate-500">
                  Upload `.mp3`, `.wav`, `.webm`, `.ogg`, or `.m4a` voice memos or recordings for transcription via `gemini-3.5-transcribe`.
                </p>
              </div>

              <label className="flex items-center justify-center gap-2 border border-dashed border-slate-300 rounded-md p-5 bg-slate-50 hover:bg-slate-100 cursor-pointer text-xs text-slate-700">
                <AudioLines className="w-4 h-4 text-slate-500" />
                <span>
                  {audioFile
                    ? `${audioFile.name} (${(audioFile.size / 1024).toFixed(1)} KB)`
                    : 'Select audio file (.mp3, .wav, .webm, .m4a)'}
                </span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <button
                type="button"
                disabled={!audioFile || isTranscribingFile}
                onClick={() => void handleTranscribeAudioFile()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer"
              >
                <AudioLines className="w-3.5 h-3.5" />
                <span>
                  {isTranscribingFile ? 'Transcribing audio...' : 'Transcribe with gemini-3.5-transcribe'}
                </span>
              </button>

              {audioError && (
                <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                  {audioError}
                </div>
              )}

              {audioTranscript !== null && (
                <div className="border border-slate-200 rounded-md p-4 bg-slate-50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">Transcript Output</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCatalogTranscript(
                          `Audio Transcript: ${audioFile?.name || 'Recording'}`,
                          audioTranscript
                        )
                      }
                      className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      Catalog in Forensic Lineage
                    </button>
                  </div>
                  <div className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed bg-white border border-slate-200 rounded p-3 max-h-64 overflow-y-auto">
                    {audioTranscript || '(No speech detected)'}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── TAB 3: SMART SEARCH & MATCH (`gemini-embedding-2`) ── */}
        {subTab === 'search' && (
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Multimodal Semantic Search & Cosine Matching
                </h2>
                <p className="text-xs text-slate-500">
                  Ranks audited Google Drive files and ZENITH forensic inquiries by cosine similarity using `gemini-embedding-2`.
                </p>
              </div>
              {searchDims && (
                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                  {searchDims}-dim vectors
                </span>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Enter semantic query (or attach an image/audio reference)..."
                className="flex-1 text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-slate-900"
              />
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>{searchMediaFile ? searchMediaFile.name : 'Image / Audio Query'}</span>
                <input
                  type="file"
                  accept="image/*,audio/*"
                  className="hidden"
                  onChange={(e) => setSearchMediaFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="button"
                disabled={isSearching}
                onClick={() => void handleSemanticSearch()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{isSearching ? 'Ranking...' : 'Rank Matches'}</span>
              </button>
            </div>

            {searchError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                {searchError}
              </div>
            )}

            {searchResults.length > 0 && (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {searchResults.map((match, idx) => (
                  <div key={match.id} className="p-3.5 flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                        <span className="font-mono text-slate-400">#{idx + 1}</span>
                        <span className="truncate">{match.title}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        {match.subtitle}
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-2">{match.snippet}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-xs font-semibold text-teal-800 tabular-nums">
                        {(match.similarity * 100).toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-slate-400 uppercase">cosine</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── TAB 4: LIVE VOICE, TRANSLATE & TRANSCRIBE ── */}
        {subTab === 'live' && (
          <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Real-Time Gemini Live Audio Studio
                </h2>
                <p className="text-xs text-slate-500">
                  Server-bridged 16kHz PCM mic input & 24kHz gapless playback over `/ws/live` (`v1beta`).
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {(
                  [
                    ['voice', 'Voice Chat (gemini-4-live)', Mic],
                    ['translate', 'Live Translate', Languages],
                    ['transcribe', 'Live Transcribe', AudioLines],
                  ] as const
                ).map(([m, label, Icon]) => (
                  <button
                    key={m}
                    type="button"
                    disabled={liveStatus !== 'idle'}
                    onClick={() => setLiveMode(m)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50 ${
                      liveMode === m
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex items-center gap-3 flex-wrap text-xs">
                {liveMode === 'voice' && (
                  <label className="flex items-center gap-1.5">
                    <span className="text-slate-600">Voice:</span>
                    <select
                      value={liveVoice}
                      disabled={liveStatus !== 'idle'}
                      onChange={(e) => setLiveVoice(e.target.value)}
                      className="border border-slate-300 rounded px-2 py-1 bg-white font-mono text-xs"
                    >
                      {LIVE_VOICES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {liveMode === 'translate' && (
                  <label className="flex items-center gap-1.5">
                    <span className="text-slate-600">Translate spoken audio into:</span>
                    <select
                      value={targetLang}
                      disabled={liveStatus !== 'idle'}
                      onChange={(e) => setTargetLang(e.target.value)}
                      className="border border-slate-300 rounded px-2 py-1 bg-white font-mono text-xs"
                    >
                      {TRANSLATE_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <span className="font-mono text-[11px] text-slate-600">
                  State: <strong className="text-slate-900 uppercase">{liveStatus}</strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                {liveLog.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCatalogTranscript(
                        `Gemini Live (${liveMode}) Session`,
                        liveLog.map((l) => `[${l.ts}] ${l.speaker}: ${l.text}`).join('\n')
                      )
                    }
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded-md cursor-pointer"
                  >
                    Save to Lineage
                  </button>
                )}

                {liveStatus === 'idle' ? (
                  <button
                    type="button"
                    onClick={() => void startLiveSession()}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-teal-700 text-white hover:bg-teal-800 rounded-md cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Start Live Session</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopLiveSession}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium bg-rose-700 text-white hover:bg-rose-800 rounded-md cursor-pointer"
                  >
                    <MicOff className="w-3.5 h-3.5" />
                    <span>Disconnect Mic</span>
                  </button>
                )}
              </div>
            </div>

            {liveError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-3">
                {liveError}
              </div>
            )}

            <div className="border border-slate-200 rounded-md bg-slate-50 p-4 h-72 overflow-y-auto space-y-2 text-xs">
              {liveLog.length === 0 && !interimLine ? (
                <div className="text-slate-500 text-center py-12">
                  Click &ldquo;Start Live Session&rdquo; and speak into your microphone for real-time{' '}
                  {liveMode === 'voice'
                    ? 'voice conversation'
                    : liveMode === 'translate'
                      ? `speech-to-speech translation into ${targetLang}`
                      : 'streaming speech-to-text transcription'}
                  .
                </div>
              ) : (
                <>
                  {liveLog.map((item) => (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-md ${
                        item.speaker === 'YOU'
                          ? 'bg-slate-900 text-white ml-8'
                          : 'bg-white border border-slate-200 text-slate-800 mr-8'
                      }`}
                    >
                      <div className="text-[10px] font-mono opacity-65 mb-0.5">
                        {item.speaker} · {item.ts}
                      </div>
                      <div>{item.text}</div>
                    </div>
                  ))}
                  {interimLine && (
                    <div className="p-2 text-slate-500 italic font-mono text-[11px]">
                      Listening: {interimLine}
                    </div>
                  )}
                </>
              )}
            </div>

            {liveMode === 'voice' && liveStatus === 'connected' && (
              <form onSubmit={handleSendLiveText} className="flex items-center gap-2">
                <input
                  type="text"
                  value={liveTextInput}
                  onChange={(e) => setLiveTextInput(e.target.value)}
                  placeholder="Optional text nudge to active voice session..."
                  className="flex-1 text-xs border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:border-slate-900"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md cursor-pointer"
                >
                  Send Text
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
