import React, { useState } from 'react';
import { CoreFusionEdge, CoreFusionNode } from '../types/forensics';

interface CoreFusionViewProps {
  nodes: CoreFusionNode[];
  edges: CoreFusionEdge[];
}

const LAYER_LABELS: Record<CoreFusionNode['layer'], string> = {
  core: 'Orchestration & UI',
  routing: 'Routing & Model Adapters',
  memory: 'Memory, IRDatabase & Recovery',
  bridge: 'Synchronization Bridge',
  endpoint: 'Device Nodes',
};

export const CoreFusionView: React.FC<CoreFusionViewProps> = ({
  nodes,
  edges,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('nexus-core');

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;

  const relatedEdges = selectedNodeId
    ? edges.filter((e) => e.from === selectedNodeId || e.to === selectedNodeId)
    : edges;

  const observedCount = nodes.filter(
    (n) => n.evidenceClass === 'OBSERVED' || n.evidenceClass === 'VERIFIED'
  ).length;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          Output B. Core Fusion Dependency Graph
        </h1>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          <span className="font-mono tabular-nums">
            {observedCount}/{nodes.length} subsystems observed in supplied artifacts
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Historical systems remain separated as PROPOSED until code imports, paths, or commits prove integration.
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Interactive SVG Dependency Graph */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-md overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span>Click any subsystem node to inspect coupling evidence</span>
            <span className="font-mono">Dashed = PROPOSED · Solid = INFERRED/VERIFIED</span>
          </div>

          <div className="erd-grid-bg p-4 overflow-x-auto">
            <svg viewBox="0 0 960 760" className="w-full min-w-[680px] h-auto">
              <defs>
                <marker
                  id="cf-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#64748b" />
                </marker>
                <marker
                  id="cf-arrow-active"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 9 5 L 0 9 z" fill="#0f172a" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const from = nodeMap.get(edge.from);
                const to = nodeMap.get(edge.to);
                if (!from || !to) return null;

                const isHighlighted =
                  !selectedNodeId ||
                  edge.from === selectedNodeId ||
                  edge.to === selectedNodeId;

                const x1 = from.x + 110;
                const y1 = from.y + 34;
                const x2 = to.x + 110;
                const y2 = to.y + 34;

                return (
                  <g key={edge.id} opacity={isHighlighted ? 1 : 0.2}>
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={isHighlighted && selectedNodeId ? '#0f172a' : '#94a3b8'}
                      strokeWidth={isHighlighted && selectedNodeId ? 2 : 1.4}
                      strokeDasharray={edge.evidenceClass === 'PROPOSED' ? '5 4' : undefined}
                      markerEnd={
                        isHighlighted && selectedNodeId
                          ? 'url(#cf-arrow-active)'
                          : 'url(#cf-arrow)'
                      }
                    />
                  </g>
                );
              })}

              {nodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isObserved =
                  node.evidenceClass === 'OBSERVED' || node.evidenceClass === 'VERIFIED';

                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    onClick={() => setSelectedNodeId(node.id)}
                    className="cursor-pointer"
                  >
                    <rect
                      width={220}
                      height={68}
                      rx={6}
                      fill={isSelected ? '#0f172a' : '#ffffff'}
                      stroke={
                        isSelected
                          ? '#0f172a'
                          : isObserved
                            ? '#0369a1'
                            : '#cbd5e1'
                      }
                      strokeWidth={isSelected ? 2 : 1.25}
                    />
                    <text
                      x={14}
                      y={26}
                      fill={isSelected ? '#ffffff' : '#0f172a'}
                      fontSize={13}
                      fontWeight={600}
                      fontFamily="Plus Jakarta Sans, sans-serif"
                    >
                      {node.label}
                    </text>
                    <text
                      x={14}
                      y={44}
                      fill={isSelected ? '#cbd5e1' : '#64748b'}
                      fontSize={10.5}
                      fontFamily="Public Sans, sans-serif"
                    >
                      {LAYER_LABELS[node.layer]}
                    </text>
                    <text
                      x={206}
                      y={56}
                      textAnchor="end"
                      fill={
                        isSelected
                          ? '#93c5fd'
                          : isObserved
                            ? '#0369a1'
                            : '#94a3b8'
                      }
                      fontSize={10}
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {node.evidenceClass}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-5">
          {selectedNode ? (
            <>
              <div>
                <div className="text-xs text-slate-500">
                  {LAYER_LABELS[selectedNode.layer]} ·{' '}
                  <span className="font-mono font-medium text-slate-800">
                    {selectedNode.evidenceClass}
                  </span>
                </div>
                <h2 className="mt-1 text-base font-semibold text-slate-900">
                  {selectedNode.label}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {selectedNode.description}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Matched Source Artifacts ({selectedNode.matchedArtifacts.length})
                </h3>
                {selectedNode.matchedArtifacts.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No files referencing this subsystem have been ingested yet.
                  </p>
                ) : (
                  <ul className="space-y-1 text-xs font-mono text-slate-700">
                    {selectedNode.matchedArtifacts.map((p) => (
                      <li key={p} className="truncate">
                        {p}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Adjacent Relationships ({relatedEdges.length})
                </h3>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {relatedEdges.map((edge) => (
                    <div key={edge.id} className="p-2.5 text-xs">
                      <div className="font-mono text-slate-900">
                        {edge.from} → {edge.to}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 font-mono">
                        {edge.relation} · {edge.evidenceClass}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                        {edge.mechanism}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
