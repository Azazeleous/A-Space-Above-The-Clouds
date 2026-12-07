import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  KeyRound,
  Link2,
  Lock,
  Maximize2,
  Search,
  ShieldAlert,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  generateMermaidErDiagram,
  generateSanitizedSqlDdl,
} from '../data/irDatabaseSchema';
import {
  ErdCluster,
  ErdRelationship,
  ErdTable,
} from '../types/forensics';

interface ErdWorkspaceProps {
  tables: ErdTable[];
  relationships: ErdRelationship[];
  observedTableCount: number;
  externalSelectedTableId?: string | null;
  onOpenIntake: () => void;
}

const CLUSTER_LABELS: Record<ErdCluster | 'all', string> = {
  all: 'All Entities',
  topology: 'Topology',
  memory: 'Memory Fabric',
  telemetry: 'Telemetry & Sync',
  provenance: 'Provenance',
  recovery: 'Recovery & Routing',
};

const CLUSTER_ACCENT: Record<ErdCluster, { border: string; headerBg: string; tagText: string }> = {
  topology: {
    border: '#1e3a5f',
    headerBg: '#eff6ff',
    tagText: '#1e3a5f',
  },
  memory: {
    border: '#0f766e',
    headerBg: '#f0fdfa',
    tagText: '#0f766e',
  },
  telemetry: {
    border: '#334155',
    headerBg: '#f1f5f9',
    tagText: '#334155',
  },
  provenance: {
    border: '#7c2d12',
    headerBg: '#fff7ed',
    tagText: '#9a3412',
  },
  recovery: {
    border: '#475569',
    headerBg: '#f8fafc',
    tagText: '#475569',
  },
};

function getTableHeight(table: ErdTable): number {
  return 54 + table.columns.length * 29 + 14;
}

function getColumnAnchorY(table: ErdTable, colName: string): number {
  const idx = table.columns.findIndex((c) => c.name === colName);
  const safeIdx = idx >= 0 ? idx : 0;
  return table.y + 54 + safeIdx * 29 + 14;
}

function buildConnectorPath(
  fromTable: ErdTable,
  fromCol: string,
  toTable: ErdTable,
  toCol: string,
  indexOffset: number
): { path: string; midX: number; midY: number; startX: number; startY: number; endX: number; endY: number } {
  const startY = getColumnAnchorY(fromTable, fromCol);
  const endY = getColumnAnchorY(toTable, toCol);

  const fromCenterX = fromTable.x + fromTable.width / 2;
  const toCenterX = toTable.x + toTable.width / 2;

  let startX: number;
  let endX: number;
  let c1x: number;
  let c2x: number;

  if (Math.abs(fromCenterX - toCenterX) < 120) {
    // Stacked vertically: route nicely out the right side
    startX = fromTable.x + fromTable.width;
    endX = toTable.x + toTable.width;
    const bulge = 46 + (indexOffset % 3) * 18;
    c1x = Math.max(startX, endX) + bulge;
    c2x = c1x;
  } else if (fromCenterX < toCenterX) {
    startX = fromTable.x + fromTable.width;
    endX = toTable.x;
    const dx = Math.max(48, Math.abs(endX - startX) * 0.45);
    c1x = startX + dx;
    c2x = endX - dx;
  } else {
    startX = fromTable.x;
    endX = toTable.x + toTable.width;
    const dx = Math.max(48, Math.abs(startX - endX) * 0.45);
    c1x = startX - dx;
    c2x = endX + dx;
  }

  const path = `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;
  const midX = 0.125 * startX + 0.375 * c1x + 0.375 * c2x + 0.125 * endX;
  const midY = 0.5 * (startY + endY);

  return { path, midX, midY, startX, startY, endX, endY };
}

export const ErdWorkspace: React.FC<ErdWorkspaceProps> = ({
  tables,
  relationships,
  observedTableCount,
  externalSelectedTableId,
  onOpenIntake,
}) => {
  const [clusterFilter, setClusterFilter] = useState<ErdCluster | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTableId, setSelectedTableId] = useState<string | null>('provenance_records');
  const [selectedRelId, setSelectedRelId] = useState<string | null>(null);
  const [highlightRedacted, setHighlightRedacted] = useState(true);
  const [codeDrawer, setCodeDrawer] = useState<'none' | 'sql' | 'mermaid'>('none');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (externalSelectedTableId) {
      setClusterFilter('all');
      setSearchQuery('');
      setSelectedTableId(externalSelectedTableId);
      setSelectedRelId(null);
    }
  }, [externalSelectedTableId]);

  const [zoom, setZoom] = useState(0.68);
  const [pan, setPan] = useState({ x: 16, y: 12 });
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const tableMap = useMemo(() => {
    const map = new Map<string, ErdTable>();
    for (const t of tables) {
      map.set(t.id, t);
      map.set(t.name, t);
    }
    return map;
  }, [tables]);

  const filteredTableIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return new Set(
      tables
        .filter((t) => {
          if (clusterFilter !== 'all' && t.cluster !== clusterFilter) return false;
          if (!q) return true;
          return (
            t.name.toLowerCase().includes(q) ||
            t.summary.toLowerCase().includes(q) ||
            t.columns.some(
              (c) =>
                c.name.toLowerCase().includes(q) ||
                c.description.toLowerCase().includes(q)
            )
          );
        })
        .map((t) => t.id)
    );
  }, [tables, clusterFilter, searchQuery]);

  const connectedTableIds = useMemo(() => {
    const set = new Set<string>();
    if (selectedTableId) {
      set.add(selectedTableId);
      for (const rel of relationships) {
        if (rel.fromTable === selectedTableId) set.add(rel.toTable);
        if (rel.toTable === selectedTableId) set.add(rel.fromTable);
      }
    } else if (selectedRelId) {
      const rel = relationships.find((r) => r.id === selectedRelId);
      if (rel) {
        set.add(rel.fromTable);
        set.add(rel.toTable);
      }
    }
    return set;
  }, [selectedTableId, selectedRelId, relationships]);

  const totalRedactedCols = useMemo(
    () =>
      tables.reduce(
        (acc, t) => acc + t.columns.filter((c) => Boolean(c.redacted)).length,
        0
      ),
    [tables]
  );

  const selectedTable = selectedTableId ? tableMap.get(selectedTableId) ?? null : null;
  const selectedRel = selectedRelId
    ? relationships.find((r) => r.id === selectedRelId) ?? null
    : null;

  const selectedTableRelations = useMemo(() => {
    if (!selectedTable) return { outgoing: [] as ErdRelationship[], incoming: [] as ErdRelationship[] };
    return {
      outgoing: relationships.filter((r) => r.fromTable === selectedTable.name),
      incoming: relationships.filter((r) => r.toTable === selectedTable.name),
    };
  }, [selectedTable, relationships]);

  const codeOutput = useMemo(() => {
    if (codeDrawer === 'sql') return generateSanitizedSqlDdl(tables);
    if (codeDrawer === 'mermaid') return generateMermaidErDiagram(tables, relationships);
    return '';
  }, [codeDrawer, tables, relationships]);

  const handleCopyCode = async () => {
    if (!codeOutput) return;
    await navigator.clipboard.writeText(codeOutput);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadCode = () => {
    if (!codeOutput) return;
    const ext = codeDrawer === 'sql' ? 'sql' : 'mmd';
    const blob = new Blob([codeOutput], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `irdatabase-sanitized-schema.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-erd-interactive="true"]')) return;
    isDraggingRef.current = true;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => {
    isDraggingRef.current = false;
  };

  const resetViewport = () => {
    setZoom(0.68);
    setPan({ x: 16, y: 12 });
  };

  const canvasHeight = Math.max(
    1260,
    ...tables.map((t) => t.y + getTableHeight(t) + 80)
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Top context strip */}
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              IRDatabase Historical Telemetry Schema
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
              <span className="font-mono font-medium text-amber-800">
                {observedTableCount > 0 ? 'PARTIALLY OBSERVED' : 'PROPOSED REFERENCE SCHEMA'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{tables.length} entities</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{relationships.length} relational links</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-rose-700 font-medium">
                {totalRedactedCols} PII/credential columns redacted
              </span>
              {observedTableCount === 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenIntake}
                    className="text-slate-900 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                  >
                    Load .sqlite / .db / .sql artifacts to verify
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setHighlightRedacted((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                highlightRedacted
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{highlightRedacted ? 'Redaction Audit On' : 'Redaction Audit Off'}</span>
            </button>

            <button
              type="button"
              onClick={() => setCodeDrawer((d) => (d === 'sql' ? 'none' : 'sql'))}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                codeDrawer === 'sql'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Sanitized SQL</span>
            </button>

            <button
              type="button"
              onClick={() => setCodeDrawer((d) => (d === 'mermaid' ? 'none' : 'mermaid'))}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                codeDrawer === 'mermaid'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>Mermaid ERD</span>
            </button>
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(Object.keys(CLUSTER_LABELS) as (ErdCluster | 'all')[]).map((cluster) => (
              <button
                key={cluster}
                type="button"
                onClick={() => setClusterFilter(cluster)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  clusterFilter === cluster
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {CLUSTER_LABELS[cluster]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter tables or columns..."
                className="w-56 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-400"
              />
            </div>

            <div className="flex items-center border border-slate-200 rounded-md bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
                className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-xs font-mono tabular-nums text-slate-700 border-x border-slate-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.25, Number((z + 0.1).toFixed(2))))}
                className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                className="p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 border-l border-slate-200 cursor-pointer"
                title="Reset zoom and position"
                aria-label="Reset zoom and position"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Optional Sanitized SQL / Mermaid Drawer */}
      {codeDrawer !== 'none' && (
        <div className="bg-slate-950 text-slate-100 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center justify-between gap-4 mb-2">
            <div className="text-xs text-slate-300 font-medium">
              {codeDrawer === 'sql'
                ? 'Sanitized IRDatabase SQLite / PostgreSQL DDL (All PII & Credentials Omitted)'
                : 'Mermaid ER Diagram Syntax (Redacted Column Metadata)'}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .{codeDrawer === 'sql' ? 'sql' : 'mmd'}</span>
              </button>
            </div>
          </div>
          <pre className="max-h-60 overflow-auto text-xs font-mono leading-relaxed text-slate-200 bg-slate-900/80 border border-slate-800 rounded-md p-3">
            {codeOutput}
          </pre>
        </div>
      )}

      {/* Main Split: Interactive ERD Canvas + Right Entity Inspector */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-[640px] overflow-hidden">
        {/* Interactive Canvas */}
        <div
          className="relative flex-1 erd-grid-bg overflow-hidden select-none cursor-grab active:cursor-grabbing min-h-[540px]"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {/* Quick-Focus Bar for the 5 Core Requested Entities */}
          <div
            data-erd-interactive="true"
            className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-md px-2.5 py-1.5 text-xs shadow-xs"
          >
            <span className="text-slate-500 mr-1">Focus entity:</span>
            {['nodes', 'devices', 'memory_segments', 'events', 'provenance_records'].map(
              (id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSelectedTableId(id);
                    setSelectedRelId(null);
                  }}
                  className={`px-2 py-0.5 font-mono rounded-sm transition-colors cursor-pointer ${
                    selectedTableId === id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {id}
                </button>
              )
            )}
            {(selectedTableId || selectedRelId) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedTableId(null);
                  setSelectedRelId(null);
                }}
                className="ml-1 px-2 py-0.5 text-slate-500 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {/* Transformable Stage */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              width: 1680,
              height: canvasHeight,
            }}
            className="relative"
          >
            {/* Relationship Lines Layer */}
            <svg
              width={1680}
              height={canvasHeight}
              className="absolute inset-0 pointer-events-none"
            >
              <defs>
                <marker
                  id="arrow-default"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 8 5 L 0 9 z" fill="#94a3b8" />
                </marker>
                <marker
                  id="arrow-active"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 8 5 L 0 9 z" fill="#1e3a5f" />
                </marker>
              </defs>

              {relationships.map((rel, idx) => {
                const fromT = tableMap.get(rel.fromTable);
                const toT = tableMap.get(rel.toTable);
                if (!fromT || !toT) return null;

                const bothVisible =
                  filteredTableIds.has(fromT.id) && filteredTableIds.has(toT.id);
                if (!bothVisible) return null;

                const isHighlighted =
                  selectedRelId === rel.id ||
                  (selectedTableId !== null &&
                    (rel.fromTable === selectedTableId || rel.toTable === selectedTableId));
                const isDimmed =
                  (selectedTableId !== null || selectedRelId !== null) && !isHighlighted;

                const geom = buildConnectorPath(
                  fromT,
                  rel.fromColumn,
                  toT,
                  rel.toColumn,
                  idx
                );

                return (
                  <g
                    key={rel.id}
                    data-erd-interactive="true"
                    className="pointer-events-auto cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedRelId(rel.id);
                      setSelectedTableId(null);
                    }}
                    opacity={isDimmed ? 0.16 : 1}
                  >
                    {/* Wider invisible hit target */}
                    <path
                      d={geom.path}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                    />
                    <path
                      d={geom.path}
                      fill="none"
                      stroke={isHighlighted ? '#1e3a5f' : '#94a3b8'}
                      strokeWidth={isHighlighted ? 2.4 : 1.35}
                      strokeDasharray={rel.evidenceClass === 'PROPOSED' && !isHighlighted ? '5 4' : undefined}
                      markerEnd={isHighlighted ? 'url(#arrow-active)' : 'url(#arrow-default)'}
                    />
                    {isHighlighted && (
                      <g transform={`translate(${geom.midX}, ${geom.midY})`}>
                        <rect
                          x={-54}
                          y={-11}
                          width={108}
                          height={22}
                          rx={4}
                          fill="#0f172a"
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fill="#ffffff"
                          fontSize={10}
                          fontFamily="IBM Plex Mono, monospace"
                        >
                          {rel.cardinality} · {rel.label.slice(0, 14)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* Entity Cards Layer */}
            {tables.map((table) => {
              if (!filteredTableIds.has(table.id)) return null;

              const isSelected = selectedTableId === table.id;
              const isConnected = connectedTableIds.has(table.id);
              const isDimmed =
                (selectedTableId !== null || selectedRelId !== null) && !isConnected;
              const style = CLUSTER_ACCENT[table.cluster];
              const redactedInTable = table.columns.filter((c) => Boolean(c.redacted)).length;

              return (
                <div
                  key={table.id}
                  data-erd-interactive="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedTableId(table.id);
                    setSelectedRelId(null);
                  }}
                  style={{
                    left: table.x,
                    top: table.y,
                    width: table.width,
                    borderColor: isSelected ? '#0f172a' : style.border,
                    opacity: isDimmed ? 0.34 : 1,
                  }}
                  className={`absolute bg-white rounded-md border transition-opacity cursor-pointer ${
                    isSelected ? 'ring-2 ring-slate-900/20 shadow-md z-10' : 'shadow-xs'
                  }`}
                >
                  {/* Entity Header */}
                  <div
                    style={{ backgroundColor: style.headerBg }}
                    className="px-3 py-2.5 border-b border-slate-200 rounded-t-md flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold text-slate-900 truncate">
                        {table.name}
                      </div>
                      <div className="text-[11px] text-slate-600 flex items-center gap-1.5">
                        <span style={{ color: style.tagText }} className="font-medium">
                          {CLUSTER_LABELS[table.cluster]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{table.evidenceClass}</span>
                      </div>
                    </div>
                    {redactedInTable > 0 && (
                      <span
                        title={`${redactedInTable} sensitive field(s) redacted`}
                        className="font-mono text-[10px] font-medium text-rose-700 shrink-0"
                      >
                        {redactedInTable} REDACTED
                      </span>
                    )}
                  </div>

                  {/* Entity Columns */}
                  <div className="divide-y divide-slate-100">
                    {table.columns.map((col) => {
                      const isRedacted = Boolean(col.redacted);
                      return (
                        <div
                          key={col.name}
                          className={`px-3 h-[29px] flex items-center justify-between gap-2 text-xs ${
                            isRedacted && highlightRedacted
                              ? 'bg-rose-50/80 text-rose-900'
                              : 'text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="w-5 shrink-0 font-mono text-[10px] font-semibold">
                              {col.isPrimaryKey ? (
                                <span className="text-slate-900">PK</span>
                              ) : col.isForeignKey ? (
                                <span className="text-sky-700">FK</span>
                              ) : isRedacted ? (
                                <Lock className="w-3 h-3 text-rose-600" />
                              ) : (
                                <span className="text-slate-300">·</span>
                              )}
                            </span>
                            <span
                              className={`font-mono truncate ${
                                col.isPrimaryKey
                                  ? 'font-semibold text-slate-900'
                                  : isRedacted
                                    ? 'line-through decoration-rose-400 text-rose-800'
                                    : ''
                              }`}
                            >
                              {col.name}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] shrink-0 text-right">
                            {isRedacted ? (
                              <span className="text-rose-700 font-medium">
                                [{col.redacted}]
                              </span>
                            ) : (
                              <span className="text-slate-500">{col.dataType}</span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Side Inspector */}
        <aside className="w-full lg:w-[370px] shrink-0 bg-white border-t lg:border-t-0 lg:border-l border-slate-200 overflow-y-auto p-5">
          {selectedTable ? (
            <div className="space-y-5">
              <div>
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <span>{CLUSTER_LABELS[selectedTable.cluster]}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono font-medium text-slate-800">
                    {selectedTable.evidenceClass}
                  </span>
                </div>
                <h2 className="mt-1 font-mono text-lg font-semibold text-slate-900">
                  {selectedTable.name}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {selectedTable.summary}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                  <span className="font-medium text-slate-900">Telemetry role: </span>
                  {selectedTable.telemetryRole}
                </p>
                {selectedTable.sourceArtifact && (
                  <div className="mt-2 text-xs font-mono text-emerald-800">
                    Observed in: {selectedTable.sourceArtifact}
                  </div>
                )}
              </div>

              {/* Relational Links */}
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Relational Links ({selectedTableRelations.outgoing.length + selectedTableRelations.incoming.length})
                </h3>
                <div className="space-y-1.5">
                  {selectedTableRelations.outgoing.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => setSelectedTableId(rel.toTable)}
                      className="w-full text-left px-2.5 py-2 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-900">
                          {rel.fromColumn} → {rel.toTable}.{rel.toColumn}
                        </span>
                        <span className="text-slate-500">{rel.cardinality}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {rel.label} · {rel.evidenceClass}
                      </div>
                    </button>
                  ))}
                  {selectedTableRelations.incoming.map((rel) => (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => setSelectedTableId(rel.fromTable)}
                      className="w-full text-left px-2.5 py-2 rounded-md border border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-slate-900">
                          ← {rel.fromTable}.{rel.fromColumn}
                        </span>
                        <span className="text-slate-500">{rel.cardinality}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {rel.label} · {rel.evidenceClass}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Column Metadata & Redaction Details */}
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  Columns & Redaction Policy ({selectedTable.columns.length})
                </h3>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md overflow-hidden">
                  {selectedTable.columns.map((col) => (
                    <div
                      key={col.name}
                      className={`p-2.5 text-xs ${
                        col.redacted ? 'bg-rose-50/70' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-medium text-slate-900 flex items-center gap-1.5">
                          {col.isPrimaryKey && <KeyRound className="w-3 h-3 text-slate-700" />}
                          {col.redacted && <ShieldAlert className="w-3 h-3 text-rose-700" />}
                          <span>{col.name}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {col.redacted ? `REDACTED:${col.redacted}` : col.dataType}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {col.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : selectedRel ? (
            <div className="space-y-4">
              <div className="text-xs text-slate-500">
                Foreign-Key Relationship · <span className="font-mono">{selectedRel.evidenceClass}</span>
              </div>
              <h2 className="font-mono text-base font-semibold text-slate-900">
                {selectedRel.label}
              </h2>
              <div className="border border-slate-200 rounded-md p-3 space-y-2 text-xs font-mono bg-slate-50">
                <div>
                  <span className="text-slate-500">From: </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTableId(selectedRel.fromTable);
                      setSelectedRelId(null);
                    }}
                    className="text-slate-900 underline underline-offset-2 cursor-pointer"
                  >
                    {selectedRel.fromTable}.{selectedRel.fromColumn}
                  </button>
                </div>
                <div>
                  <span className="text-slate-500">To: </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTableId(selectedRel.toTable);
                      setSelectedRelId(null);
                    }}
                    className="text-slate-900 underline underline-offset-2 cursor-pointer"
                  >
                    {selectedRel.toTable}.{selectedRel.toColumn}
                  </button>
                </div>
                <div>
                  <span className="text-slate-500">Cardinality: </span>
                  <span className="text-slate-900">{selectedRel.cardinality}</span>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">
                {selectedRel.telemetrySemantics}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Schema Inspection & Redaction Guard
              </h2>
              <p className="text-xs leading-relaxed text-slate-600">
                Select any entity card or connector line on the ERD canvas to inspect primary keys, foreign-key telemetry links, and redacted credential metadata.
              </p>
              <div className="border border-slate-200 rounded-md divide-y divide-slate-200 text-xs">
                <div className="p-3 flex items-center justify-between">
                  <span className="text-slate-600">Total entities</span>
                  <span className="font-mono font-medium tabular-nums text-slate-900">{tables.length}</span>
                </div>
                <div className="p-3 flex items-center justify-between">
                  <span className="text-slate-600">Foreign-key relations</span>
                  <span className="font-mono font-medium tabular-nums text-slate-900">{relationships.length}</span>
                </div>
                <div className="p-3 flex items-center justify-between">
                  <span className="text-slate-600">Redacted PII/secret fields</span>
                  <span className="font-mono font-medium tabular-nums text-rose-700">{totalRedactedCols}</span>
                </div>
              </div>
              <div className="text-xs text-slate-600 space-y-1.5">
                <div className="font-medium text-slate-900">Redacted Schema Categories</div>
                <p className="leading-relaxed">
                  Passwords, API keys, OAuth tokens, private keys, cookies, SSNs, operator emails, and hardware serials are masked automatically in the diagram, SQL DDL export, and Mermaid schema.
                </p>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
