import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FolderArchive,
  Layers,
  Loader2,
  Play,
  PlayCircle,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
  Wrench,
} from 'lucide-react';
import { ZENITH_BRIDGE_ANCHOR } from '../data/forensicBaseline';
import { seededPostJson } from '../utils/seededApiClient';
import {
  ErdTable,
  GeneratedProjectFile,
  ScannedArtifact,
} from '../types/forensics';
import {
  buildAnacondaZipBundle,
  CompiledNotebookDoc,
  compileToCondaEnvironmentYml,
  compileToIpynbJson,
  compileToPythonScript,
  createCellId,
  detectPythonImports,
  NotebookCell,
  parseIpynbJson,
  parsePythonToNotebook,
} from '../utils/notebookCompiler';
import {
  executePythonCell,
  resetPyodideNamespace,
} from '../utils/pyodideKernel';

interface NotebookCompilerViewProps {
  artifacts: ScannedArtifact[];
  erdTables: ErdTable[];
  projectFiles: GeneratedProjectFile[];
  workspaceSummary: string;
  driveAccessToken: string | null;
  externalNotebook?: CompiledNotebookDoc | null;
  onSaveToDrive: (filename: string, mimeType: string, blob: Blob) => Promise<void>;
}

const DEFAULT_NOTEBOOK: CompiledNotebookDoc = {
  title: 'ZENITH Source Recovery & IRDatabase Verification Notebook',
  filename: 'zenith_forensic_verification.ipynb',
  condaEnvName: 'nexus-zenith-py311',
  pythonVersion: '3.11',
  condaChannels: ['conda-forge', 'defaults'],
  condaDependencies: ['jupyterlab', 'ipykernel', 'numpy', 'pandas', 'matplotlib'],
  pipDependencies: [],
  cells: [
    {
      id: 'cell-intro-md',
      cell_type: 'markdown',
      source: `# ZENITH Source Recovery & IRDatabase Verification\n\nThis notebook runs inside the browser CPython WebAssembly kernel (Pyodide) and compiles cleanly to standard **Jupyter \`.ipynb\` (nbformat 4.5)**, **Python \`.py\` (\`# %%\`)**, and **Anaconda \`environment.yml\`**.\n\n- Live workspace telemetry is injected read-only via \`nexus_context\`.\n- Core Fusion remains **UNCERTIFIED** until primary source artifacts match the reported SHA-256 hashes.`,
      execution_count: null,
      outputs: [],
    },
    {
      id: 'cell-context-check',
      cell_type: 'code',
      source: `import hashlib
import json

ctx = globals().get("nexus_context", {})
anchor = ctx.get("zenith_anchor", {
    "reportedRecordsCount": 56,
    "zenithIndexArtifacts": 62,
    "promotedDetailedCount": 20,
    "ledgerHeadSha256": "0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce",
    "recoveryArchiveSha256": "56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30",
})
artifacts = ctx.get("artifacts", [])
tables = ctx.get("irdatabase_tables", [])

remaining = anchor["zenithIndexArtifacts"] - anchor["promotedDetailedCount"]
archive_match = any(a.get("sha256") == anchor["recoveryArchiveSha256"] for a in artifacts)
head_match = any(a.get("sha256") == anchor["ledgerHeadSha256"] for a in artifacts)

summary = {
    "audited_artifacts_loaded": len(artifacts),
    "irdatabase_tables_indexed": len(tables),
    "unpromoted_zenith_artifacts": remaining,
    "archive_sha256_verified": archive_match,
    "ledger_head_verified": head_match,
    "core_fusion_certification": "VERIFIED" if (archive_match and head_match) else "UNCERTIFIED",
}
print(json.dumps(summary, indent=2))`,
      execution_count: null,
      outputs: [],
    },
    {
      id: 'cell-sqlite-erd',
      cell_type: 'code',
      source: `import sqlite3

# Verify IRDatabase relational provenance model in an isolated in-memory SQLite instance
conn = sqlite3.connect(":memory:")
cur = conn.cursor()
cur.execute("""
CREATE TABLE provenance_records (
    record_id TEXT PRIMARY KEY,
    component TEXT NOT NULL,
    evidence_class TEXT NOT NULL,
    sha256 TEXT NOT NULL
)
""")
cur.executemany(
    "INSERT INTO provenance_records VALUES (?, ?, ?, ?)",
    [
        ("rec-01", "Memory Bridge Head", "REPORTED", "0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce"),
        ("rec-02", "ZENITH Recovery Archive", "REPORTED", "56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30"),
    ],
)
rows = cur.execute("SELECT record_id, component, evidence_class, substr(sha256, 1, 12) FROM provenance_records").fetchall()
for r in rows:
    print(r)
conn.close()`,
      execution_count: null,
      outputs: [],
    },
  ],
};

const QUICK_COMPILE_TEMPLATES = [
  {
    label: 'ZENITH Hash & Lineage Audit',
    prompt:
      'Compile a complete Jupyter/Anaconda notebook analyzing all audited artifacts in nexus_context, validating SHA-256 digests against the ZENITH recovery anchor, grouping by evidenceClass with pandas, and plotting an evidence breakdown bar chart with matplotlib.',
  },
  {
    label: 'IRDatabase SQLite & Schema Lab',
    prompt:
      'Compile a Python/Anaconda notebook that instantiates the IRDatabase tables from nexus_context in an in-memory SQLite database, populates sample redacted telemetry rows, runs foreign-key integrity checks, and summarizes row metrics.',
  },
  {
    label: 'Sovereign Link Graph & Sync Metrics',
    prompt:
      'Compile an Anaconda notebook modeling Nexus Core, Synapse, Sovereign Link, ADAM, EVE, and IRDatabase relationships using Python collections/matplotlib, flagging every unverified dependency cleanly.',
  },
  {
    label: 'Anaconda Data Pipeline Template',
    prompt:
      'Compile a reproducible Anaconda data engineering notebook with numpy, pandas, and matplotlib that ingests nexus_context artifacts, computes byte-size distributions, and exports a clean JSON summary.',
  },
];

function renderMarkdownSafely(md: string): React.ReactNode {
  const lines = md.split('\n');
  const nodes: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    nodes.push(
      <ul key={`${keyPrefix}-ul`} className="list-disc pl-5 space-y-1 text-xs text-slate-700">
        {listItems.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`l-${idx}`);
      return;
    }
    if (line.startsWith('### ')) {
      flushList(`l-${idx}`);
      nodes.push(
        <h3 key={idx} className="text-xs font-semibold text-slate-900 mt-2">
          {line.slice(4)}
        </h3>
      );
    } else if (line.startsWith('## ')) {
      flushList(`l-${idx}`);
      nodes.push(
        <h2 key={idx} className="text-sm font-semibold text-slate-900 mt-2">
          {line.slice(3)}
        </h2>
      );
    } else if (line.startsWith('# ')) {
      flushList(`l-${idx}`);
      nodes.push(
        <h1 key={idx} className="text-base font-bold text-slate-900">
          {line.slice(2)}
        </h1>
      );
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      listItems.push(line.slice(2));
    } else {
      flushList(`l-${idx}`);
      nodes.push(
        <p key={idx} className="text-xs text-slate-700 leading-relaxed">
          {line}
        </p>
      );
    }
  });
  flushList('end');

  return <div className="space-y-1.5">{nodes}</div>;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const BASE64_PNG_RE = /^[A-Za-z0-9+/=\s]+$/;

export const NotebookCompilerView: React.FC<NotebookCompilerViewProps> = ({
  artifacts,
  erdTables,
  projectFiles,
  workspaceSummary,
  driveAccessToken,
  externalNotebook,
  onSaveToDrive,
}) => {
  const [notebook, setNotebook] = useState<CompiledNotebookDoc>(DEFAULT_NOTEBOOK);

  useEffect(() => {
    if (externalNotebook) {
      setNotebook(externalNotebook);
      setAiSummary(
        `Loaded compiled FF-EE Hamiltonian Notebook "${externalNotebook.title}" (${externalNotebook.cells.length} cells) from 3D Enclave Arena.`
      );
    }
  }, [externalNotebook]);
  const [editingMarkdownIds, setEditingMarkdownIds] = useState<Record<string, boolean>>({});
  const [inspectorTab, setInspectorTab] = useState<'anaconda' | 'ipynb' | 'python'>('anaconda');

  // Context injection toggles
  const [includeArtifactsCtx, setIncludeArtifactsCtx] = useState(true);
  const [includeZenithCtx, setIncludeZenithCtx] = useState(true);
  const [includeErdCtx, setIncludeErdCtx] = useState(true);
  const [refineExistingCells, setRefineExistingCells] = useState(false);

  // Gemini compiler bar state
  const [aiPrompt, setAiPrompt] = useState('');
  const [isCompilingAi, setIsCompilingAi] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [fixingCellId, setFixingCellId] = useState<string | null>(null);

  // Kernel execution state
  const [kernelStatus, setKernelStatus] = useState<string>('Idle (Pyodide CPython WASM ready on demand)');
  const [runningCellId, setRunningCellId] = useState<string | null>(null);
  const [isRunningAll, setIsRunningAll] = useState(false);
  const [execCounter, setExecCounter] = useState(1);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isSavingDrive, setIsSavingDrive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Build live read-only context object injected into Python kernel globals (`nexus_context`)
  const runtimeNexusContext = useMemo(
    () => ({
      workspace_summary: workspaceSummary,
      zenith_anchor: ZENITH_BRIDGE_ANCHOR,
      artifacts: artifacts.slice(0, 80).map((a) => ({
        path: a.path,
        name: a.name,
        extension: a.extension,
        sha256: a.sha256,
        byteSize: a.byteSize,
        evidenceClass: a.evidenceClass,
        isEnclave: Boolean(a.isEnclave),
        isHidden: Boolean(a.isHidden),
        sourceOrigin: a.sourceOrigin ?? 'local',
      })),
      irdatabase_tables: erdTables.map((t) => ({
        name: t.name,
        cluster: t.cluster,
        evidenceClass: t.evidenceClass,
        columnCount: t.columns.length,
        columns: t.columns.map((c) => c.name),
      })),
    }),
    [workspaceSummary, artifacts, erdTables]
  );

  // Build text context sent to Gemini Notebook Compiler
  const geminiWorkspaceContext = useMemo(() => {
    const sections: string[] = [workspaceSummary];
    if (includeZenithCtx) {
      sections.push(
        `ZENITH Bridge Anchor (REPORTED): records=${ZENITH_BRIDGE_ANCHOR.reportedRecordsCount}, head=${ZENITH_BRIDGE_ANCHOR.ledgerHeadSha256}, artifacts=${ZENITH_BRIDGE_ANCHOR.zenithIndexArtifacts}, blocks=${ZENITH_BRIDGE_ANCHOR.zenithIndexBlocks}, promoted=${ZENITH_BRIDGE_ANCHOR.promotedDetailedCount}, archiveSha256=${ZENITH_BRIDGE_ANCHOR.recoveryArchiveSha256}.`
      );
    }
    if (includeErdCtx) {
      sections.push(
        `IRDatabase Tables (${erdTables.length}): ${erdTables
          .map((t) => `${t.name}(${t.columns.map((c) => c.name).join(', ')})`)
          .join(' | ')}`
      );
    }
    if (includeArtifactsCtx && artifacts.length > 0) {
      sections.push(
        `Audited Artifacts (${artifacts.length}, showing first 25):\n${artifacts
          .slice(0, 25)
          .map(
            (a) =>
              `- ${a.path} [${a.evidenceClass}${a.isEnclave ? ', ENCLAVE' : ''}] sha256=${a.sha256.slice(0, 16)}... bytes=${a.byteSize}`
          )
          .join('\n')}`
      );
    }
    return sections.join('\n\n');
  }, [workspaceSummary, includeZenithCtx, includeErdCtx, includeArtifactsCtx, erdTables, artifacts]);

  const detectedPackages = useMemo(() => detectPythonImports(notebook.cells), [notebook.cells]);
  const compiledIpynb = useMemo(() => compileToIpynbJson(notebook), [notebook]);
  const compiledPy = useMemo(() => compileToPythonScript(notebook), [notebook]);
  const compiledEnvYml = useMemo(() => compileToCondaEnvironmentYml(notebook), [notebook]);

  const workspaceImportableFiles = useMemo(() => {
    const items: { id: string; label: string; kind: 'ipynb' | 'py'; content: string }[] = [];
    for (const pf of projectFiles) {
      if (pf.path.endsWith('.ipynb') || pf.path.endsWith('.py')) {
        items.push({
          id: `xj-${pf.path}`,
          label: `xjterm: ${pf.path}`,
          kind: pf.path.endsWith('.ipynb') ? 'ipynb' : 'py',
          content: pf.content,
        });
      }
    }
    for (const art of artifacts) {
      if (
        (art.name.endsWith('.ipynb') || art.name.endsWith('.py')) &&
        art.excerptPreview
      ) {
        items.push({
          id: `art-${art.id}`,
          label: `Artifact: ${art.path}`,
          kind: art.name.endsWith('.ipynb') ? 'ipynb' : 'py',
          content: art.excerptPreview,
        });
      }
    }
    return items;
  }, [projectFiles, artifacts]);

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAiError(null);
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.ipynb')) {
        setNotebook(parseIpynbJson(text, file.name));
        setAiSummary(`Loaded Jupyter Notebook "${file.name}" (${text.length.toLocaleString()} bytes).`);
      } else {
        setNotebook(parsePythonToNotebook(text, file.name));
        setAiSummary(`Compiled Python file "${file.name}" into structured notebook cells.`);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to parse uploaded notebook file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleCompileWithGemini = async (overridePrompt?: string) => {
    const promptToUse = (overridePrompt ?? aiPrompt).trim();
    if (!promptToUse) return;
    setIsCompilingAi(true);
    setAiError(null);
    setAiSummary(null);

    try {
      const data = await seededPostJson<Record<string, unknown>>('/api/gemini/notebook', {
        prompt: promptToUse,
        mode: refineExistingCells ? 'refine_notebook' : 'compile_new',
        condaEnvName: notebook.condaEnvName,
        pythonVersion: notebook.pythonVersion,
        workspaceContext: geminiWorkspaceContext,
        existingCells: refineExistingCells
          ? notebook.cells.map((c) => ({ cell_type: c.cell_type, source: c.source }))
          : undefined,
      });

      const nextCells: NotebookCell[] = Array.isArray(data.cells)
        ? data.cells.map((c: { cell_type?: string; source?: string }) => ({
            id: createCellId(),
            cell_type: c.cell_type === 'markdown' ? 'markdown' : 'code',
            source: String(c.source ?? ''),
            execution_count: null,
            outputs: [],
          }))
        : [];

      if (nextCells.length === 0) {
        throw new Error('Gemini returned zero notebook cells.');
      }

      const rawFilename = String(data.filename || 'compiled_notebook.ipynb').trim();
      const safeFilename = rawFilename.endsWith('.ipynb') ? rawFilename : `${rawFilename}.ipynb`;

      setNotebook({
        title: String(data.title || 'Compiled Gemini Notebook'),
        filename: safeFilename,
        condaEnvName: String(data.condaEnvName || notebook.condaEnvName || 'nexus-studio-env'),
        pythonVersion: String(data.pythonVersion || '3.11'),
        condaChannels:
          Array.isArray(data.condaChannels) && data.condaChannels.length > 0
            ? data.condaChannels.map(String)
            : ['conda-forge', 'defaults'],
        condaDependencies: Array.isArray(data.condaDependencies)
          ? data.condaDependencies.map(String)
          : ['jupyterlab', 'ipykernel'],
        pipDependencies: Array.isArray(data.pipDependencies)
          ? data.pipDependencies.map(String)
          : [],
        cells: nextCells,
      });
      setAiSummary(String(data.summary || `Compiled ${nextCells.length} notebook cells.`));
      if (!overridePrompt) setAiPrompt('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Notebook compilation failed.');
    } finally {
      setIsCompilingAi(false);
    }
  };

  const handleRunCell = async (cellId: string, forcedCount?: number): Promise<boolean> => {
    const cell = notebook.cells.find((c) => c.id === cellId);
    if (!cell || cell.cell_type !== 'code') return true;

    const count = forcedCount ?? execCounter;
    if (forcedCount === undefined) {
      setExecCounter((c) => c + 1);
    }
    setRunningCellId(cellId);
    setAiError(null);

    try {
      const result = await executePythonCell(
        cell.source,
        count,
        runtimeNexusContext,
        setKernelStatus
      );
      setNotebook((prev) => ({
        ...prev,
        cells: prev.cells.map((c) =>
          c.id === cellId
            ? { ...c, execution_count: count, outputs: result.outputs }
            : c
        ),
      }));
      return !result.hasError;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Python execution failed.';
      setKernelStatus(`Kernel error: ${msg}`);
      setNotebook((prev) => ({
        ...prev,
        cells: prev.cells.map((c) =>
          c.id === cellId
            ? {
                ...c,
                execution_count: count,
                outputs: [
                  {
                    output_type: 'error',
                    ename: 'KernelError',
                    evalue: msg,
                    traceback: [msg],
                  },
                ],
              }
            : c
        ),
      }));
      return false;
    } finally {
      setRunningCellId(null);
    }
  };

  const handleRunAllCells = async () => {
    setIsRunningAll(true);
    let nextCount = execCounter;
    for (const cell of notebook.cells) {
      if (cell.cell_type !== 'code') continue;
      const ok = await handleRunCell(cell.id, nextCount);
      nextCount += 1;
      if (!ok) break;
    }
    setExecCounter(nextCount);
    setIsRunningAll(false);
  };

  const handleResetKernel = async () => {
    await resetPyodideNamespace();
    setExecCounter(1);
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.map((c) => ({ ...c, execution_count: null, outputs: [] })),
    }));
    setKernelStatus('Kernel namespace cleared');
  };

  const handleFixCellWithGemini = async (cellIndex: number) => {
    const targetCell = notebook.cells[cellIndex];
    if (!targetCell) return;
    setFixingCellId(targetCell.id);
    setAiError(null);

    const errOutput = targetCell.outputs.find((o) => o.output_type === 'error');
    const errorTrace = errOutput
      ? (errOutput.traceback ?? [`${errOutput.ename}: ${errOutput.evalue}`]).join('\n')
      : '';

    try {
      const data = await seededPostJson<Record<string, unknown>>('/api/gemini/notebook', {
        mode: 'fix_cell',
        prompt: errorTrace
          ? `Repair cell [${cellIndex}] so it runs cleanly without errors while preserving the notebook intent.`
          : `Improve and harden cell [${cellIndex}] for both Pyodide and local Anaconda execution.`,
        condaEnvName: notebook.condaEnvName,
        pythonVersion: notebook.pythonVersion,
        workspaceContext: geminiWorkspaceContext,
        existingCells: notebook.cells.map((c) => ({
          cell_type: c.cell_type,
          source: c.source,
        })),
        targetCellIndex: cellIndex,
        errorTrace,
      });

      if (Array.isArray(data.cells) && data.cells.length > 0) {
        const nextCells: NotebookCell[] = data.cells.map(
          (c: { cell_type?: string; source?: string }, idx: number) => ({
            id: notebook.cells[idx]?.id ?? createCellId(),
            cell_type: c.cell_type === 'markdown' ? 'markdown' : 'code',
            source: String(c.source ?? ''),
            execution_count: null,
            outputs: [],
          })
        );
        setNotebook((prev) => ({
          ...prev,
          cells: nextCells,
          condaDependencies: Array.isArray(data.condaDependencies)
            ? data.condaDependencies.map(String)
            : prev.condaDependencies,
          pipDependencies: Array.isArray(data.pipDependencies)
            ? data.pipDependencies.map(String)
            : prev.pipDependencies,
        }));
        setAiSummary(String(data.summary || `Updated notebook around cell [${cellIndex}].`));
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to repair cell with Gemini.');
    } finally {
      setFixingCellId(null);
    }
  };

  const updateCellSource = (cellId: string, source: string) => {
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.map((c) => (c.id === cellId ? { ...c, source } : c)),
    }));
  };

  const addCell = (type: 'markdown' | 'code', afterIndex?: number) => {
    const newCell: NotebookCell = {
      id: createCellId(),
      cell_type: type,
      source:
        type === 'markdown'
          ? '## Section Heading\n\nDescribe the analytical verification step here.'
          : '# New Python cell\nprint("Ready")',
      execution_count: null,
      outputs: [],
    };
    setNotebook((prev) => {
      const idx = afterIndex !== undefined ? afterIndex + 1 : prev.cells.length;
      const copy = [...prev.cells];
      copy.splice(idx, 0, newCell);
      return { ...prev, cells: copy };
    });
    if (type === 'markdown') {
      setEditingMarkdownIds((prev) => ({ ...prev, [newCell.id]: true }));
    }
  };

  const moveCell = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= notebook.cells.length) return;
    setNotebook((prev) => {
      const copy = [...prev.cells];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return { ...prev, cells: copy };
    });
  };

  const deleteCell = (cellId: string) => {
    setNotebook((prev) => ({
      ...prev,
      cells: prev.cells.length > 1 ? prev.cells.filter((c) => c.id !== cellId) : prev.cells,
    }));
  };

  const handleExportAnacondaZip = async () => {
    const blob = await buildAnacondaZipBundle(notebook);
    const base = notebook.filename.replace(/\.ipynb$/i, '') || 'nexus_notebook';
    downloadBlob(blob, `${base}-anaconda-bundle.zip`);
  };

  const handleSaveNotebookToDrive = async () => {
    setIsSavingDrive(true);
    try {
      const blob = new Blob([compiledIpynb], { type: 'application/x-ipynb+json' });
      await onSaveToDrive(notebook.filename, 'application/x-ipynb+json', blob);
    } finally {
      setIsSavingDrive(false);
    }
  };

  const condaQuickCli = `conda env create -f environment.yml\nconda activate ${notebook.condaEnvName}\njupyter lab ${notebook.filename}`;

  return (
    <div className="p-6 max-w-[1440px] mx-auto space-y-5">
      {/* Header & Compilation Export Bar */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-5 h-5 text-slate-900 shrink-0" />
            <input
              type="text"
              value={notebook.title}
              onChange={(e) => setNotebook((prev) => ({ ...prev, title: e.target.value }))}
              aria-label="Notebook title"
              className="text-lg font-semibold tracking-tight text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-slate-900 focus:outline-none min-w-[260px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
            <span className="font-mono">{notebook.filename}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">nbformat 4.5</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">Anaconda: {notebook.condaEnvName} (py{notebook.pythonVersion})</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-teal-700">{kernelStatus}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".ipynb,.py"
            onChange={handleUploadFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import .ipynb / .py</span>
          </button>

          <button
            type="button"
            onClick={handleRunAllCells}
            disabled={isRunningAll || runningCellId !== null}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
          >
            {isRunningAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PlayCircle className="w-3.5 h-3.5" />
            )}
            <span>Run All Cells</span>
          </button>

          <button
            type="button"
            onClick={handleResetKernel}
            disabled={isRunningAll || runningCellId !== null}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            title="Clear kernel variables and cell outputs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadBlob(
                new Blob([compiledIpynb], { type: 'application/x-ipynb+json' }),
                notebook.filename
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>.ipynb</span>
          </button>

          <button
            type="button"
            onClick={handleExportAnacondaZip}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            title="Download .ipynb + .py + Anaconda environment.yml + launch script"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            <span>Anaconda .zip</span>
          </button>

          {driveAccessToken && (
            <button
              type="button"
              onClick={handleSaveNotebookToDrive}
              disabled={isSavingDrive}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-teal-300 text-teal-800 rounded-md hover:bg-teal-50 disabled:opacity-50 cursor-pointer"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>Save .ipynb to Drive</span>
            </button>
          )}
        </div>
      </div>

      {/* Context-Aware Gemini Notebook Compiler Bar */}
      <section className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Sparkles className="w-4 h-4 text-teal-700" />
            <span>Gemini Context Notebook Compiler</span>
            <span className="font-mono text-[11px] font-normal text-slate-500">
              gemini-4-hydrogen · nbformat 4.5 + Python + Anaconda YAML
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArtifactsCtx}
                onChange={(e) => setIncludeArtifactsCtx(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Artifacts ({artifacts.length})</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeZenithCtx}
                onChange={(e) => setIncludeZenithCtx(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>ZENITH Anchor</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeErdCtx}
                onChange={(e) => setIncludeErdCtx(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>IRDatabase ({erdTables.length})</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={refineExistingCells}
                onChange={(e) => setRefineExistingCells(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Modify Current Cells</span>
            </label>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleCompileWithGemini();
              }
            }}
            placeholder="Describe the .ipynb, Python, or Anaconda notebook to compile from current Nexus Studio context..."
            className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500 focus:bg-white"
          />
          <button
            type="button"
            onClick={() => handleCompileWithGemini()}
            disabled={isCompilingAi || !aiPrompt.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {isCompilingAi ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{refineExistingCells ? 'Refine Notebook' : 'Compile Notebook'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">Templates:</span>
          {QUICK_COMPILE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              disabled={isCompilingAi}
              onClick={() => handleCompileWithGemini(tpl.prompt)}
              className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {tpl.label}
            </button>
          ))}

          {workspaceImportableFiles.length > 0 && (
            <select
              defaultValue=""
              onChange={(e) => {
                const chosen = workspaceImportableFiles.find((f) => f.id === e.target.value);
                if (!chosen) return;
                try {
                  if (chosen.kind === 'ipynb') {
                    setNotebook(parseIpynbJson(chosen.content, chosen.label));
                  } else {
                    setNotebook(parsePythonToNotebook(chosen.content, chosen.label));
                  }
                  setAiSummary(`Loaded ${chosen.label} into Notebook Compiler.`);
                } catch (err) {
                  setAiError(err instanceof Error ? err.message : 'Unable to parse workspace file.');
                }
                e.target.value = '';
              }}
              className="ml-auto px-2.5 py-1 text-[11px] bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="">Load workspace .ipynb / .py...</option>
              {workspaceImportableFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          )}
        </div>

        {aiSummary && (
          <div className="flex items-center gap-2 px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{aiSummary}</span>
          </div>
        )}
        {aiError && (
          <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
            {aiError}
          </div>
        )}
      </section>

      {/* Main Split Grid: Interactive Notebook Cells (Left) + Anaconda / Compiled Spec Inspector (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Interactive Cells Column */}
        <div className="xl:col-span-8 space-y-3">
          {notebook.cells.map((cell, index) => {
            const isCode = cell.cell_type === 'code';
            const isRunningThis = runningCellId === cell.id;
            const isFixingThis = fixingCellId === cell.id;
            const isEditingMd = editingMarkdownIds[cell.id] ?? false;
            const hasError = cell.outputs.some((o) => o.output_type === 'error');

            return (
              <div
                key={cell.id}
                className={`bg-white border rounded-md overflow-hidden ${
                  hasError ? 'border-rose-300' : 'border-slate-200'
                }`}
              >
                {/* Cell Header */}
                <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 font-mono text-slate-600">
                    <span className="font-semibold text-slate-800">
                      {isCode
                        ? `In [${cell.execution_count ?? ' '}]`
                        : `MD [${index + 1}]`}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span>{isCode ? 'Python 3' : 'Markdown'}</span>
                  </div>

                  <div className="flex items-center gap-1">
                    {isCode ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleRunCell(cell.id)}
                          disabled={isRunningThis || isRunningAll}
                          className="inline-flex items-center gap-1 px-2 py-0.5 font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          {isRunningThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>Run</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFixCellWithGemini(index)}
                          disabled={isFixingThis || isCompilingAi}
                          className="inline-flex items-center gap-1 px-2 py-0.5 font-medium bg-white border border-slate-200 text-slate-700 rounded hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                          title={hasError ? 'Fix error traceback with Gemini' : 'Enhance cell with Gemini'}
                        >
                          {isFixingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Wrench className="w-3 h-3" />
                          )}
                          <span>{hasError ? 'AI Fix' : 'AI Edit'}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingMarkdownIds((prev) => ({
                            ...prev,
                            [cell.id]: !isEditingMd,
                          }))
                        }
                        className="px-2 py-0.5 font-medium bg-white border border-slate-200 text-slate-700 rounded hover:bg-slate-100 cursor-pointer"
                      >
                        {isEditingMd ? 'Preview' : 'Edit'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => moveCell(index, -1)}
                      disabled={index === 0}
                      className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      aria-label="Move cell up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveCell(index, 1)}
                      disabled={index === notebook.cells.length - 1}
                      className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      aria-label="Move cell down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCell(cell.id)}
                      disabled={notebook.cells.length <= 1}
                      className="p-1 text-slate-400 hover:text-rose-700 disabled:opacity-30 cursor-pointer"
                      aria-label="Delete cell"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Cell Body */}
                {isCode ? (
                  <textarea
                    value={cell.source}
                    onChange={(e) => updateCellSource(cell.id, e.target.value)}
                    spellCheck={false}
                    rows={Math.max(4, Math.min(24, cell.source.split('\n').length + 1))}
                    className="w-full p-3 font-mono text-xs leading-relaxed bg-slate-950 text-slate-100 focus:outline-none resize-y"
                  />
                ) : isEditingMd ? (
                  <textarea
                    value={cell.source}
                    onChange={(e) => updateCellSource(cell.id, e.target.value)}
                    rows={Math.max(3, Math.min(16, cell.source.split('\n').length + 1))}
                    className="w-full p-3 font-mono text-xs leading-relaxed bg-white text-slate-900 focus:outline-none resize-y"
                  />
                ) : (
                  <div
                    onDoubleClick={() =>
                      setEditingMarkdownIds((prev) => ({ ...prev, [cell.id]: true }))
                    }
                    className="p-4 bg-white cursor-text"
                  >
                    {renderMarkdownSafely(cell.source)}
                  </div>
                )}

                {/* Jupyter Cell Outputs */}
                {isCode && cell.outputs.length > 0 && (
                  <div className="border-t border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                    {cell.outputs.map((out, oIdx) => {
                      if (out.output_type === 'stream') {
                        const text = (out.text ?? []).join('');
                        return (
                          <pre
                            key={oIdx}
                            className={`font-mono text-[11px] whitespace-pre-wrap break-words p-2 rounded border ${
                              out.name === 'stderr'
                                ? 'bg-amber-50 border-amber-200 text-amber-900'
                                : 'bg-white border-slate-200 text-slate-800'
                            }`}
                          >
                            {text}
                          </pre>
                        );
                      }

                      if (out.output_type === 'error') {
                        return (
                          <pre
                            key={oIdx}
                            className="font-mono text-[11px] whitespace-pre-wrap break-words p-2.5 rounded border bg-rose-50 border-rose-200 text-rose-900"
                          >
                            {(out.traceback ?? [`${out.ename}: ${out.evalue}`]).join('\n')}
                          </pre>
                        );
                      }

                      const pngB64 = out.data?.['image/png'];
                      const htmlArr = out.data?.['text/html'];
                      const plainArr = out.data?.['text/plain'];

                      return (
                        <div key={oIdx} className="space-y-2">
                          {pngB64 && BASE64_PNG_RE.test(pngB64) && (
                            <div className="bg-white border border-slate-200 rounded p-2 inline-block">
                              <img
                                src={`data:image/png;base64,${pngB64}`}
                                alt="Notebook matplotlib output"
                                className="max-w-full h-auto"
                              />
                            </div>
                          )}
                          {htmlArr && htmlArr.length > 0 && (
                            <iframe
                              title={`Notebook table output ${oIdx}`}
                              sandbox=""
                              srcDoc={`<!doctype html><html><head><style>body{font-family:system-ui,sans-serif;font-size:12px;margin:6px;color:#0f172a}table{border-collapse:collapse;width:100%}th,td{border:1px solid #cbd5e1;padding:4px 8px;text-align:left}th{background:#f1f5f9}</style></head><body>${htmlArr.join('')}</body></html>`}
                              className="w-full h-44 bg-white border border-slate-200 rounded"
                            />
                          )}
                          {plainArr && !pngB64 && !htmlArr && (
                            <pre className="font-mono text-[11px] whitespace-pre-wrap break-words p-2 rounded border bg-white border-slate-200 text-slate-800">
                              {plainArr.join('')}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Add Cell Toolbar */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => addCell('code')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Python Code Cell</span>
            </button>
            <button
              type="button"
              onClick={() => addCell('markdown')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Markdown Cell</span>
            </button>
          </div>
        </div>

        {/* Right Compiler & Anaconda Inspector */}
        <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-md overflow-hidden sticky top-20">
          <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setInspectorTab('anaconda')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                inspectorTab === 'anaconda'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Anaconda Env</span>
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('ipynb')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                inspectorTab === 'ipynb'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>.ipynb JSON</span>
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('python')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                inspectorTab === 'python'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>.py Script</span>
            </button>
          </div>

          {inspectorTab === 'anaconda' && (
            <div className="p-4 space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Conda Env Name</span>
                  <input
                    type="text"
                    value={notebook.condaEnvName}
                    onChange={(e) =>
                      setNotebook((prev) => ({
                        ...prev,
                        condaEnvName: e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''),
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono text-xs bg-slate-50 border border-slate-200 rounded-md"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Python Version</span>
                  <select
                    value={notebook.pythonVersion}
                    onChange={(e) =>
                      setNotebook((prev) => ({ ...prev, pythonVersion: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono text-xs bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="3.10">3.10</option>
                    <option value="3.11">3.11</option>
                    <option value="3.12">3.12</option>
                  </select>
                </label>
              </div>

              {/* Detected Imports Table */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Detected Cell Imports</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {detectedPackages.length} module(s)
                  </span>
                </div>
                <div className="border border-slate-200 rounded-md divide-y divide-slate-200 max-h-40 overflow-y-auto">
                  {detectedPackages.length === 0 ? (
                    <div className="p-2.5 text-[11px] text-slate-500">
                      No imports detected in code cells yet.
                    </div>
                  ) : (
                    detectedPackages.map((pkg) => (
                      <div
                        key={pkg.condaPackage + pkg.importName}
                        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="font-mono text-slate-900 truncate">
                          {pkg.condaPackage}
                        </span>
                        <span
                          className={`font-mono shrink-0 ${
                            pkg.runtimeSupport === 'anaconda_local'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {pkg.runtimeSupport === 'stdlib'
                            ? 'stdlib'
                            : pkg.runtimeSupport === 'pyodide_and_conda'
                              ? 'Browser + Conda'
                              : 'Local Anaconda'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Compiled environment.yml */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">environment.yml</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleCopy(compiledEnvYml, 'yml')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedKey === 'yml' ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadBlob(
                          new Blob([compiledEnvYml], { type: 'text/yaml;charset=utf-8' }),
                          'environment.yml'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                  </div>
                </div>
                <pre className="p-2.5 bg-slate-950 text-slate-100 font-mono text-[11px] rounded-md overflow-x-auto max-h-52">
                  {compiledEnvYml}
                </pre>
              </div>

              {/* Anaconda CLI Launch */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">Anaconda Launch Commands</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(condaQuickCli, 'cli')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedKey === 'cli' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="p-2.5 bg-slate-100 border border-slate-200 text-slate-800 font-mono text-[11px] rounded-md overflow-x-auto">
                  {condaQuickCli}
                </pre>
              </div>
            </div>
          )}

          {inspectorTab === 'ipynb' && (
            <div className="p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  Compiled nbformat 4.5 ({notebook.cells.length} cells)
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(compiledIpynb, 'ipynb')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedKey === 'ipynb' ? 'Copied' : 'Copy JSON'}</span>
                </button>
              </div>
              <pre className="p-3 bg-slate-950 text-slate-100 font-mono text-[11px] rounded-md overflow-auto max-h-[540px]">
                {compiledIpynb}
              </pre>
            </div>
          )}

          {inspectorTab === 'python' && (
            <div className="p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  Jupytext / Spyder Script (# %%)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleCopy(compiledPy, 'py')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedKey === 'py' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadBlob(
                        new Blob([compiledPy], { type: 'text/x-python;charset=utf-8' }),
                        `${notebook.filename.replace(/\.ipynb$/i, '')}.py`
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    <span>.py</span>
                  </button>
                </div>
              </div>
              <pre className="p-3 bg-slate-950 text-slate-100 font-mono text-[11px] rounded-md overflow-auto max-h-[540px]">
                {compiledPy}
              </pre>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
