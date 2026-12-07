import React, { useRef, useState } from 'react';
import {
  Download,
  Film,
  Grid,
  Image as ImageIcon,
  Link2,
  Music,
  Plus,
  Trash2,
  Upload,
  UploadCloud,
} from 'lucide-react';
import {
  CustomSpriteSheet,
  MediaAsset,
  MindMapEdge,
  MindMapNode,
  SpriteKey,
} from '../types/forensics';
import { computeSha256Hex } from '../utils/forensicScanner';

interface MindMapMediaViewProps {
  nodes: MindMapNode[];
  edges: MindMapEdge[];
  mediaAssets: MediaAsset[];
  spriteSheets: CustomSpriteSheet[];
  driveAccessToken: string | null;
  onUpdateNodes: (nodes: MindMapNode[]) => void;
  onUpdateEdges: (edges: MindMapEdge[]) => void;
  onAddMediaAssets: (assets: MediaAsset[]) => void;
  onAddSpriteSheet: (sheet: CustomSpriteSheet) => void;
  onSaveMindMapToDrive: (filename: string, mimeType: string, blob: Blob) => Promise<void>;
}

const SPRITE_META: Record<
  SpriteKey,
  { label: string; bg: string; stroke: string; glyph: string }
> = {
  enclave: { label: 'Enclave', bg: '#fffbeb', stroke: '#b45309', glyph: 'ENC' },
  core: { label: 'Nexus Core', bg: '#eff6ff', stroke: '#1e3a5f', glyph: 'COR' },
  bridge: { label: 'Sovereign Link', bg: '#f0fdfa', stroke: '#0f766e', glyph: 'LNK' },
  database: { label: 'IRDatabase', bg: '#f1f5f9', stroke: '#334155', glyph: 'DB' },
  script: { label: 'Script / CLI', bg: '#f8fafc', stroke: '#0f172a', glyph: 'SH' },
  media: { label: 'Media Asset', bg: '#fdf4ff', stroke: '#86198f', glyph: 'MED' },
  agent: { label: 'Stagehand AI', bg: '#ecfeff', stroke: '#0e7490', glyph: 'AI' },
  artifact: { label: 'Document', bg: '#ffffff', stroke: '#475569', glyph: 'DOC' },
  warning: { label: 'Gap / Alert', bg: '#fff1f2', stroke: '#be123c', glyph: 'GAP' },
};

const SPRITE_KEYS = Object.keys(SPRITE_META) as SpriteKey[];

export const MindMapMediaView: React.FC<MindMapMediaViewProps> = ({
  nodes,
  edges,
  mediaAssets,
  spriteSheets,
  driveAccessToken,
  onUpdateNodes,
  onUpdateEdges,
  onAddMediaAssets,
  onAddSpriteSheet,
  onSaveMindMapToDrive,
}) => {
  const [subTab, setSubTab] = useState<'mindmap' | 'media' | 'sprites'>('mindmap');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(nodes[0]?.id ?? null);
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [newNodeSprite, setNewNodeSprite] = useState<SpriteKey>('artifact');
  const [linkTargetId, setLinkTargetId] = useState<string>('');

  // Custom sprite sheet slicer inputs
  const [sheetCols, setSheetCols] = useState(4);
  const [sheetRows, setSheetRows] = useState(4);
  const [activeSheetId, setActiveSheetId] = useState<string | null>(
    spriteSheets[0]?.id ?? null
  );

  const draggingNodeRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const spriteInputRef = useRef<HTMLInputElement | null>(null);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sheetMap = new Map(spriteSheets.map((s) => [s.id, s]));

  const handleNodePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    node: MindMapNode
  ) => {
    e.stopPropagation();
    setSelectedNodeId(node.id);
    draggingNodeRef.current = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleNodePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = draggingNodeRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    onUpdateNodes(
      nodes.map((n) =>
        n.id === drag.id
          ? {
              ...n,
              x: Math.max(16, Math.round(drag.origX + dx)),
              y: Math.max(16, Math.round(drag.origY + dy)),
            }
          : n
      )
    );
  };

  const handleNodePointerUp = () => {
    draggingNodeRef.current = null;
  };

  const handleAddNode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNodeLabel.trim()) return;
    const id = `mm-${Date.now().toString(36)}`;
    const anchor = selectedNode ?? { x: 260, y: 160 };
    const created: MindMapNode = {
      id,
      label: newNodeLabel.trim(),
      spriteKey: newNodeSprite,
      x: Math.min(760, anchor.x + 170),
      y: Math.min(460, anchor.y + (nodes.length % 3) * 70 - 50),
      category: SPRITE_META[newNodeSprite].label,
      notes: 'Created on Nexus Mind Map canvas.',
    };
    onUpdateNodes([...nodes, created]);
    if (selectedNode) {
      onUpdateEdges([
        ...edges,
        {
          id: `edge-${Date.now().toString(36)}`,
          from: selectedNode.id,
          to: id,
          label: 'links_to',
        },
      ]);
    }
    setSelectedNodeId(id);
    setNewNodeLabel('');
  };

  const handleUploadMedia = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const created: MediaAsset[] = [];
    for (const file of Array.from(files)) {
      const buffer = await file.arrayBuffer();
      const sha256 = await computeSha256Hex(buffer);
      const kind: MediaAsset['kind'] = file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('audio/')
          ? 'audio'
          : file.type.startsWith('video/')
            ? 'video'
            : 'diagram';

      created.push({
        id: `med-${sha256.slice(0, 10)}`,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        kind,
        source: 'local',
        previewUrl: URL.createObjectURL(file),
        byteSize: file.size,
        sha256,
        tags: [kind],
        addedUtc: new Date().toISOString(),
      });
    }
    onAddMediaAssets(created);
  };

  const handleUploadSpriteSheet = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const sheet: CustomSpriteSheet = {
      id: `sheet-${Date.now().toString(36)}`,
      name: file.name,
      imageUrl: URL.createObjectURL(file),
      cols: Math.max(1, Math.min(16, sheetCols)),
      rows: Math.max(1, Math.min(16, sheetRows)),
    };
    onAddSpriteSheet(sheet);
    setActiveSheetId(sheet.id);
  };

  const exportMindMapJsonBlob = () =>
    new Blob(
      [
        JSON.stringify(
          {
            exportedUtc: new Date().toISOString(),
            nodes,
            edges,
            mediaCount: mediaAssets.length,
          },
          null,
          2
        ),
      ],
      { type: 'application/json' }
    );

  const handleExportJson = () => {
    const blob = exportMindMapJsonBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexus-mindmap-sprites.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeSheet = activeSheetId ? sheetMap.get(activeSheetId) ?? null : null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Mind Map, Sprite Atlas & Media Vault
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">{nodes.length} node(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{edges.length} link(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{mediaAssets.length} media asset(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{spriteSheets.length} custom sprite sheet(s)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Map (.json)</span>
          </button>
          {driveAccessToken && (
            <button
              type="button"
              onClick={() =>
                void onSaveMindMapToDrive(
                  `nexus-mindmap-${new Date().toISOString().slice(0, 10)}.json`,
                  'application/json',
                  exportMindMapJsonBlob()
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Save Map to Drive</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {(
          [
            { id: 'mindmap', label: 'Interactive Mind Map' },
            { id: 'sprites', label: `Sprite Sheet Slicer (${spriteSheets.length})` },
            { id: 'media', label: `Media Vault (${mediaAssets.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {subTab === 'mindmap' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Interactive Mind Map Stage */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-md overflow-hidden">
            <form
              onSubmit={handleAddNode}
              className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                value={newNodeLabel}
                onChange={(e) => setNewNodeLabel(e.target.value)}
                placeholder="New node label (connects to selected node)..."
                className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
              />
              <select
                value={newNodeSprite}
                onChange={(e) => setNewNodeSprite(e.target.value as SpriteKey)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
              >
                {SPRITE_KEYS.map((k) => (
                  <option key={k} value={k}>
                    Sprite: {SPRITE_META[k].label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Node</span>
              </button>
            </form>

            <div className="relative erd-grid-bg h-[540px] overflow-auto select-none">
              <div className="relative w-[1040px] h-[540px]">
                {/* Edges SVG */}
                <svg width={1040} height={540} className="absolute inset-0 pointer-events-none">
                  {edges.map((edge) => {
                    const a = nodeMap.get(edge.from);
                    const b = nodeMap.get(edge.to);
                    if (!a || !b) return null;
                    const x1 = a.x + 88;
                    const y1 = a.y + 30;
                    const x2 = b.x + 88;
                    const y2 = b.y + 30;
                    const active =
                      selectedNodeId === edge.from || selectedNodeId === edge.to;
                    return (
                      <line
                        key={edge.id}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={active ? '#0f172a' : '#94a3b8'}
                        strokeWidth={active ? 2 : 1.3}
                      />
                    );
                  })}
                </svg>

                {/* Draggable Sprite Nodes */}
                {nodes.map((node) => {
                  const meta = SPRITE_META[node.spriteKey] ?? SPRITE_META.artifact;
                  const isSelected = selectedNodeId === node.id;
                  const customSheet = node.customSprite
                    ? sheetMap.get(node.customSprite.sheetId)
                    : null;

                  return (
                    <div
                      key={node.id}
                      onPointerDown={(e) => handleNodePointerDown(e, node)}
                      onPointerMove={handleNodePointerMove}
                      onPointerUp={handleNodePointerUp}
                      onPointerCancel={handleNodePointerUp}
                      style={{
                        left: node.x,
                        top: node.y,
                        borderColor: isSelected ? '#0f172a' : meta.stroke,
                        backgroundColor: '#ffffff',
                      }}
                      className={`absolute w-[184px] rounded-md border px-2.5 py-2 flex items-center gap-2.5 cursor-grab active:cursor-grabbing ${
                        isSelected ? 'ring-2 ring-slate-900/20 shadow-md z-10' : 'shadow-xs'
                      }`}
                    >
                      {/* Sprite Tile Slot */}
                      {customSheet && node.customSprite ? (
                        <div
                          className="w-9 h-9 rounded-sm border border-slate-200 shrink-0"
                          style={{
                            backgroundImage: `url(${customSheet.imageUrl})`,
                            backgroundSize: `${customSheet.cols * 100}% ${customSheet.rows * 100}%`,
                            backgroundPosition: `${
                              customSheet.cols > 1
                                ? (node.customSprite.col / (customSheet.cols - 1)) * 100
                                : 0
                            }% ${
                              customSheet.rows > 1
                                ? (node.customSprite.row / (customSheet.rows - 1)) * 100
                                : 0
                            }%`,
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            backgroundColor: meta.bg,
                            borderColor: meta.stroke,
                            color: meta.stroke,
                          }}
                          className="w-9 h-9 rounded-sm border flex items-center justify-center font-mono text-[10px] font-bold shrink-0"
                        >
                          {meta.glyph}
                        </div>
                      )}

                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {node.label}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {node.category}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Node & Sprite Inspector */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-md p-5 space-y-4 text-xs">
            {selectedNode ? (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-[11px] text-slate-500">
                      Node ({selectedNode.x}, {selectedNode.y})
                    </div>
                    <h2 className="text-sm font-semibold text-slate-900 mt-0.5">
                      {selectedNode.label}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateNodes(nodes.filter((n) => n.id !== selectedNode.id));
                      onUpdateEdges(
                        edges.filter(
                          (e) => e.from !== selectedNode.id && e.to !== selectedNode.id
                        )
                      );
                      setSelectedNodeId(null);
                    }}
                    className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer"
                    aria-label="Delete node"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="font-medium text-slate-900 block">Label</label>
                  <input
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) =>
                      onUpdateNodes(
                        nodes.map((n) =>
                          n.id === selectedNode.id ? { ...n, label: e.target.value } : n
                        )
                      )
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md"
                  />
                </div>

                {/* Built-in Sprite Atlas Picker */}
                <div className="space-y-1.5">
                  <div className="font-medium text-slate-900">Built-In Sprite Tile</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {SPRITE_KEYS.map((key) => {
                      const m = SPRITE_META[key];
                      const active =
                        !selectedNode.customSprite && selectedNode.spriteKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            onUpdateNodes(
                              nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      spriteKey: key,
                                      category: m.label,
                                      customSprite: undefined,
                                    }
                                  : n
                              )
                            )
                          }
                          className={`px-2 py-1.5 rounded-sm border text-left font-mono text-[10px] cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {m.glyph} · {m.label.split(' ')[0]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Connect Edge */}
                <div className="space-y-1.5 pt-2 border-t border-slate-200">
                  <div className="font-medium text-slate-900 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-slate-500" />
                    <span>Connect To Node</span>
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={linkTargetId}
                      onChange={(e) => setLinkTargetId(e.target.value)}
                      className="flex-1 px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
                    >
                      <option value="">Choose target node...</option>
                      {nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.label}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!linkTargetId}
                      onClick={() => {
                        if (!linkTargetId) return;
                        onUpdateEdges([
                          ...edges,
                          {
                            id: `edge-${Date.now().toString(36)}`,
                            from: selectedNode.id,
                            to: linkTargetId,
                            label: 'relates_to',
                          },
                        ]);
                        setLinkTargetId('');
                      }}
                      className="px-3 py-1.5 bg-slate-900 text-white rounded-md disabled:opacity-45 cursor-pointer"
                    >
                      Link
                    </button>
                  </div>
                </div>

                {/* Attach Media Asset */}
                <div className="space-y-1.5">
                  <label className="font-medium text-slate-900 block">
                    Attached Media Asset
                  </label>
                  <select
                    value={selectedNode.linkedMediaId || ''}
                    onChange={(e) =>
                      onUpdateNodes(
                        nodes.map((n) =>
                          n.id === selectedNode.id
                            ? { ...n, linkedMediaId: e.target.value || undefined }
                            : n
                        )
                      )
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
                  >
                    <option value="">None attached</option>
                    {mediaAssets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.kind})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-medium text-slate-900 block">Notes</label>
                  <textarea
                    rows={3}
                    value={selectedNode.notes}
                    onChange={(e) =>
                      onUpdateNodes(
                        nodes.map((n) =>
                          n.id === selectedNode.id ? { ...n, notes: e.target.value } : n
                        )
                      )
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md"
                  />
                </div>
              </>
            ) : (
              <p className="text-slate-600 leading-relaxed">
                Click or drag any node on the Mind Map canvas to reposition it, assign a sprite tile, connect dependencies, or attach media.
              </p>
            )}
          </aside>
        </div>
      )}

      {subTab === 'sprites' && (
        <div className="bg-white border border-slate-200 rounded-md p-5 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Grid className="w-4 h-4 text-slate-500" />
                <span>Custom Sprite Sheet Slicer</span>
              </h2>
              <p className="text-slate-600 mt-0.5">
                Upload a PNG/JPG/WebP sprite atlas, set its column/row grid, then click any tile to assign it to the currently selected Mind Map node.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5">
                <span>Cols</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={sheetCols}
                  onChange={(e) => setSheetCols(Number(e.target.value) || 4)}
                  className="w-14 px-2 py-1 border border-slate-200 rounded-sm font-mono"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span>Rows</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={sheetRows}
                  onChange={(e) => setSheetRows(Number(e.target.value) || 4)}
                  className="w-14 px-2 py-1 border border-slate-200 rounded-sm font-mono"
                />
              </label>
              <button
                type="button"
                onClick={() => spriteInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white rounded-md font-medium cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Sprite Sheet</span>
              </button>
              <input
                ref={spriteInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  handleUploadSpriteSheet(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          {activeSheet ? (
            <div className="space-y-3">
              <div className="font-mono text-slate-700">
                Active Sheet: {activeSheet.name} ({activeSheet.cols} × {activeSheet.rows} tiles) — click any tile to assign to{' '}
                <span className="font-semibold text-slate-900">
                  {selectedNode?.label || 'first node'}
                </span>
              </div>
              <div
                className="grid gap-1.5 max-w-2xl"
                style={{
                  gridTemplateColumns: `repeat(${activeSheet.cols}, minmax(0, 1fr))`,
                }}
              >
                {Array.from({ length: activeSheet.cols * activeSheet.rows }).map(
                  (_, idx) => {
                    const col = idx % activeSheet.cols;
                    const row = Math.floor(idx / activeSheet.cols);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          const targetId = selectedNode?.id || nodes[0]?.id;
                          if (!targetId) return;
                          onUpdateNodes(
                            nodes.map((n) =>
                              n.id === targetId
                                ? {
                                    ...n,
                                    customSprite: {
                                      sheetId: activeSheet.id,
                                      col,
                                      row,
                                    },
                                  }
                                : n
                            )
                          );
                          setSubTab('mindmap');
                        }}
                        className="aspect-square border border-slate-200 rounded-sm hover:border-slate-900 cursor-pointer"
                        style={{
                          backgroundImage: `url(${activeSheet.imageUrl})`,
                          backgroundSize: `${activeSheet.cols * 100}% ${activeSheet.rows * 100}%`,
                          backgroundPosition: `${
                            activeSheet.cols > 1 ? (col / (activeSheet.cols - 1)) * 100 : 0
                          }% ${
                            activeSheet.rows > 1 ? (row / (activeSheet.rows - 1)) * 100 : 0
                          }%`,
                        }}
                        title={`Assign tile (${col}, ${row})`}
                      />
                    );
                  }
                )}
              </div>
            </div>
          ) : (
            <div className="p-8 border border-dashed border-slate-300 rounded-md text-center text-slate-500">
              No custom sprite sheet uploaded yet. The Mind Map uses the 9 built-in Nexus architectural sprite tiles by default.
            </div>
          )}
        </div>
      )}

      {subTab === 'media' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-xs text-slate-600">
              Upload local images, diagrams, audio, or video assets to attach to Mind Map nodes and Nexus EPUB/Sphinx chapters.
            </div>
            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Add Media Files</span>
            </button>
            <input
              ref={mediaInputRef}
              type="file"
              multiple
              accept="image/*,audio/*,video/*"
              className="hidden"
              onChange={(e) => {
                void handleUploadMedia(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {mediaAssets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-md p-10 text-center space-y-2 text-xs text-slate-500">
              <ImageIcon className="w-6 h-6 mx-auto text-slate-400" />
              <div className="font-medium text-slate-900">Media Vault is empty</div>
              <p>
                Add local media files here, or run a Google Drive Audit to surface Drive media automatically.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {mediaAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="bg-white border border-slate-200 rounded-md overflow-hidden flex flex-col"
                >
                  <div className="h-36 bg-slate-100 flex items-center justify-center overflow-hidden">
                    {asset.kind === 'image' && asset.previewUrl ? (
                      <img
                        src={asset.previewUrl}
                        alt={asset.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : asset.kind === 'audio' ? (
                      <Music className="w-7 h-7 text-slate-500" />
                    ) : asset.kind === 'video' ? (
                      <Film className="w-7 h-7 text-slate-500" />
                    ) : (
                      <ImageIcon className="w-7 h-7 text-slate-400" />
                    )}
                  </div>
                  <div className="p-3 text-xs space-y-1">
                    <div className="font-medium text-slate-900 truncate">{asset.name}</div>
                    <div className="font-mono text-[10px] text-slate-500 flex justify-between">
                      <span>{asset.kind.toUpperCase()}</span>
                      <span>{asset.source}</span>
                    </div>
                    {asset.sha256 && (
                      <div className="font-mono text-[10px] text-slate-400 truncate">
                        SHA-256 {asset.sha256.slice(0, 14)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
