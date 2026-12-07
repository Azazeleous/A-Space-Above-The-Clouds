import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Cpu,
  FileCode2,
  FolderKanban,
  Grid3X3,
  Layers,
  Loader2,
  Pause,
  Play,
  Presentation,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { ATTACHED_CORPUS_ASSETS } from '../data/attachedCorpus';
import { GeneratedProjectFile, ScannedArtifact } from '../types/forensics';
import {
  FfeeExecutionReport,
  FfeeProcedureModel,
  MediumId,
} from '../utils/ffeeHamiltonianEngine';

export type FfeePanelTab = 'present' | 'organize' | 'mediums' | 'matrix';

interface FfeeArenaStudioPanelProps {
  procedure: FfeeProcedureModel;
  report: FfeeExecutionReport | null;
  activeStageIndex: number;
  isPlaying: boolean;
  presentationMode: boolean;
  activeTab: FfeePanelTab;
  selectedCorpusIds: string[];
  includeWorkspaceArtifacts: boolean;
  focusPrompt: string;
  isSynthesizing: boolean;
  synthError: string | null;
  artifacts: ScannedArtifact[];
  projectFiles: GeneratedProjectFile[];
  onChangeTab: (tab: FfeePanelTab) => void;
  onSelectStage: (idx: number) => void;
  onTogglePlay: () => void;
  onTogglePresentationMode: () => void;
  onStepStage: (delta: number) => void;
  onToggleCorpusId: (id: string) => void;
  onToggleIncludeWorkspace: () => void;
  onChangeFocusPrompt: (val: string) => void;
  onSynthesizeWithGemini: () => void;
  onResetDefaultProcedure: () => void;
  onCompileToNotebook: () => void;
  onOpenInCodeLab: () => void;
  onVerifyInAiLab: () => void;
}

export const FfeeArenaStudioPanel: React.FC<FfeeArenaStudioPanelProps> = ({
  procedure,
  report,
  activeStageIndex,
  isPlaying,
  presentationMode,
  activeTab,
  selectedCorpusIds,
  includeWorkspaceArtifacts,
  focusPrompt,
  isSynthesizing,
  synthError,
  artifacts,
  projectFiles,
  onChangeTab,
  onSelectStage,
  onTogglePlay,
  onTogglePresentationMode,
  onStepStage,
  onToggleCorpusId,
  onToggleIncludeWorkspace,
  onChangeFocusPrompt,
  onSynthesizeWithGemini,
  onResetDefaultProcedure,
  onCompileToNotebook,
  onOpenInCodeLab,
  onVerifyInAiLab,
}) => {
  const [selectedMedium, setSelectedMedium] = useState<MediumId>('python');

  const activeStage = procedure.stages[activeStageIndex] ?? procedure.stages[0];
  const activeRecord = report?.stageRecords[activeStageIndex] ?? null;

  const activeProof = useMemo(() => {
    if (!report) return null;
    return (
      report.mediumProofs.find((m) => m.mediumId === selectedMedium) ??
      report.mediumProofs[0] ??
      null
    );
  }, [report, selectedMedium]);

  return (
    <div
      className="w-full rounded-md border border-slate-700/90 text-slate-100 overflow-hidden"
      style={{ backgroundColor: 'rgba(11, 18, 32, 0.94)' }}
    >
      {/* Top Tab & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'present', label: 'Visual Program', icon: Presentation },
              { id: 'organize', label: 'Gemini Organizer', icon: FolderKanban },
              { id: 'mediums', label: '6-Medium Proof', icon: Layers },
              { id: 'matrix', label: 'Hamiltonian & FFT', icon: Grid3X3 },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Cross-Workspace Handoffs */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onCompileToNotebook}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>Compile Notebook (.ipynb)</span>
          </button>
          <button
            type="button"
            onClick={onOpenInCodeLab}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Run HTML in Code Lab</span>
          </button>
          <button
            type="button"
            onClick={onVerifyInAiLab}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-slate-800 hover:bg-slate-700 text-teal-300 border border-slate-700 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Verify in AI Lab</span>
          </button>
        </div>
      </div>

      {/* Tab Body (bounded height so 3D canvas always stays primary focus) */}
      <div className="p-3 max-h-[250px] overflow-y-auto select-text">
        {activeTab === 'present' && activeStage && (
          <div className="space-y-3">
            {/* Interactive Running Program Transport + Plain-Language Narrative */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-7 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: activeStage.colorHex }}
                    />
                    <span className="font-display text-xs font-semibold text-white truncate">
                      Step {activeStageIndex + 1}/{procedure.stages.length}: {activeStage.label}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-teal-300 border border-slate-700 shrink-0">
                      {activeStage.binaryOp}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onStepStage(-1)}
                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      aria-label="Previous stage"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onTogglePlay}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-medium cursor-pointer"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="w-3 h-3" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3" />
                          <span>Run Live</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onStepStage(1)}
                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                      aria-label="Next stage"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={onTogglePresentationMode}
                      className={`px-2 py-1 rounded text-[10px] font-medium border cursor-pointer ${
                        presentationMode
                          ? 'bg-amber-600/30 border-amber-500/70 text-amber-200'
                          : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      {presentationMode ? 'Guided Tour: ON' : 'Guided Tour'}
                    </button>
                  </div>
                </div>

                <p className="text-xs text-slate-200 leading-relaxed">
                  {activeStage.plainExplanation}
                </p>

                <div className="rounded bg-slate-950/90 border border-slate-800 px-2.5 py-1.5 font-mono text-[11px] text-teal-300 overflow-x-auto">
                  {activeStage.mathEquation}
                </div>

                <div className="text-[11px] text-slate-400">
                  <span className="text-slate-300 font-medium">Source origin:</span>{' '}
                  <span className="font-mono">{activeStage.sourceFile}</span> ·{' '}
                  <span>{activeStage.technicalDetail}</span>
                </div>
              </div>

              {/* Right Column: Live Cryptographic, FFT & Hamiltonian Invariant Readout */}
              <div className="lg:col-span-5 rounded bg-slate-950/80 border border-slate-800 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  <span>Live FF-EE Execution Telemetry</span>
                  <span className="text-emerald-400">
                    {report?.chainValid && report?.allHdy2Verified
                      ? 'CHAIN + HDY2 VERIFIED'
                      : 'COMPUTING'}
                  </span>
                </div>

                {activeRecord ? (
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 font-mono text-[11px] tabular-nums">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Hamiltonian H(q,p)</span>
                      <span className="text-sky-300 font-semibold">
                        {activeRecord.totalEnergyH.toFixed(4)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Phase (q, p)</span>
                      <span className="text-slate-200">
                        ({activeRecord.q.toFixed(2)}, {activeRecord.p.toFixed(2)})
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Euler e^(iθ)</span>
                      <span className="text-purple-300">
                        {activeRecord.eulerCos.toFixed(2)} + {activeRecord.eulerSin.toFixed(2)}i
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">FFT Bin |X[k]|</span>
                      <span className="text-amber-300">
                        k={activeStage.dominantFreq} · {activeRecord.fftPeakMag.toFixed(3)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">
                        1B Header / CRC32
                      </span>
                      <span className="text-teal-300">
                        {activeRecord.bitHeaderHex} · {activeRecord.crc32Hex}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Chained SHA-256</span>
                      <span className="text-emerald-300">
                        {activeRecord.chainHash.slice(0, 12)}…
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">Computing live verification…</div>
                )}
              </div>
            </div>

            {/* Interactive Stage Stepper Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {procedure.stages.map((st, idx) => {
                const isSelected = idx === activeStageIndex;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onSelectStage(idx)}
                    className={`shrink-0 px-2.5 py-1.5 rounded border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-slate-800 border-teal-400 text-white'
                        : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                      <span
                        className="w-2 h-2 rounded-xs"
                        style={{ backgroundColor: st.colorHex }}
                      />
                      <span>
                        {idx + 1}. {st.binaryOp}
                      </span>
                    </div>
                    <div className="text-[11px] font-medium truncate max-w-[140px]">
                      {st.label}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeTab === 'organize' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              {/* File Selection Checklist */}
              <div className="lg:col-span-7 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-200">
                    Select Document Lab & Reference Corpus Files ({selectedCorpusIds.length} corpus
                    + {includeWorkspaceArtifacts ? artifacts.length + projectFiles.length : 0}{' '}
                    workspace)
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeWorkspaceArtifacts}
                      onChange={onToggleIncludeWorkspace}
                      className="accent-teal-500"
                    />
                    <span>Include Drive/xjterm ({artifacts.length + projectFiles.length})</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {ATTACHED_CORPUS_ASSETS.map((asset) => {
                    const checked = selectedCorpusIds.includes(asset.id);
                    return (
                      <label
                        key={asset.id}
                        className={`flex items-start gap-2 p-2 rounded border text-[11px] cursor-pointer transition-colors ${
                          checked
                            ? 'bg-teal-950/50 border-teal-600/70 text-slate-100'
                            : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleCorpusId(asset.id)}
                          className="mt-0.5 accent-teal-500 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100 truncate">{asset.title}</div>
                          <div className="font-mono text-[10px] text-slate-400 truncate">
                            {asset.medium} · {asset.genus}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Synthesis Controls & Organized Genus Preview */}
              <div className="lg:col-span-5 space-y-2">
                <label className="block text-[11px] font-medium text-slate-200">
                  Gemini FF-EE Synthesis Objective
                </label>
                <textarea
                  rows={3}
                  value={focusPrompt}
                  onChange={(e) => onChangeFocusPrompt(e.target.value)}
                  placeholder="Describe how Gemini should organize these files and construct the interactive 3D Hamiltonian procedure..."
                  className="w-full rounded bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-teal-500"
                />

                {synthError && (
                  <div className="text-[11px] text-rose-300 bg-rose-950/60 border border-rose-800 rounded px-2.5 py-1.5">
                    {synthError}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSynthesizing}
                    onClick={onSynthesizeWithGemini}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                  >
                    {isSynthesizing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Synthesizing 3D Mesh…</span>
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>Organize & Construct with Gemini</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onResetDefaultProcedure}
                    className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                  >
                    Reset
                  </button>
                </div>

                {/* Organized Genus Groups Summary */}
                <div className="space-y-1 pt-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    Active Organized Genera ({procedure.organizedGroups.length})
                  </div>
                  {procedure.organizedGroups.map((grp, idx) => (
                    <div
                      key={`${grp.genus}-${idx}`}
                      className="rounded bg-slate-950/80 border border-slate-800 px-2 py-1 text-[11px]"
                    >
                      <span className="font-semibold text-teal-300">{grp.genus}:</span>{' '}
                      <span className="text-slate-300">{grp.purpose}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'mediums' && report && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-medium text-slate-200">
                  Cross-Medium Structural Translatability
                </span>
                <span className="font-mono text-emerald-400 font-semibold tabular-nums">
                  {report.overallTranslatableScore}% Verified
                </span>
              </div>
              {report.mediumProofs.map((proof) => {
                const selected = proof.mediumId === selectedMedium;
                return (
                  <button
                    key={proof.mediumId}
                    type="button"
                    onClick={() => setSelectedMedium(proof.mediumId)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-left text-[11px] cursor-pointer ${
                      selected
                        ? 'bg-slate-800 border-teal-500 text-white'
                        : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{proof.mediumLabel}</div>
                      <div className="font-mono text-[10px] text-slate-400 truncate">
                        {proof.genusTag} · {proof.digestHex.slice(0, 10)}…
                      </div>
                    </div>
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 ${
                        proof.verified ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7 space-y-1.5">
              {activeProof && (
                <>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-teal-300">{activeProof.mediumLabel}</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      SHA-256: {activeProof.digestHex.slice(0, 18)}…
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">{activeProof.summary}</p>
                  <pre className="rounded bg-slate-950 border border-slate-800 p-2.5 text-[10px] font-mono text-slate-200 overflow-x-auto max-h-[160px] whitespace-pre-wrap">
                    {activeProof.previewCode}
                  </pre>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === 'matrix' && report && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Universal Hamiltonian Coupling Matrix H_ij */}
            <div className="lg:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-200 inline-flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-teal-400" />
                  <span>
                    Universal Hamiltonian Matrix H_ij ({report.hamiltonianMatrix.length}×
                    {report.hamiltonianMatrix.length})
                  </span>
                </span>
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  Max ΔH drift: {report.hamiltonianDrift}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse font-mono text-[10px] tabular-nums">
                  <tbody>
                    {report.hamiltonianMatrix.map((row, rIdx) => (
                      <tr key={rIdx}>
                        <td className="px-1 py-0.5 text-slate-400">S{rIdx + 1}</td>
                        {row.map((val, cIdx) => {
                          const intensity = Math.min(1, Math.abs(val) / 2.2);
                          const bg =
                            rIdx === cIdx
                              ? `rgba(20, 184, 166, ${0.22 + intensity * 0.55})`
                              : val !== 0
                                ? `rgba(56, 189, 248, ${0.12 + intensity * 0.45})`
                                : 'rgba(15, 23, 42, 0.7)';
                          return (
                            <td
                              key={cIdx}
                              className="px-1.5 py-0.5 text-center border border-slate-800/80 text-slate-100"
                              style={{ backgroundColor: bg }}
                            >
                              {val.toFixed(2)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Canonical Chained Binary Ledger & FFT Spectrum */}
            <div className="lg:col-span-6 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-200">
                  Canonical Chained SHA-256 & HDY2 Ledger
                </span>
                <span className="font-mono text-[10px] text-emerald-400">
                  Head: {report.headHash.slice(0, 12)}…
                </span>
              </div>
              <div className="space-y-1 max-h-[168px] overflow-y-auto font-mono text-[10px] tabular-nums">
                {report.stageRecords.map((rec) => (
                  <button
                    key={rec.stageId}
                    type="button"
                    onClick={() => onSelectStage(rec.index)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded border text-left cursor-pointer ${
                      rec.index === activeStageIndex
                        ? 'bg-slate-800 border-teal-500 text-white'
                        : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span className="truncate">
                      [{rec.index + 1}] {rec.bitHeaderHex} · {rec.label}
                    </span>
                    <span className="shrink-0 text-emerald-400">
                      {rec.hdy2RoundTripOk && rec.coprimeStrideOk ? 'OK' : 'CHK'} ·{' '}
                      {rec.chainHash.slice(0, 10)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
