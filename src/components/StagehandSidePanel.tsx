import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Database,
  FileUp,
  Hand,
  Monitor,
  MonitorOff,
  Play,
  Radio,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { SerializedAiSession } from '../types/forensics';
import { computeSha256Hex, redactSensitiveText } from '../utils/forensicScanner';
import { seededPostJson } from '../utils/seededApiClient';

export interface StagehandToolAction {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

interface StagehandSidePanelProps {
  isOpen: boolean;
  workspaceSummary: string;
  serializedSessions: SerializedAiSession[];
  onClose: () => void;
  onExecuteStagehandTool: (action: StagehandToolAction) => string;
  onAddSerializedSession: (session: SerializedAiSession) => void;
}

interface CanvasActionLog {
  id: string;
  actor: 'USER' | 'AI_STAGEHAND';
  message: string;
  timestamp: string;
}

export const StagehandSidePanel: React.FC<StagehandSidePanelProps> = ({
  isOpen,
  workspaceSummary,
  serializedSessions,
  onClose,
  onExecuteStagehandTool,
  onAddSerializedSession,
}) => {
  const [panelTab, setPanelTab] = useState<'canvas' | 'sessions'>('canvas');
  const [controlOwner, setControlOwner] = useState<'USER' | 'AI'>('USER');
  const [showGrantConfirm, setShowGrantConfirm] = useState(false);
  const [directive, setDirective] = useState('');
  const [isRunningAgent, setIsRunningAgent] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [actionLogs, setActionLogs] = useState<CanvasActionLog[]>([
    {
      id: 'sh-init',
      actor: 'USER',
      message: 'OffscreenCanvas double-buffer initialized. User owns interactive canvas.',
      timestamp: new Date().toISOString().slice(11, 19),
    },
  ]);

  // Live Screen / Tab Share state (for viewing authenticated ChatGPT / Gemini / Claude tabs)
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Real OffscreenCanvas + Onscreen Remote Viewer Canvas refs
  const viewerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<OffscreenCanvas | HTMLCanvasElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number; label: string; pulse: number }>({
    x: 170,
    y: 96,
    label: 'USER_READY',
    pulse: 0,
  });

  // External AI Session serializer state
  const [provider, setProvider] = useState<SerializedAiSession['provider']>('ChatGPT');
  const [sessionTitle, setSessionTitle] = useState('');
  const [transcriptText, setTranscriptText] = useState('');
  const [serializeStatus, setSerializeStatus] = useState<string | null>(null);
  const fileImportRef = useRef<HTMLInputElement | null>(null);

  // Initialize OffscreenCanvas double-buffer compositor loop
  useEffect(() => {
    if (!isOpen) return;

    const width = 340;
    const height = 196;

    if (!offscreenRef.current) {
      if (typeof OffscreenCanvas !== 'undefined') {
        offscreenRef.current = new OffscreenCanvas(width, height);
      } else {
        const fallback = document.createElement('canvas');
        fallback.width = width;
        fallback.height = height;
        offscreenRef.current = fallback;
      }
    }

    let frameId = 0;

    const renderFrame = () => {
      const offscreen = offscreenRef.current;
      const viewer = viewerCanvasRef.current;
      if (offscreen && viewer) {
        const octx = offscreen.getContext('2d') as
          | OffscreenCanvasRenderingContext2D
          | CanvasRenderingContext2D
          | null;
        const vctx = viewer.getContext('2d');

        if (octx && vctx) {
          // 1. Render into OffscreenCanvas buffer
          octx.fillStyle = '#0f172a';
          octx.fillRect(0, 0, width, height);

          // Draw live shared tab/window video stream if active
          const video = videoRef.current;
          if (video && video.readyState >= 2 && mediaStreamRef.current) {
            octx.drawImage(video, 0, 0, width, height);
            octx.fillStyle = 'rgba(15, 23, 42, 0.28)';
            octx.fillRect(0, 0, width, height);
          } else {
            // Architectural grid inside OffscreenCanvas workspace mirror
            octx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
            octx.lineWidth = 1;
            for (let gx = 0; gx < width; gx += 24) {
              octx.beginPath();
              octx.moveTo(gx, 0);
              octx.lineTo(gx, height);
              octx.stroke();
            }
            for (let gy = 0; gy < height; gy += 24) {
              octx.beginPath();
              octx.moveTo(0, gy);
              octx.lineTo(width, gy);
              octx.stroke();
            }

            // Draw schematic zones representing controllable Nexus panels
            const zones = [
              { x: 14, y: 28, w: 96, h: 60, title: 'IRDatabase' },
              { x: 122, y: 28, w: 96, h: 60, title: 'Pipeline' },
              { x: 230, y: 28, w: 96, h: 60, title: 'Mind Map' },
              { x: 14, y: 102, w: 148, h: 72, title: 'xjterm / GitHub' },
              { x: 174, y: 102, w: 152, h: 72, title: 'Sphinx / EPUB' },
            ];
            for (const z of zones) {
              octx.fillStyle = 'rgba(30, 41, 59, 0.85)';
              octx.strokeStyle =
                controlOwner === 'AI'
                  ? 'rgba(56, 189, 248, 0.55)'
                  : 'rgba(148, 163, 184, 0.35)';
              octx.fillRect(z.x, z.y, z.w, z.h);
              octx.strokeRect(z.x, z.y, z.w, z.h);
              octx.fillStyle = '#cbd5e1';
              octx.font = '10px "IBM Plex Mono", monospace';
              octx.fillText(z.title, z.x + 8, z.y + 18);
            }
          }

          // Top status ribbon inside offscreen compositor
          octx.fillStyle =
            controlOwner === 'AI'
              ? 'rgba(185, 28, 28, 0.92)'
              : 'rgba(15, 23, 42, 0.88)';
          octx.fillRect(0, 0, width, 20);
          octx.fillStyle = '#f8fafc';
          octx.font = '10px "IBM Plex Mono", monospace';
          octx.fillText(
            controlOwner === 'AI'
              ? 'OFFSCREEN_SWAP: AI_INTERACTIVE | USER_REMOTE_VIEW'
              : 'OFFSCREEN_SWAP: USER_INTERACTIVE | AI_STANDBY',
            8,
            13
          );

          // Draw active pointer / Stagehand target reticle
          const p = pointerRef.current;
          if (p.pulse > 0) {
            octx.beginPath();
            octx.arc(p.x, p.y, 8 + (1 - p.pulse) * 20, 0, Math.PI * 2);
            octx.strokeStyle =
              controlOwner === 'AI'
                ? `rgba(56, 189, 248, ${p.pulse})`
                : `rgba(52, 211, 153, ${p.pulse})`;
            octx.lineWidth = 2;
            octx.stroke();
            p.pulse = Math.max(0, p.pulse - 0.03);
          }

          octx.fillStyle = controlOwner === 'AI' ? '#38bdf8' : '#34d399';
          octx.beginPath();
          octx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          octx.fill();

          octx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          octx.fillRect(Math.min(p.x + 8, width - 118), Math.max(p.y - 10, 22), 112, 16);
          octx.fillStyle = '#f8fafc';
          octx.font = '9px "IBM Plex Mono", monospace';
          octx.fillText(
            p.label.slice(0, 17),
            Math.min(p.x + 12, width - 114),
            Math.max(p.y + 1, 33)
          );

          // 2. Swap OffscreenCanvas buffer onto the Onscreen Remote Viewer Canvas
          vctx.clearRect(0, 0, width, height);
          vctx.drawImage(offscreen as CanvasImageSource, 0, 0);
        }
      }

      frameId = requestAnimationFrame(renderFrame);
    };

    frameId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(frameId);
  }, [isOpen, controlOwner]);

  // Clean up media stream on unmount
  useEffect(() => {
    return () => {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const appendLog = (actor: CanvasActionLog['actor'], message: string) => {
    setActionLogs((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actor,
        message,
        timestamp: new Date().toISOString().slice(11, 19),
      },
      ...prev.slice(0, 30),
    ]);
  };

  const handleStartScreenShare = async () => {
    setShareError(null);
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Screen/tab capture is not supported in this browser context.');
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 12 },
        audio: false,
      });
      mediaStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        setIsSharingScreen(false);
        mediaStreamRef.current = null;
        appendLog('USER', 'External AI tab screen capture ended.');
      });
      setIsSharingScreen(true);
      appendLog(
        'USER',
        'Attached live external AI tab/window capture into OffscreenCanvas buffer.'
      );
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Screen capture permission was declined.'
      );
    }
  };

  const handleStopScreenShare = () => {
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsSharingScreen(false);
    appendLog('USER', 'Detached external screen capture stream.');
  };

  const handleGrantAiControl = () => {
    setControlOwner('AI');
    setShowGrantConfirm(false);
    pointerRef.current = { x: 170, y: 64, label: 'AI_STAGEHAND_LIVE', pulse: 1 };
    appendLog(
      'USER',
      'Canvas swap granted: AI Stagehand owns OffscreenCanvas; user switched to remote viewer.'
    );
  };

  const handleRevokeAiControl = () => {
    setControlOwner('USER');
    pointerRef.current = { x: 170, y: 96, label: 'USER_RECLAIMED', pulse: 1 };
    appendLog('USER', 'Revoked AI canvas control. User reclaimed interactive surface.');
  };

  const handleViewerCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (controlOwner === 'AI') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 340);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 196);
    pointerRef.current = { x, y, label: `USER(${x},${y})`, pulse: 1 };
  };

  const handleRunStagehand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directive.trim() || isRunningAgent) return;
    if (controlOwner !== 'AI') {
      setAgentError('Grant AI Canvas Control before dispatching Stagehand commands.');
      return;
    }

    setIsRunningAgent(true);
    setAgentError(null);
    const currentDirective = directive.trim();
    setDirective('');
    appendLog('USER', `Directive → "${currentDirective}"`);

    try {
      // Capture current OffscreenCanvas frame if live tab share is attached
      let screenshotBase64: string | undefined;
      if (isSharingScreen && viewerCanvasRef.current) {
        screenshotBase64 = viewerCanvasRef.current.toDataURL('image/jpeg', 0.72);
      }

      const data = await seededPostJson<{
        toolCalls?: StagehandToolAction[];
        replyText?: string;
      }>('/api/gemini/stagehand', {
        instruction: currentDirective,
        workspaceSummary,
        screenshotBase64,
      });

      const calls = (data.toolCalls ?? []) as StagehandToolAction[];
      const targetCoords: Record<string, { x: number; y: number }> = {
        query_irdatabase: { x: 62, y: 58 },
        organize_pipeline: { x: 170, y: 58 },
        create_mindmap_node: { x: 278, y: 58 },
        draft_publication_chapter: { x: 250, y: 138 },
        record_provenance_event: { x: 88, y: 138 },
      };

      for (const call of calls) {
        const coords = targetCoords[call.name] ?? { x: 170, y: 98 };
        pointerRef.current = {
          x: coords.x,
          y: coords.y,
          label: call.name,
          pulse: 1,
        };
        const outcome = onExecuteStagehandTool(call);
        appendLog('AI_STAGEHAND', `[${call.name}] ${outcome}`);
      }

      if (data.replyText) {
        appendLog('AI_STAGEHAND', String(data.replyText));
      }
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Stagehand error.');
    } finally {
      setIsRunningAgent(false);
    }
  };

  const serializeRawConversation = async (
    rawContent: string,
    title: string,
    selectedProvider: SerializedAiSession['provider'],
    method: SerializedAiSession['captureMethod']
  ) => {
    const { text: redacted, redactionCount } = redactSensitiveText(rawContent);
    const buffer = new TextEncoder().encode(redacted).buffer;
    const sha256 = await computeSha256Hex(buffer);

    // Count turns cleanly from JSON array or line breaks
    let turnCount = Math.max(
      1,
      redacted.split(/\r?\n/).filter((l) => l.trim().length > 0).length
    );
    try {
      const parsed = JSON.parse(rawContent);
      if (Array.isArray(parsed)) turnCount = parsed.length;
      else if (parsed?.mapping) turnCount = Object.keys(parsed.mapping).length;
    } catch {
      // Plain text / Markdown transcript
    }

    const session: SerializedAiSession = {
      id: `sess-${sha256.slice(0, 10)}`,
      provider: selectedProvider,
      title: title.trim() || `${selectedProvider} Session ${new Date().toISOString().slice(0, 10)}`,
      capturedUtc: new Date().toISOString(),
      sha256,
      turnCount,
      redactionCount,
      captureMethod: method,
      redactedTranscript: redacted.slice(0, 12000),
    };

    onAddSerializedSession(session);
    setSerializeStatus(
      `Cataloged "${session.title}" (SHA-256 ${sha256.slice(0, 12)}..., ${redactionCount} redaction(s)) into IRDatabase lineage.`
    );
    setSessionTitle('');
    setTranscriptText('');
  };

  const handleImportChatFile = async (file: File) => {
    const raw = await file.text();
    await serializeRawConversation(raw, file.name, provider, 'json_import');
  };

  if (!isOpen) return null;

  return (
    <aside className="w-full xl:w-[390px] shrink-0 bg-white border-l border-slate-200 flex flex-col h-full min-h-0">
      {/* Hidden video element backing live tab capture */}
      <video ref={videoRef} className="hidden" muted playsInline />

      {/* Header */}
      <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900 truncate">
            Stagehand Canvas & AI Session Bridge
          </div>
          <div className="text-[11px] font-mono text-slate-500">
            {controlOwner === 'AI' ? 'AI INTERACTIVE · REMOTE VIEWER' : 'USER CONTROL · STANDBY'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md cursor-pointer"
          aria-label="Close Stagehand side panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switch */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setPanelTab('canvas')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            panelTab === 'canvas'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          OffscreenCanvas Control
        </button>
        <button
          type="button"
          onClick={() => setPanelTab('sessions')}
          className={`flex-1 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
            panelTab === 'sessions'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          AI Sessions ({serializedSessions.length})
        </button>
      </div>

      {panelTab === 'canvas' ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* OffscreenCanvas Swapped Remote Viewer Frame */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-900 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-slate-600" />
                <span>
                  {controlOwner === 'AI'
                    ? 'Remote Viewer Mirror (AI Active)'
                    : 'Interactive User Surface'}
                </span>
              </span>
              <span className="font-mono text-slate-500">OffscreenCanvas</span>
            </div>

            <div className="rounded-md overflow-hidden border border-slate-800 bg-slate-950">
              <canvas
                ref={viewerCanvasRef}
                width={340}
                height={196}
                onClick={handleViewerCanvasClick}
                className={`w-full h-auto block ${
                  controlOwner === 'AI' ? 'cursor-not-allowed' : 'cursor-crosshair'
                }`}
              />
            </div>

            {/* Canvas Control Swap Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {controlOwner === 'USER' ? (
                <button
                  type="button"
                  onClick={() => setShowGrantConfirm(true)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Grant AI Canvas Control</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleRevokeAiControl}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-rose-700 text-white rounded-md hover:bg-rose-800 cursor-pointer"
                >
                  <Hand className="w-3.5 h-3.5" />
                  <span>Revoke Control (Take Back)</span>
                </button>
              )}

              {!isSharingScreen ? (
                <button
                  type="button"
                  onClick={() => void handleStartScreenShare()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
                  title="Attach an authenticated ChatGPT, Gemini, or Claude browser tab for visual capture"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Share AI Tab</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopScreenShare}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-50 border border-amber-300 text-amber-900 rounded-md hover:bg-amber-100 cursor-pointer"
                >
                  <MonitorOff className="w-3.5 h-3.5" />
                  <span>Stop Share</span>
                </button>
              )}
            </div>

            {shareError && (
              <div className="text-[11px] text-rose-700">{shareError}</div>
            )}
          </div>

          {/* Explicit Permission Handoff Gate */}
          {showGrantConfirm && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 space-y-2.5 text-xs">
              <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Confirm OffscreenCanvas Control Swap</span>
              </div>
              <p className="text-amber-900 leading-relaxed">
                Swapping buffers hands interactive tool control over IRDatabase, Dependency Pipeline, Mind Map, and Publisher chapters to the Gemini Stagehand agent while you monitor via the remote viewer. You can revoke control at any instant.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowGrantConfirm(false)}
                  className="px-2.5 py-1 bg-white border border-amber-300 text-amber-950 rounded-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGrantAiControl}
                  className="px-3 py-1 bg-slate-900 text-white rounded-sm font-medium cursor-pointer"
                >
                  Swap & Grant Control
                </button>
              </div>
            </div>
          )}

          {/* Stagehand Command Input */}
          <form onSubmit={(e) => void handleRunStagehand(e)} className="space-y-2">
            <label className="block text-xs font-semibold text-slate-900">
              Stagehand Agent Directive
            </label>
            <textarea
              rows={2}
              value={directive}
              onChange={(e) => setDirective(e.target.value)}
              placeholder={
                controlOwner === 'AI'
                  ? 'e.g. Inspect provenance_records in IRDatabase, add an Enclave node to the Mind Map, and draft a chapter'
                  : 'Grant AI Canvas Control above to run live Stagehand database & workspace actions'
              }
              disabled={controlOwner !== 'AI' || isRunningAgent}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white disabled:bg-slate-50 focus:outline-none focus:border-slate-400"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                {isSharingScreen ? (
                  <>
                    <Camera className="w-3 h-3" />
                    <span>Includes live canvas frame</span>
                  </>
                ) : (
                  <>
                    <Database className="w-3 h-3" />
                    <span>IRDatabase & studio tools wired</span>
                  </>
                )}
              </span>
              <button
                type="submit"
                disabled={controlOwner !== 'AI' || isRunningAgent || !directive.trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
              >
                <Play className="w-3 h-3" />
                <span>{isRunningAgent ? 'Running...' : 'Execute'}</span>
              </button>
            </div>
            {agentError && (
              <div className="text-[11px] text-rose-700">{agentError}</div>
            )}
          </form>

          {/* Action Telemetry Stream */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900">
              Canvas Control & Tool Telemetry
            </div>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-56 overflow-y-auto">
              {actionLogs.map((log) => (
                <div key={log.id} className="p-2.5 text-[11px] space-y-0.5">
                  <div className="flex items-center justify-between font-mono text-[10px]">
                    <span
                      className={
                        log.actor === 'AI_STAGEHAND'
                          ? 'text-sky-800 font-semibold'
                          : 'text-slate-700 font-semibold'
                      }
                    >
                      {log.actor}
                    </span>
                    <span className="text-slate-400 tabular-nums">{log.timestamp}</span>
                  </div>
                  <div className="text-slate-700 leading-relaxed">{log.message}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="space-y-2 text-xs">
            <div className="font-semibold text-slate-900">
              Serialize External AI Conversations
            </div>
            <p className="text-slate-600 leading-relaxed">
              Import ChatGPT, Gemini, Claude, or Ollama conversation exports (JSON/Markdown) or paste a session transcript to hash, redact PII/secrets, and catalog it into the IRDatabase forensic lineage.
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <select
                value={provider}
                onChange={(e) =>
                  setProvider(e.target.value as SerializedAiSession['provider'])
                }
                className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
              >
                <option value="ChatGPT">ChatGPT</option>
                <option value="Gemini">Gemini</option>
                <option value="Claude">Claude</option>
                <option value="Ollama">Ollama</option>
                <option value="Other">Other AI</option>
              </select>
              <button
                type="button"
                onClick={() => fileImportRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-900 font-medium rounded-md cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>Import JSON/MD</span>
              </button>
              <input
                ref={fileImportRef}
                type="file"
                accept=".json,.md,.txt,.jsonl"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportChatFile(file);
                  e.target.value = '';
                }}
              />
            </div>

            <input
              type="text"
              value={sessionTitle}
              onChange={(e) => setSessionTitle(e.target.value)}
              placeholder="Session title (e.g. Sovereign Link Architecture Thread)"
              className="w-full px-3 py-1.5 border border-slate-200 rounded-md"
            />
            <textarea
              rows={4}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder="Paste conversation turns here..."
              className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={!transcriptText.trim()}
              onClick={() =>
                void serializeRawConversation(
                  transcriptText,
                  sessionTitle,
                  provider,
                  'transcript_paste'
                )
              }
              className="w-full py-2 font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            >
              Serialize & Catalog Into Lineage
            </button>

            {serializeStatus && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-[11px] text-emerald-900">
                {serializeStatus}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900">
              Cataloged AI Sessions ({serializedSessions.length})
            </div>
            {serializedSessions.length === 0 ? (
              <p className="text-xs text-slate-500">
                No external AI sessions serialized yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {serializedSessions.map((s) => (
                  <div key={s.id} className="p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-900 truncate">{s.title}</span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {s.provider}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                      SHA-256 {s.sha256.slice(0, 12)} · {s.turnCount} turns · {s.redactionCount} red
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
