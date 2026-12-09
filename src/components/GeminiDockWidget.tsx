import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { User } from 'firebase/auth';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Maximize2,
  Move,
  Sparkles,
} from 'lucide-react';
import { LinkedGoogleAccount } from '../utils/googleAuth';
import { CompiledNotebookDoc } from '../utils/notebookCompiler';
import { GaiaLiveAppConfigRecord } from '../utils/singularityFirestore';
import {
  GeminiSingularityWorkspace,
  LiveAppMutationPatch,
} from './GeminiSingularityWorkspace';

interface GeminiDockWidgetProps {
  authUser: User | null;
  linkedAccounts: LinkedGoogleAccount[];
  activeAccountEmail: string | null;
  workspaceSummary: string;
  liveAppConfig: GaiaLiveAppConfigRecord;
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

export const GeminiDockWidget: React.FC<GeminiDockWidgetProps> = ({
  authUser,
  linkedAccounts,
  activeAccountEmail,
  workspaceSummary,
  liveAppConfig,
  onSignIn,
  onAddGoogleAccount,
  onSwitchAccount,
  onApplyAppMutation,
  onResetAppConfig,
  onOpenLabWithCode,
  onOpenNotebookCompiler,
  onOpenGeminiLab,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [windowMode, setWindowMode] = useState<'closed' | 'floating' | 'fullscreen'>('closed');

  // Floating window geometry (draggable + resizable)
  const [winPos, setWinPos] = useState<{ x: number; y: number }>({ x: 268, y: 56 });
  const [winSize, setWinSize] = useState<{ w: number; h: number }>({ w: 940, h: 660 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (dragRef.current) {
        const dx = e.clientX - dragRef.current.startX;
        const dy = e.clientY - dragRef.current.startY;
        const maxX = Math.max(24, window.innerWidth - 260);
        const maxY = Math.max(24, window.innerHeight - 120);
        setWinPos({
          x: Math.max(8, Math.min(maxX, dragRef.current.origX + dx)),
          y: Math.max(8, Math.min(maxY, dragRef.current.origY + dy)),
        });
      } else if (resizeRef.current) {
        const dx = e.clientX - resizeRef.current.startX;
        const dy = e.clientY - resizeRef.current.startY;
        setWinSize({
          w: Math.max(540, Math.min(window.innerWidth - 24, resizeRef.current.origW + dx)),
          h: Math.max(420, Math.min(window.innerHeight - 24, resizeRef.current.origH + dy)),
        });
      }
    };

    const handlePointerUp = () => {
      dragRef.current = null;
      resizeRef.current = null;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const openFloating = () => {
    const safeW = Math.min(980, Math.max(560, window.innerWidth - 64));
    const safeH = Math.min(680, Math.max(460, window.innerHeight - 80));
    setWinSize({ w: safeW, h: safeH });
    setWinPos({
      x: Math.max(16, Math.min(268, window.innerWidth - safeW - 16)),
      y: Math.max(16, Math.min(48, window.innerHeight - safeH - 16)),
    });
    setWindowMode('floating');
  };

  return (
    <div className="border-t border-slate-200 bg-slate-50/60">
      {/* Sidebar Launcher Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={() => setSidebarOpen((v) => !v)}
          className="flex items-center gap-2 text-xs font-semibold text-slate-800 hover:text-slate-950 min-w-0 cursor-pointer"
        >
          {sidebarOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <span className="truncate">Gemini Singularity</span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={openFloating}
            className="p-1 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded cursor-pointer"
            title="Float Gemini Workspace"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setWindowMode('fullscreen')}
            className="p-1 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded cursor-pointer"
            title="Open Full Gemini Workspace"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Quick Sidebar Drawer */}
      {sidebarOpen && (
        <div className="px-3 pb-3 space-y-2 text-xs">
          <p className="text-[11px] text-slate-600 leading-relaxed">
            Unified Gemini workspace with persistent Firestore threads, Sparks, Canvas, Colab
            Notebooks, AI Studio sandbox, and multi-account Drive synthesis.
          </p>

          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
            <span>Linked accounts</span>
            <span className="tabular-nums text-slate-900">{linkedAccounts.length}</span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={openFloating}
              className="py-1.5 px-2 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 rounded-md cursor-pointer"
            >
              Float Window
            </button>
            <button
              type="button"
              onClick={() => setWindowMode('fullscreen')}
              className="py-1.5 px-2 text-[11px] font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md cursor-pointer"
            >
              Full Sandbox
            </button>
          </div>
        </div>
      )}

      {/* Floating Draggable/Resizable OR Full-Screen Gemini Sandbox Portal */}
      {windowMode !== 'closed' &&
        typeof document !== 'undefined' &&
        createPortal(
          windowMode === 'fullscreen' ? (
            <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-2 sm:p-4">
              <div className="w-full h-full max-w-[1640px] rounded-xl overflow-hidden border border-slate-300 bg-white shadow-2xl flex flex-col">
                <GeminiSingularityWorkspace
                  authUser={authUser}
                  linkedAccounts={linkedAccounts}
                  activeAccountEmail={activeAccountEmail}
                  workspaceSummary={workspaceSummary}
                  liveAppConfig={liveAppConfig}
                  isFullscreen={true}
                  onToggleFullscreen={openFloating}
                  onClose={() => setWindowMode('closed')}
                  onSignIn={onSignIn}
                  onAddGoogleAccount={onAddGoogleAccount}
                  onSwitchAccount={onSwitchAccount}
                  onApplyAppMutation={onApplyAppMutation}
                  onResetAppConfig={onResetAppConfig}
                  onOpenLabWithCode={onOpenLabWithCode}
                  onOpenNotebookCompiler={onOpenNotebookCompiler}
                  onOpenGeminiLab={() => {
                    setWindowMode('closed');
                    onOpenGeminiLab();
                  }}
                />
              </div>
            </div>
          ) : (
            <div
              style={{
                left: `${winPos.x}px`,
                top: `${winPos.y}px`,
                width: `${winSize.w}px`,
                height: `${winSize.h}px`,
              }}
              className="fixed z-50 rounded-xl overflow-hidden border border-slate-300 bg-white shadow-2xl flex flex-col"
            >
              {/* Drag Grip Bar */}
              <div
                onPointerDown={(e) => {
                  dragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: winPos.x,
                    origY: winPos.y,
                  };
                }}
                className="h-6 px-3 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-[10px] text-slate-500 cursor-move select-none shrink-0"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Move className="w-3 h-3" />
                  <span>Drag floating Gemini Singularity window</span>
                </span>
                <span className="font-mono">
                  {activeAccountEmail || authUser?.email || 'Local session'}
                </span>
              </div>

              <div className="flex-1 min-h-0">
                <GeminiSingularityWorkspace
                  authUser={authUser}
                  linkedAccounts={linkedAccounts}
                  activeAccountEmail={activeAccountEmail}
                  workspaceSummary={workspaceSummary}
                  liveAppConfig={liveAppConfig}
                  isFullscreen={false}
                  onToggleFullscreen={() => setWindowMode('fullscreen')}
                  onClose={() => setWindowMode('closed')}
                  onSignIn={onSignIn}
                  onAddGoogleAccount={onAddGoogleAccount}
                  onSwitchAccount={onSwitchAccount}
                  onApplyAppMutation={onApplyAppMutation}
                  onResetAppConfig={onResetAppConfig}
                  onOpenLabWithCode={onOpenLabWithCode}
                  onOpenNotebookCompiler={onOpenNotebookCompiler}
                  onOpenGeminiLab={() => {
                    setWindowMode('closed');
                    onOpenGeminiLab();
                  }}
                />
              </div>

              {/* Bottom-Right Resize Handle */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  resizeRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origW: winSize.w,
                    origH: winSize.h,
                  };
                }}
                title="Drag to resize window"
                className="w-4 h-4 absolute bottom-0 right-0 cursor-nwse-resize"
              />
            </div>
          ),
          document.body
        )}
    </div>
  );
};
