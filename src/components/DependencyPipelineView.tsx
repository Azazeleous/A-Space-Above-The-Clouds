import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  GitBranch,
  Layers,
  Lock,
  Network,
  Sparkles,
  Terminal,
  Upload,
} from 'lucide-react';
import { ScannedArtifact } from '../types/forensics';
import { DependencyPipelineModel } from '../utils/dependencyPipeline';

interface DependencyPipelineViewProps {
  artifacts: ScannedArtifact[];
  pipeline: DependencyPipelineModel;
  externalFilter?: 'all' | 'enclave' | 'hidden' | 'critical' | 'missing_deps';
  onOpenIntake: () => void;
  onGoToDrive: () => void;
  onSendProjectToXjterm: (projectName: string, snippets: string[]) => void;
  onSendProjectToMindMap: (projectName: string, projectArtifacts: ScannedArtifact[]) => void;
  onSendProjectToPublisher: (projectName: string, projectArtifacts: ScannedArtifact[]) => void;
}

interface AiDepsAnalysis {
  executiveOverview: string;
  enclaveAssessment: string;
  projectStreams: {
    projectName: string;
    purpose: string;
    workflowOrder: string[];
    missingDependencies: string[];
  }[];
}

export const DependencyPipelineView: React.FC<DependencyPipelineViewProps> = ({
  artifacts,
  pipeline,
  externalFilter,
  onOpenIntake,
  onGoToDrive,
  onSendProjectToXjterm,
  onSendProjectToMindMap,
  onSendProjectToPublisher,
}) => {
  const [filter, setFilter] = useState<
    'all' | 'enclave' | 'hidden' | 'critical' | 'missing_deps'
  >(externalFilter ?? 'all');
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState<AiDepsAnalysis | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  React.useEffect(() => {
    if (externalFilter) setFilter(externalFilter);
  }, [externalFilter]);

  const artifactMap = useMemo(
    () => new Map(artifacts.map((a) => [a.id, a])),
    [artifacts]
  );

  const selectedArtifact = selectedArtifactId
    ? artifactMap.get(selectedArtifactId) ?? null
    : null;

  const selectedRelations = useMemo(() => {
    if (!selectedArtifact) {
      return { outgoing: [] as typeof pipeline.edges, incoming: [] as typeof pipeline.edges };
    }
    return {
      outgoing: pipeline.edges.filter((e) => e.sourceId === selectedArtifact.id),
      incoming: pipeline.edges.filter((e) => e.targetArtifactId === selectedArtifact.id),
    };
  }, [selectedArtifact, pipeline.edges]);

  const visibleWorkstreams = useMemo(() => {
    return pipeline.workstreams
      .map((ws) => {
        const filteredIds = ws.artifactIds.filter((id) => {
          const a = artifactMap.get(id);
          if (!a) return false;
          if (filter === 'enclave') return Boolean(a.isEnclave);
          if (filter === 'hidden') return Boolean(a.isHidden);
          if (filter === 'critical') return Boolean(a.isCritical);
          if (filter === 'missing_deps') {
            return pipeline.edges.some((e) => e.sourceId === a.id && !e.resolved);
          }
          return true;
        });
        return { ...ws, artifactIds: filteredIds };
      })
      .filter((ws) => ws.artifactIds.length > 0);
  }, [pipeline.workstreams, pipeline.edges, artifactMap, filter]);

  const handleRunAiAnalysis = async () => {
    if (artifacts.length === 0) return;
    setIsAnalyzing(true);
    setAiError(null);
    try {
      const res = await fetch('/api/gemini/deps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documents: artifacts.slice(0, 60).map((a) => ({
            path: a.path,
            isEnclave: Boolean(a.isEnclave),
            isHidden: Boolean(a.isHidden),
            isCritical: Boolean(a.isCritical),
            refs: a.extractedReferences ?? [],
            keywords: a.keywordHits.map((k) => k.term),
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI dependency synthesis failed.');
      setAiAnalysis(json as AiDepsAnalysis);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to run AI pipeline synthesis.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-3xl">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Enclave & Document Dependency Pipeline
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {pipeline.workstreams.length} project stream(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-amber-800 font-medium">
              {pipeline.enclaveArtifacts.length} enclave doc(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {pipeline.hiddenArtifacts.length} hidden file(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {pipeline.edges.filter((e) => e.resolved).length} resolved link(s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-rose-700">
              {pipeline.unresolvedReferences.length} missing dependency ref(s)
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={artifacts.length === 0 || isAnalyzing}
            onClick={() => void handleRunAiAnalysis()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isAnalyzing ? 'Synthesizing...' : 'Gemini Pipeline Synthesis'}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'all', label: `All (${artifacts.length})` },
              { id: 'enclave', label: `Enclave (${pipeline.enclaveArtifacts.length})` },
              { id: 'hidden', label: `Hidden (${pipeline.hiddenArtifacts.length})` },
              { id: 'critical', label: `Critical (${pipeline.criticalArtifacts.length})` },
              {
                id: 'missing_deps',
                label: `Unresolved Refs (${pipeline.unresolvedReferences.length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {aiError && (
        <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md px-4 py-3">
          {aiError}
        </div>
      )}

      {aiAnalysis && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Gemini Architectural & Enclave Synthesis
            </h2>
            <button
              type="button"
              onClick={() => setAiAnalysis(null)}
              className="text-xs text-slate-500 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            {aiAnalysis.executiveOverview}
          </p>
          <div className="bg-amber-50/70 border border-amber-200 rounded-md p-3 text-xs text-amber-950 leading-relaxed">
            <span className="font-semibold">Enclave assessment: </span>
            {aiAnalysis.enclaveAssessment}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {aiAnalysis.projectStreams.map((ps, idx) => (
              <div
                key={`${ps.projectName}-${idx}`}
                className="border border-slate-200 rounded-md p-3.5 space-y-2"
              >
                <div className="text-xs font-semibold text-slate-900">{ps.projectName}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{ps.purpose}</p>
                {ps.workflowOrder.length > 0 && (
                  <div className="text-[11px] font-mono text-slate-700">
                    Order: {ps.workflowOrder.join(' → ')}
                  </div>
                )}
                {ps.missingDependencies.length > 0 && (
                  <div className="text-[11px] font-mono text-rose-700">
                    Missing: {ps.missingDependencies.join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {artifacts.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-md p-10 text-center space-y-3">
          <Layers className="w-6 h-6 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-900">
            No Google Drive or local documents indexed yet
          </div>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            Run a Full-Drive Deep Crawl in Google Drive Audit or load local files to automatically detect enclave documents, hidden dotfiles, source references, and functional project pipelines.
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onGoToDrive}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <span>Open Google Drive Audit</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenIntake}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Load Local Files</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Functional Project Workstreams */}
          <div className="lg:col-span-2 space-y-5">
            {visibleWorkstreams.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-md p-6 text-xs text-slate-600">
                No audited documents match the selected filter.
              </div>
            ) : (
              visibleWorkstreams.map((ws) => {
                const wsArtifacts = ws.artifactIds
                  .map((id) => artifactMap.get(id))
                  .filter((a): a is ScannedArtifact => Boolean(a));

                return (
                  <div
                    key={ws.id}
                    className="bg-white border border-slate-200 rounded-md overflow-hidden"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">{ws.name}</h2>
                        <div className="text-[11px] font-mono text-slate-600 mt-0.5 flex flex-wrap gap-x-2">
                          <span className="tabular-nums">{wsArtifacts.length} docs</span>
                          {ws.enclaveCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-amber-800">{ws.enclaveCount} enclave</span>
                            </>
                          )}
                          {ws.hiddenCount > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-slate-800">{ws.hiddenCount} hidden</span>
                            </>
                          )}
                          {ws.missingDeps.length > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-rose-700">
                                {ws.missingDeps.length} unresolved ref(s)
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onSendProjectToXjterm(
                              ws.name,
                              wsArtifacts
                                .slice(0, 5)
                                .map((a) => `File: ${a.path}\n${a.excerptPreview || a.notes}`)
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 cursor-pointer"
                        >
                          <Terminal className="w-3 h-3" />
                          <span>xjterm</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSendProjectToMindMap(ws.name, wsArtifacts)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 cursor-pointer"
                        >
                          <Network className="w-3 h-3" />
                          <span>Mind Map</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onSendProjectToPublisher(ws.name, wsArtifacts)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 cursor-pointer"
                        >
                          <BookOpen className="w-3 h-3" />
                          <span>EPUB / Sphinx</span>
                        </button>
                      </div>
                    </div>

                    {/* Ordered Pipeline Rows */}
                    <div className="divide-y divide-slate-200">
                      {wsArtifacts.map((doc, idx) => {
                        const outCount = pipeline.edges.filter(
                          (e) => e.sourceId === doc.id
                        ).length;
                        const inCount = pipeline.edges.filter(
                          (e) => e.targetArtifactId === doc.id
                        ).length;
                        const isSelected = selectedArtifactId === doc.id;

                        return (
                          <button
                            key={doc.id}
                            type="button"
                            onClick={() => setSelectedArtifactId(doc.id)}
                            className={`w-full text-left px-4 py-3 flex items-start justify-between gap-4 transition-colors cursor-pointer ${
                              isSelected ? 'bg-slate-100' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-mono text-slate-400 tabular-nums shrink-0">
                                  {String(idx + 1).padStart(2, '0')}.
                                </span>
                                <span className="font-mono font-medium text-slate-900 truncate">
                                  {doc.name}
                                </span>
                                {doc.isEnclave && (
                                  <span className="font-mono text-[10px] font-semibold text-amber-800 shrink-0">
                                    ENCLAVE
                                  </span>
                                )}
                                {doc.isHidden && (
                                  <span className="font-mono text-[10px] font-semibold text-slate-600 shrink-0">
                                    HIDDEN
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-slate-500 truncate pl-7">
                                {doc.path}
                              </div>
                            </div>

                            <div className="font-mono text-[11px] tabular-nums text-slate-600 shrink-0 text-right">
                              <div>{outCount} out · {inCount} in</div>
                              <div className="text-[10px] text-slate-400">
                                {doc.sha256.slice(0, 10)}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Dependency & Source Inspector */}
          <aside className="bg-white border border-slate-200 rounded-md p-5 space-y-5 sticky top-20">
            {selectedArtifact ? (
              <>
                <div>
                  <div className="text-xs font-mono text-slate-500 flex flex-wrap gap-x-1.5">
                    <span>{selectedArtifact.evidenceClass}</span>
                    {selectedArtifact.isEnclave && (
                      <>
                        <span>·</span>
                        <span className="text-amber-800 font-medium">ENCLAVE</span>
                      </>
                    )}
                    {selectedArtifact.isHidden && (
                      <>
                        <span>·</span>
                        <span>HIDDEN</span>
                      </>
                    )}
                  </div>
                  <h2 className="mt-1 font-mono text-sm font-semibold text-slate-900 break-all">
                    {selectedArtifact.name}
                  </h2>
                  <p className="mt-1 font-mono text-[11px] text-slate-500 break-all">
                    {selectedArtifact.path}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-900 mb-2 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-slate-500" />
                    <span>Depends On ({selectedRelations.outgoing.length})</span>
                  </h3>
                  {selectedRelations.outgoing.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No outgoing file or module references extracted.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-md text-xs">
                      {selectedRelations.outgoing.map((edge) => (
                        <div key={edge.id} className="p-2.5">
                          <div className="font-mono text-slate-900 break-all">
                            {edge.referenceText}
                          </div>
                          <div
                            className={`mt-0.5 font-mono text-[10px] ${
                              edge.resolved ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {edge.resolved
                              ? `RESOLVED → ${edge.targetPath}`
                              : 'MISSING SOURCE DEPENDENCY'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-900 mb-2">
                    Required By ({selectedRelations.incoming.length})
                  </h3>
                  {selectedRelations.incoming.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No other indexed documents reference this file yet.
                    </p>
                  ) : (
                    <ul className="space-y-1 text-xs font-mono text-slate-700">
                      {selectedRelations.incoming.map((edge) => (
                        <li key={edge.id} className="truncate">
                          ← {edge.sourcePath}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {selectedArtifact.excerptPreview && (
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 mb-1.5 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>Redacted Document Excerpt</span>
                    </h3>
                    <pre className="text-[11px] font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5 max-h-48 overflow-auto whitespace-pre-wrap break-words">
                      {selectedArtifact.excerptPreview}
                    </pre>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3 text-xs text-slate-600">
                <h2 className="text-sm font-semibold text-slate-900">
                  Dependency Chain Inspector
                </h2>
                <p className="leading-relaxed">
                  Select any document in a project stream to inspect its upstream source dependencies, reverse links from other documents, and redacted content preview.
                </p>
                {pipeline.unresolvedReferences.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <div className="font-semibold text-rose-800">
                      Top Unresolved Dependencies
                    </div>
                    {pipeline.unresolvedReferences.slice(0, 8).map((u) => (
                      <div key={u.reference} className="font-mono text-[11px] text-slate-700">
                        {u.reference}{' '}
                        <span className="text-slate-400">
                          (needed by {u.requiredBy.length})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
