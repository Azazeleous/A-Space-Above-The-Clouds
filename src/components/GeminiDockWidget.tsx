import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Code2,
  Download,
  ExternalLink,
  GitBranch,
  Globe,
  GripHorizontal,
  MapPin,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelLeftClose,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  GroundingSourceItem,
  OpenSourceRepoItem,
  seededPostJson,
  SeededRouteMeta,
} from '../utils/seededApiClient';

export type GroundingSource = GroundingSourceItem;

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  model?: string;
  groundingSources?: GroundingSource[];
  openSourceRepos?: OpenSourceRepoItem[];
  routeMeta?: SeededRouteMeta;
  timestamp: string;
}

interface GeminiDockWidgetProps {
  workspaceSummary: string;
  onOpenLabWithCode: (code: string, mode: 'html' | 'javascript' | 'markdown', title: string) => void;
  onOpenGeminiLab: () => void;
}

const QUICK_PROMPTS = [
  'Summarize ZENITH Questions A–J status',
  'Google Earth terrain data (free open-source check)',
  'Draft an HTML test widget for IRDatabase',
  'Search latest Google Drive API v3 best practices',
];

function extractFirstCodeBlock(text: string): { lang: string; code: string } | null {
  const match = text.match(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/);
  if (!match) return null;
  return { lang: (match[1] || '').toLowerCase(), code: match[2].trim() };
}

export const GeminiDockWidget: React.FC<GeminiDockWidgetProps> = ({
  workspaceSummary,
  onOpenLabWithCode,
  onOpenGeminiLab,
}) => {
  // Docked inside left sidebar vs detached floating draggable/resizable widget
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [isFloating, setIsFloating] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);

  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>(
    'gemini-4-hydrogen'
  );
  const [specialist, setSpecialist] = useState<
    'auto' | 'workspace' | 'enclave_ide' | 'geo_home' | 'voice_voip'
  >('auto');
  const [useGoogleSearch, setUseGoogleSearch] = useState(true);
  const [forceMapsCheck, setForceMapsCheck] = useState(false);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-gemini',
      role: 'model',
      text: 'Nexus Gemini Router ready (Free-First, Seeded, 429 Auto-Recovery). Ask about Google Drive audits, Colab/Anaconda notebooks, Google Earth/Maps (live check → grounded Search + open-source GitHub archives), or pop out this panel to drag & resize anywhere.',
      model: 'gemini-4-hydrogen',
      timestamp: new Date().toISOString().slice(11, 16),
    },
  ]);

  // Floating geometry (clamped to viewport)
  const [rect, setRect] = useState({ x: 268, y: 76, width: 420, height: 540 });
  const dragStateRef = useRef<{
    type: 'move' | 'resize-se' | 'resize-e' | 'resize-s' | null;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  }>({
    type: null,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    origW: 420,
    origH: 540,
  });

  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sidebarExpanded, isFloating]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds.type) return;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      if (ds.type === 'move') {
        const nextX = Math.max(8, Math.min(vw - Math.min(ds.origW, vw - 16) - 8, ds.origX + dx));
        const nextY = Math.max(8, Math.min(vh - 72, ds.origY + dy));
        setRect((prev) => ({ ...prev, x: nextX, y: nextY }));
      } else if (ds.type === 'resize-se') {
        const nextW = Math.max(320, Math.min(vw - ds.origX - 12, ds.origW + dx));
        const nextH = Math.max(320, Math.min(vh - ds.origY - 12, ds.origH + dy));
        setRect((prev) => ({ ...prev, width: nextW, height: nextH }));
      } else if (ds.type === 'resize-e') {
        const nextW = Math.max(320, Math.min(vw - ds.origX - 12, ds.origW + dx));
        setRect((prev) => ({ ...prev, width: nextW }));
      } else if (ds.type === 'resize-s') {
        const nextH = Math.max(320, Math.min(vh - ds.origY - 12, ds.origH + dy));
        setRect((prev) => ({ ...prev, height: nextH }));
      }
    };

    const handlePointerUp = () => {
      dragStateRef.current.type = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const beginGesture = (
    e: React.PointerEvent,
    type: 'move' | 'resize-se' | 'resize-e' | 'resize-s'
  ) => {
    if (isMaximized) return;
    e.preventDefault();
    dragStateRef.current = {
      type,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.x,
      origY: rect.y,
      origW: rect.width,
      origH: rect.height,
    };
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || isSending) return;
    setInput('');
    setError(null);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      timestamp: new Date().toISOString().slice(11, 16),
    };
    const nextThread = [...messages, userMsg];
    setMessages(nextThread);
    setIsSending(true);

    try {
      const data = await seededPostJson<{
        text?: string;
        model?: string;
        groundingSources?: GroundingSource[];
        openSourceRepos?: OpenSourceRepoItem[];
        routeMeta?: SeededRouteMeta;
      }>('/api/gemini/route', {
        model,
        specialist,
        useGoogleSearch: useGoogleSearch && model === 'gemini-4-hydrogen',
        forceMapsCheck,
        workspaceSummary,
        messages: nextThread.map((m) => ({ role: m.role, text: m.text })),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: data.text || '(Empty response)',
          model: data.model || model,
          groundingSources: data.groundingSources ?? [],
          openSourceRepos: data.openSourceRepos ?? [],
          routeMeta: data.routeMeta,
          timestamp: new Date().toISOString().slice(11, 16),
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Gemini router.');
    } finally {
      setIsSending(false);
    }
  };

  const renderChatBody = (compact: boolean) => (
    <div className="flex flex-col flex-1 min-h-0 bg-white">
      {/* Model, Specialist Lane & Search Grounding bar */}
      <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-1.5 flex-wrap">
        <div className="flex items-center gap-1.5">
          <select
            value={model}
            onChange={(e) =>
              setModel(e.target.value as 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite')
            }
            aria-label="Gemini chat model"
            className="text-[11px] font-mono bg-white border border-slate-300 rounded px-1.5 py-1 text-slate-800"
          >
            <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
            <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Fast)</option>
          </select>

          <select
            value={specialist}
            onChange={(e) =>
              setSpecialist(
                e.target.value as 'auto' | 'workspace' | 'enclave_ide' | 'geo_home' | 'voice_voip'
              )
            }
            aria-label="Gemini specialist lane"
            className="text-[11px] bg-white border border-slate-300 rounded px-1.5 py-1 text-slate-700"
          >
            <option value="auto">Lane: Auto</option>
            <option value="workspace">Workspace</option>
            <option value="enclave_ide">Enclave / IDE</option>
            <option value="geo_home">Geo / Home</option>
            <option value="voice_voip">Voice / VoIP</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={model !== 'gemini-4-hydrogen'}
            onClick={() => setForceMapsCheck((v) => !v)}
            title="Run live Google Maps/Earth check first with automatic Search + Open-Source GitHub fallback"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer disabled:opacity-40 ${
              forceMapsCheck && model === 'gemini-4-hydrogen'
                ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            <MapPin className="w-3 h-3" />
            <span>Maps</span>
          </button>
          <button
            type="button"
            disabled={model !== 'gemini-4-hydrogen'}
            onClick={() => setUseGoogleSearch((v) => !v)}
            title="Toggle Google Search Grounding (gemini-4-hydrogen)"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer disabled:opacity-40 ${
              useGoogleSearch && model === 'gemini-4-hydrogen'
                ? 'bg-teal-50 border-teal-300 text-teal-800'
                : 'bg-white border-slate-300 text-slate-600'
            }`}
          >
            <Globe className="w-3 h-3" />
            <span>Search</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setMessages([
                {
                  id: `reset-${Date.now()}`,
                  role: 'model',
                  text: 'Conversation cleared. Ready for your next query.',
                  model,
                  timestamp: new Date().toISOString().slice(11, 16),
                },
              ])
            }
            title="Clear chat thread"
            className="p-1 text-slate-500 hover:text-rose-700 rounded cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Thread */}
      <div
        className={`flex-1 overflow-y-auto px-3 py-3 space-y-2.5 ${
          compact ? 'max-h-[240px]' : 'min-h-0'
        }`}
      >
        {messages.map((msg) => {
          const codeBlock = msg.role === 'model' ? extractFirstCodeBlock(msg.text) : null;
          return (
            <div
              key={msg.id}
              className={`rounded-md p-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-slate-900 text-white ml-4'
                  : 'bg-slate-50 border border-slate-200 text-slate-800 mr-2'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1 text-[10px] opacity-70 font-mono">
                <span>{msg.role === 'user' ? 'Operator' : msg.model || 'Gemini'}</span>
                <span>{msg.timestamp}</span>
              </div>
              <div className="whitespace-pre-wrap break-words">{msg.text}</div>

              {codeBlock && (
                <button
                  type="button"
                  onClick={() => {
                    const labMode =
                      codeBlock.lang === 'html'
                        ? 'html'
                        : codeBlock.lang === 'md' || codeBlock.lang === 'markdown'
                          ? 'markdown'
                          : 'javascript';
                    onOpenLabWithCode(codeBlock.code, labMode, 'Gemini Chat Snippet');
                  }}
                  className="mt-2 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 text-slate-800 hover:bg-slate-100 rounded cursor-pointer"
                >
                  <Code2 className="w-3 h-3" />
                  <span>Open in Code & Render Lab</span>
                </button>
              )}

              {msg.routeMeta && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500">
                  <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-slate-700">
                    {msg.routeMeta.routeTier}
                  </span>
                  <span>seed:{msg.routeMeta.seed}</span>
                  {msg.routeMeta.retries > 0 && (
                    <span className="text-amber-700">retries:{msg.routeMeta.retries}</span>
                  )}
                </div>
              )}

              {msg.openSourceRepos && msg.openSourceRepos.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-indigo-700">
                    <GitBranch className="w-3 h-3" />
                    <span>Open-Source GitHub Archives Ready in Chat</span>
                  </div>
                  <div className="space-y-1.5">
                    {msg.openSourceRepos.slice(0, 4).map((repo) => (
                      <div
                        key={repo.fullName}
                        className="rounded border border-slate-200 bg-white p-2 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                            {repo.fullName}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500 shrink-0">
                            ★ {repo.stars.toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2">
                          {repo.description}
                        </p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <a
                            href={repo.archiveZipUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-700"
                          >
                            <Download className="w-2.5 h-2.5" />
                            <span>Download Source ZIP</span>
                          </a>
                          <a
                            href={repo.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-700 hover:underline"
                          >
                            <ExternalLink className="w-2.5 h-2.5" />
                            <span>Open / Fork on GitHub</span>
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {msg.groundingSources && msg.groundingSources.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-200 space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                    {msg.groundingSources.some((s) => s.sourceType === 'maps')
                      ? 'Google Maps & Search Sources'
                      : 'Google Search Sources'}
                  </div>
                  <div className="flex flex-col gap-1">
                    {msg.groundingSources.slice(0, 5).map((src, i) => (
                      <a
                        key={`${msg.id}-src-${i}`}
                        href={src.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-teal-700 hover:underline truncate"
                      >
                        {src.sourceType === 'maps' ? (
                          <MapPin className="w-3 h-3 shrink-0 text-indigo-600" />
                        ) : (
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {isSending && (
          <div className="text-[11px] font-mono text-slate-500 px-2 py-1">
            Gemini is responding...
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Quick Prompts when expanded */}
      {!compact && (
        <div className="px-3 py-1.5 border-t border-slate-100 flex items-center gap-1.5 overflow-x-auto">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void sendMessage(q)}
              className="text-[10px] px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded whitespace-nowrap shrink-0 cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="px-3 py-1.5 bg-rose-50 border-t border-rose-200 text-[11px] text-rose-700">
          {error}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="p-2.5 border-t border-slate-200 bg-white flex items-center gap-1.5"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Gemini or search web..."
          className="flex-1 min-w-0 text-xs px-2.5 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          aria-label="Send message"
          className="p-1.5 bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );

  return (
    <>
      {/* Left Sidebar Embedded Gemini Section */}
      <div className="border-t border-slate-200 bg-slate-50/70">
        <div className="px-3 py-2 flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (isFloating) {
                setIsFloating(false);
                setSidebarExpanded(true);
              } else {
                setSidebarExpanded((v) => !v);
              }
            }}
            className="flex-1 flex items-center gap-2 text-left text-xs font-semibold text-slate-900 hover:text-teal-800 cursor-pointer truncate"
          >
            <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="truncate">Gemini Assistant</span>
            {!isFloating &&
              (sidebarExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ))}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsFloating((prev) => {
                const next = !prev;
                if (next) setSidebarExpanded(false);
                return next;
              });
            }}
            title={isFloating ? 'Dock back in sidebar' : 'Pop out as draggable floating widget'}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border transition-colors cursor-pointer shrink-0 ${
              isFloating
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <ArrowUpRight className="w-3 h-3" />
            <span>{isFloating ? 'Floating' : 'Float'}</span>
          </button>
        </div>

        {/* Inline Expandable Chat inside Left Sidebar */}
        {sidebarExpanded && !isFloating && (
          <div className="border-t border-slate-200 flex flex-col">
            {renderChatBody(true)}
            <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px]">
              <button
                type="button"
                onClick={onOpenGeminiLab}
                className="text-teal-700 hover:underline font-medium cursor-pointer"
              >
                Open Full Gemini Lab
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsFloating(true);
                  setSidebarExpanded(false);
                }}
                className="text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Expand Widget
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Floating Draggable & Resizable Widget Portal */}
      {isFloating && (
        <div
          style={
            isMaximized
              ? {
                  position: 'fixed',
                  left: 260,
                  top: 64,
                  right: 16,
                  bottom: 16,
                  zIndex: 50,
                }
              : {
                  position: 'fixed',
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  zIndex: 50,
                }
          }
          className="bg-white border border-slate-300 rounded-md shadow-xl flex flex-col overflow-hidden select-none"
          role="dialog"
          aria-label="Floating Gemini Assistant Widget"
        >
          {/* Draggable Header Bar */}
          <div
            onPointerDown={(e) => beginGesture(e, 'move')}
            className="h-10 px-3 bg-slate-900 text-white flex items-center justify-between gap-2 cursor-move shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
              <MessageSquare className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span className="text-xs font-semibold truncate">
                Gemini Floating Workspace Chat
              </span>
            </div>

            <div
              className="flex items-center gap-1 shrink-0"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={onOpenGeminiLab}
                title="Open full Gemini Intelligence Lab"
                className="px-2 py-0.5 text-[10px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded cursor-pointer"
              >
                Full Lab
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsFloating(false);
                  setIsMaximized(false);
                  setSidebarExpanded(true);
                }}
                title="Dock into left sidebar"
                className="p-1 text-slate-300 hover:text-white rounded cursor-pointer"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsMaximized((v) => !v)}
                title={isMaximized ? 'Restore size' : 'Expand widget'}
                className="p-1 text-slate-300 hover:text-white rounded cursor-pointer"
              >
                {isMaximized ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsFloating(false);
                  setIsMaximized(false);
                }}
                title="Close floating widget"
                className="p-1 text-slate-300 hover:text-white rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 select-text">
            {renderChatBody(false)}
          </div>

          {/* Interactive Resize Handles (East, South, South-East Corner) */}
          {!isMaximized && (
            <>
              <div
                onPointerDown={(e) => beginGesture(e, 'resize-e')}
                className="absolute top-10 right-0 bottom-3 w-1.5 cursor-ew-resize"
                aria-hidden="true"
              />
              <div
                onPointerDown={(e) => beginGesture(e, 'resize-s')}
                className="absolute left-0 right-3 bottom-0 h-1.5 cursor-ns-resize"
                aria-hidden="true"
              />
              <div
                onPointerDown={(e) => beginGesture(e, 'resize-se')}
                title="Drag to resize widget"
                className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-0.5 text-slate-400 hover:text-slate-900"
              >
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
};
