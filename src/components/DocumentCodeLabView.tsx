import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Code2,
  Download,
  Eye,
  FileCode2,
  FileText,
  Monitor,
  Play,
  RotateCcw,
  Smartphone,
  Sparkles,
  Tablet,
  Terminal,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  ATTACHED_CORPUS_ASSETS,
  loadAttachedCorpusText,
} from '../data/attachedCorpus';
import { seededPostJson } from '../utils/seededApiClient';
import {
  GeneratedProjectFile,
  PublicationChapter,
  ScannedArtifact,
} from '../types/forensics';

export interface LabWorkspaceDoc {
  title: string;
  mode: 'html' | 'javascript' | 'markdown';
  content: string;
}

interface DocumentCodeLabViewProps {
  artifacts: ScannedArtifact[];
  projectFiles: GeneratedProjectFile[];
  chapters: PublicationChapter[];
  externalDoc?: LabWorkspaceDoc | null;
  driveAccessToken: string | null;
  onSaveToDrive: (filename: string, mimeType: string, blob: Blob) => Promise<void>;
  onPromoteToChapter: (title: string, markdown: string) => void;
  onSendToFfeeArena?: (seed: { name: string; medium: string; content: string }) => void;
}

interface ConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'pass' | 'fail' | 'info';
  text: string;
  timestamp: string;
}

const DEFAULT_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 680px; background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 20px; }
    h1 { font-size: 18px; margin: 0 0 8px; }
    .meta { font-family: ui-monospace, monospace; font-size: 12px; color: #475569; margin-bottom: 14px; }
    button { background: #0f172a; color: #fff; border: 0; border-radius: 6px; padding: 8px 14px; font-size: 12px; cursor: pointer; }
    #out { margin-top: 12px; font-family: ui-monospace, monospace; font-size: 12px; color: #0f766e; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Nexus Enclave Integrity Verification Harness</h1>
    <div class="meta">Archive Target: 56fcedee...5b30 · Bridge Head: 0da8e1ae...da0ce</div>
    <p style="font-size:13px;line-height:1.5;color:#334155;">
      Edit this live HTML/JS/CSS document or ask Gemini below to modify and test components in the isolated sandbox.
    </p>
    <button id="checkBtn">Run Hash Format Check</button>
    <div id="out"></div>
  </div>
  <script>
    const head = "0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce";
    document.getElementById("checkBtn").addEventListener("click", () => {
      const valid = /^[a-f0-9]{64}$/.test(head);
      document.getElementById("out").textContent = valid
        ? "SHA-256 format valid (64 hex chars). Status remains REPORTED until source archive is hashed."
        : "Invalid SHA-256 format";
      console.log("Integrity check triggered:", { valid, length: head.length });
    });
  </script>
</body>
</html>`;

const DEFAULT_JS = `// Sandboxed JavaScript Runner & Verification Harness
// Use assert(condition, label) and console.log(...) to verify logic.

const zenithAnchor = {
  records: 56,
  artifacts: 62,
  promoted: 20,
  headSha256: "0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce",
  archiveSha256: "56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30",
};

const remaining = zenithAnchor.artifacts - zenithAnchor.promoted;
console.log("Unpromoted ZENITH artifacts remaining:", remaining);

assert(zenithAnchor.headSha256.length === 64, "Ledger head is 64-char SHA-256 hex");
assert(zenithAnchor.archiveSha256.length === 64, "Recovery archive hash is 64-char SHA-256 hex");
assert(remaining === 42, "Exactly 42 artifacts remain unpromoted beyond initial 20");
`;

const DEFAULT_MD = `# ZENITH Source Recovery & Core Fusion Verification Notes

## Reported Memory Bridge Anchor

- **Attributed Records:** 56 (REPORTED)
- **Append-Only Head:** \`0da8e1ae7f919880876cb3f5dfc17e94c8f30af9cd0d8c868a161ef35c4da0ce\`
- **ZENITH Index:** 62 source artifacts / 115 extracted blocks (20 promoted, 42 remaining)
- **Recovery Archive SHA-256:** \`56fcedeeb04efb499a8b93e2fe6dce2fd54c15737ab4a29bf3e6f5cc57a15b30\`

## Certification Rule

> Core Fusion remains **UNCERTIFIED** until earliest executable implementation, runtime boundary between Nexus Core and Synapse, and cryptographic provenance are independently verified from primary source artifacts.
`;

function buildSandboxedHtmlSrcDoc(htmlCode: string, runId: string): string {
  const consoleBridge = `<script>
(function(){
  const RUN_ID = ${JSON.stringify(runId)};
  function emit(level, args) {
    try {
      const text = Array.prototype.slice.call(args).map(function(a){
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch(_) { return String(a); }
        }
        return String(a);
      }).join(' ');
      parent.postMessage({ type: 'NEXUS_LAB_CONSOLE', runId: RUN_ID, level: level, text: text }, '*');
    } catch (_) {}
  }
  ['log','warn','error','info'].forEach(function(fn){
    const orig = console[fn];
    console[fn] = function(){
      emit(fn, arguments);
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(e){
    emit('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    emit('error', ['Unhandled promise rejection: ' + String(e.reason)]);
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(htmlCode)) {
    return htmlCode.replace(/<head[^>]*>/i, (m) => `${m}\n${consoleBridge}`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${consoleBridge}</head><body>${htmlCode}</body></html>`;
}

function buildSandboxedJsSrcDoc(jsCode: string, runId: string): string {
  const safeCode = jsCode.replace(/<\/script>/gi, '<\\/script>');
  return `<!doctype html><html><head><meta charset="utf-8" /></head><body style="font-family:ui-monospace,monospace;font-size:12px;color:#334155;padding:12px;">
<div id="status">Running sandboxed script...</div>
<script>
(function(){
  const RUN_ID = ${JSON.stringify(runId)};
  let passed = 0, failed = 0;
  function send(level, text){
    parent.postMessage({ type: 'NEXUS_LAB_CONSOLE', runId: RUN_ID, level: level, text: text }, '*');
  }
  console.log = function(){ send('log', Array.from(arguments).map(v => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(' ')); };
  console.warn = function(){ send('warn', Array.from(arguments).map(v => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(' ')); };
  console.error = function(){ send('error', Array.from(arguments).map(v => typeof v === 'object' ? JSON.stringify(v) : String(v)).join(' ')); };
  window.assert = function(cond, label){
    if (cond) { passed++; send('pass', 'PASS: ' + (label || 'Assertion')); }
    else { failed++; send('fail', 'FAIL: ' + (label || 'Assertion')); }
  };
  const t0 = performance.now();
  try {
    ${safeCode}
    const elapsed = (performance.now() - t0).toFixed(1);
    send('info', 'Completed in ' + elapsed + ' ms (' + passed + ' passed, ' + failed + ' failed).');
    document.getElementById('status').textContent = 'Finished in ' + elapsed + ' ms · ' + passed + ' passed · ' + failed + ' failed';
  } catch (err) {
    send('error', (err && err.stack) ? String(err.stack) : String(err));
    document.getElementById('status').textContent = 'Runtime error: ' + String(err);
  }
})();
</script></body></html>`;
}

// Pure React Markdown renderer (zero dangerouslySetInnerHTML)
function renderMarkdownBlocks(md: string): React.ReactNode[] {
  const lines = md.split('\n');
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let listItems: string[] = [];

  const flushList = (keyBase: string) => {
    if (listItems.length > 0) {
      nodes.push(
        <ul key={`ul-${keyBase}`} className="list-disc pl-5 space-y-1 text-sm text-slate-700">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineMd(item)}</li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trimEnd();
    if (line.startsWith('```')) {
      flushList(String(idx));
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        nodes.push(
          <pre
            key={`code-${idx}`}
            className="bg-slate-900 text-slate-100 rounded-md p-3 text-xs font-mono overflow-x-auto"
          >
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
      }
      return;
    }

    if (inCode) {
      codeLines.push(rawLine);
      return;
    }

    if (/^[-*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*]\s+/, ''));
      return;
    }

    flushList(String(idx));

    if (!line.trim()) return;
    if (line.startsWith('### ')) {
      nodes.push(
        <h3 key={`h3-${idx}`} className="font-display text-sm font-semibold text-slate-900 pt-2">
          {renderInlineMd(line.slice(4))}
        </h3>
      );
    } else if (line.startsWith('## ')) {
      nodes.push(
        <h2 key={`h2-${idx}`} className="font-display text-base font-semibold text-slate-900 pt-3 border-b border-slate-200 pb-1">
          {renderInlineMd(line.slice(3))}
        </h2>
      );
    } else if (line.startsWith('# ')) {
      nodes.push(
        <h1 key={`h1-${idx}`} className="font-display text-xl font-bold text-slate-900 pb-1">
          {renderInlineMd(line.slice(2))}
        </h1>
      );
    } else if (line.startsWith('> ')) {
      nodes.push(
        <blockquote
          key={`bq-${idx}`}
          className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs text-slate-700 italic"
        >
          {renderInlineMd(line.slice(2))}
        </blockquote>
      );
    } else {
      nodes.push(
        <p key={`p-${idx}`} className="text-sm text-slate-700 leading-relaxed">
          {renderInlineMd(line)}
        </p>
      );
    }
  });

  flushList('end');
  return nodes;
}

function renderInlineMd(text: string): React.ReactNode {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={i}
          className="font-mono text-[12px] bg-slate-100 text-slate-900 px-1 py-0.5 rounded"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-slate-900">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

export const DocumentCodeLabView: React.FC<DocumentCodeLabViewProps> = ({
  artifacts,
  projectFiles,
  chapters,
  externalDoc,
  driveAccessToken,
  onSaveToDrive,
  onPromoteToChapter,
  onSendToFfeeArena,
}) => {
  const [mode, setMode] = useState<'html' | 'javascript' | 'markdown'>('html');
  const [title, setTitle] = useState('nexus-enclave-harness.html');
  const [code, setCode] = useState(DEFAULT_HTML);
  const [previousCode, setPreviousCode] = useState<string | null>(null);
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [runNonce, setRunNonce] = useState(1);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);

  // AI Co-Modifier state
  const [aiPrompt, setAiPrompt] = useState('');
  const [isAiRunning, setIsAiRunning] = useState(false);
  const [aiReport, setAiReport] = useState<{
    explanation: string;
    verificationChecks: string[];
  } | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const runId = `run-${mode}-${runNonce}`;

  useEffect(() => {
    if (externalDoc) {
      setMode(externalDoc.mode);
      setTitle(externalDoc.title);
      setCode(externalDoc.content);
      setRunNonce((n) => n + 1);
      setConsoleLogs([]);
    }
  }, [externalDoc]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'NEXUS_LAB_CONSOLE' && e.data?.runId === runId) {
        setConsoleLogs((prev) => [
          ...prev.slice(-80),
          {
            id: `${Date.now()}-${Math.random()}`,
            level: e.data.level || 'log',
            text: String(e.data.text ?? ''),
            timestamp: new Date().toISOString().slice(11, 19),
          },
        ]);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [runId]);

  const switchMode = (nextMode: 'html' | 'javascript' | 'markdown') => {
    setMode(nextMode);
    setConsoleLogs([]);
    setAiReport(null);
    if (nextMode === 'html') {
      setTitle('nexus-enclave-harness.html');
      setCode(DEFAULT_HTML);
    } else if (nextMode === 'javascript') {
      setTitle('zenith-verify-tests.js');
      setCode(DEFAULT_JS);
    } else {
      setTitle('zenith-verification-notes.md');
      setCode(DEFAULT_MD);
    }
    setRunNonce((n) => n + 1);
  };

  const handleRun = () => {
    setConsoleLogs([]);
    setRunNonce((n) => n + 1);
  };

  const handleLoadSource = (sourceValue: string) => {
    if (!sourceValue) return;
    const [kind, idxStr] = sourceValue.split(':');
    const idx = Number(idxStr);
    if (kind === 'corpus' && ATTACHED_CORPUS_ASSETS[idx]) {
      const asset = ATTACHED_CORPUS_ASSETS[idx];
      void loadAttachedCorpusText(asset)
        .then((text) => {
          setMode(asset.labMode);
          setTitle(asset.filename);
          setCode(
            asset.labMode === 'markdown' && asset.filename.endsWith('.py')
              ? `# ${asset.title}\n\n\`\`\`python\n${text}\n\`\`\``
              : text
          );
          setConsoleLogs([]);
          setRunNonce((n) => n + 1);
        })
        .catch((err) => {
          setAiError(err instanceof Error ? err.message : 'Failed to load reference file.');
        });
      return;
    }
    if (kind === 'file' && projectFiles[idx]) {
      const f = projectFiles[idx];
      const ext = f.path.split('.').pop()?.toLowerCase() || '';
      const nextMode = ext === 'html' ? 'html' : ext === 'md' ? 'markdown' : 'javascript';
      setMode(nextMode);
      setTitle(f.path);
      setCode(f.content);
      setConsoleLogs([]);
      setRunNonce((n) => n + 1);
    } else if (kind === 'chapter' && chapters[idx]) {
      const ch = chapters[idx];
      setMode('markdown');
      setTitle(`${ch.slug}.md`);
      setCode(`# ${ch.title}\n\n${ch.markdown}`);
      setConsoleLogs([]);
    } else if (kind === 'artifact' && artifacts[idx]) {
      const art = artifacts[idx];
      const ext = art.extension.toLowerCase();
      const nextMode = ext === '.html' || ext === '.htm' ? 'html' : 'markdown';
      setMode(nextMode);
      setTitle(art.name);
      setCode(
        art.excerptPreview ||
          `# ${art.name}\n\n- Path: \`${art.path}\`\n- SHA-256: \`${art.sha256}\`\n- Class: **${art.evidenceClass}**\n\n${art.notes}`
      );
      setConsoleLogs([]);
      setRunNonce((n) => n + 1);
    }
  };

  const handleAiModify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiPrompt.trim() || isAiRunning) return;
    setIsAiRunning(true);
    setAiError(null);
    setAiReport(null);

    try {
      const consoleSummary = consoleLogs
        .slice(-20)
        .map((c) => `[${c.level.toUpperCase()}] ${c.text}`)
        .join('\n');

      const data = await seededPostJson<{
        updatedContent?: string;
        explanation?: string;
        verificationChecks?: string[];
      }>('/api/gemini/lab-modify', {
        mode,
        filename: title,
        content: code,
        instruction: aiPrompt.trim(),
        consoleOutput: consoleSummary,
      });

      if (data.updatedContent) {
        setPreviousCode(code);
        setCode(data.updatedContent);
        setConsoleLogs([]);
        setRunNonce((n) => n + 1);
      }

      setAiReport({
        explanation: data.explanation || 'Updated sandbox file.',
        verificationChecks: data.verificationChecks ?? [],
      });
      setAiPrompt('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to apply AI edit.');
    } finally {
      setIsAiRunning(false);
    }
  };

  const handleDownload = () => {
    const mime =
      mode === 'html'
        ? 'text/html;charset=utf-8'
        : mode === 'javascript'
          ? 'text/javascript;charset=utf-8'
          : 'text/markdown;charset=utf-8';
    const blob = new Blob([code], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = title || `nexus-lab.${mode === 'javascript' ? 'js' : mode === 'markdown' ? 'md' : 'html'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveDrive = async () => {
    setSaveFeedback(null);
    const mime =
      mode === 'html'
        ? 'text/html'
        : mode === 'javascript'
          ? 'text/javascript'
          : 'text/markdown';
    try {
      await onSaveToDrive(title, mime, new Blob([code], { type: mime }));
      setSaveFeedback(`Saved ${title} to Google Drive.`);
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : 'Drive save cancelled.');
    }
  };

  const srcDoc = useMemo(() => {
    if (mode === 'html') return buildSandboxedHtmlSrcDoc(code, runId);
    if (mode === 'javascript') return buildSandboxedJsSrcDoc(code, runId);
    return '';
  }, [mode, code, runId]);

  const previewWidthClass =
    viewport === 'mobile'
      ? 'max-w-[390px] mx-auto border-x border-slate-200'
      : viewport === 'tablet'
        ? 'max-w-[768px] mx-auto border-x border-slate-200'
        : 'w-full';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50">
      {/* Top Studio Bar */}
      <div className="bg-white border-b border-slate-200 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => switchMode('html')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'html'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>HTML Renderer</span>
          </button>
          <button
            type="button"
            onClick={() => switchMode('javascript')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'javascript'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>JS Code Runner</span>
          </button>
          <button
            type="button"
            onClick={() => switchMode('markdown')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              mode === 'markdown'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Document Viewer</span>
          </button>

          <select
            defaultValue=""
            onChange={(e) => {
              handleLoadSource(e.target.value);
              e.target.value = '';
            }}
            aria-label="Load workspace file into lab"
            className="text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-700 max-w-[220px]"
          >
            <option value="">Load workspace or attached file...</option>
            <optgroup label="Attached Nexus Reference Corpus (8)">
              {ATTACHED_CORPUS_ASSETS.map((asset, i) => (
                <option key={asset.id} value={`corpus:${i}`}>
                  {asset.title}
                </option>
              ))}
            </optgroup>
            {projectFiles.length > 0 && (
              <optgroup label="xjterm Project Files">
                {projectFiles.map((f, i) => (
                  <option key={`pf-${i}`} value={`file:${i}`}>
                    {f.path}
                  </option>
                ))}
              </optgroup>
            )}
            {chapters.length > 0 && (
              <optgroup label="Publisher Chapters">
                {chapters.map((c, i) => (
                  <option key={`ch-${i}`} value={`chapter:${i}`}>
                    {c.title}
                  </option>
                ))}
              </optgroup>
            )}
            {artifacts.length > 0 && (
              <optgroup label="Audited Drive / Local Artifacts">
                {artifacts.slice(0, 30).map((a, i) => (
                  <option key={`art-${i}`} value={`artifact:${i}`}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onSendToFfeeArena && (
            <button
              type="button"
              onClick={() =>
                onSendToFfeeArena({
                  name: title,
                  medium: mode,
                  content: code,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-700 text-white hover:bg-sky-800 rounded-md cursor-pointer"
            >
              <Box className="w-3.5 h-3.5" />
              <span>Send to 3D FF-EE Arena</span>
            </button>
          )}
          {mode !== 'markdown' && (
            <button
              type="button"
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-teal-700 text-white hover:bg-teal-800 rounded-md cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run in Sandbox</span>
            </button>
          )}
          {mode === 'markdown' && (
            <button
              type="button"
              onClick={() => onPromoteToChapter(title.replace(/\.md$/i, ''), code)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 rounded-md cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>Send to Publisher</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
          <button
            type="button"
            disabled={!driveAccessToken}
            onClick={() => void handleSaveDrive()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 cursor-pointer"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Save to Drive</span>
          </button>
        </div>
      </div>

      {/* Main Split Editor + Renderer */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-[460px] divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left: Code / Document Source Editor + AI Co-Modifier */}
        <div className="flex flex-col min-h-0 bg-white">
          <div className="px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Document filename"
              className="font-mono text-xs text-slate-900 bg-white border border-slate-300 rounded px-2 py-1 w-64"
            />
            {previousCode !== null && (
              <button
                type="button"
                onClick={() => {
                  setCode(previousCode);
                  setPreviousCode(null);
                  setRunNonce((n) => n + 1);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Revert AI Edit</span>
              </button>
            )}
          </div>

          <textarea
            value={code}
            onChange={(e) => setCode(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full p-4 font-mono text-xs leading-relaxed text-slate-900 bg-white resize-none focus:outline-none min-h-[280px]"
          />

          {/* AI Co-Modification Bar */}
          <div className="border-t border-slate-200 bg-slate-50 p-3 space-y-2">
            <form onSubmit={handleAiModify} className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
              <input
                type="text"
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Ask Gemini to modify, add assertions, or verify this document/code..."
                className="flex-1 min-w-0 text-xs bg-white border border-slate-300 rounded-md px-3 py-1.5 focus:outline-none focus:border-slate-900"
              />
              <button
                type="submit"
                disabled={isAiRunning || !aiPrompt.trim()}
                className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 rounded-md disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAiRunning ? 'Updating...' : 'AI Modify & Run'}
              </button>
            </form>

            {aiError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5">
                {aiError}
              </div>
            )}

            {saveFeedback && (
              <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                {saveFeedback}
              </div>
            )}

            {aiReport && (
              <div className="bg-white border border-teal-200 rounded-md p-2.5 text-xs space-y-1.5">
                <div className="font-medium text-teal-900 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>{aiReport.explanation}</span>
                </div>
                {aiReport.verificationChecks.length > 0 && (
                  <ul className="list-disc pl-5 text-[11px] text-slate-600 space-y-0.5">
                    {aiReport.verificationChecks.map((chk, i) => (
                      <li key={i}>{chk}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Sandboxed Renderer + Console Output */}
        <div className="flex flex-col min-h-0 bg-white">
          <div className="px-4 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700">
              {mode === 'html'
                ? 'Sandboxed HTML / DOM Preview (Zero-Privilege Iframe)'
                : mode === 'javascript'
                  ? 'Isolated JavaScript Execution Harness'
                  : 'Rendered Document Preview'}
            </span>

            {mode === 'html' && (
              <div className="flex items-center gap-1">
                {(
                  [
                    ['desktop', Monitor],
                    ['tablet', Tablet],
                    ['mobile', Smartphone],
                  ] as const
                ).map(([vp, Icon]) => (
                  <button
                    key={vp}
                    type="button"
                    onClick={() => setViewport(vp)}
                    title={`${vp} viewport`}
                    className={`p-1 rounded cursor-pointer ${
                      viewport === vp
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1 min-h-[260px] bg-slate-100/60 overflow-auto">
            {mode === 'markdown' ? (
              <article className="max-w-3xl mx-auto bg-white min-h-full p-6 space-y-3 border-x border-slate-200">
                {renderMarkdownBlocks(code)}
              </article>
            ) : (
              <div className={`h-full ${previewWidthClass} bg-white`}>
                <iframe
                  key={runId}
                  title="Nexus Sandboxed Renderer"
                  sandbox="allow-scripts"
                  srcDoc={srcDoc}
                  className="w-full h-full min-h-[280px] border-0 bg-white"
                />
              </div>
            )}
          </div>

          {/* Sandbox Console & Assertion Readout */}
          {mode !== 'markdown' && (
            <div className="h-44 border-t border-slate-200 bg-slate-950 text-slate-100 flex flex-col shrink-0">
              <div className="px-3 py-1.5 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-teal-400" />
                  <span>Sandbox Console & Assertions ({consoleLogs.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setConsoleLogs([])}
                  className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] space-y-1">
                {consoleLogs.length === 0 ? (
                  <div className="text-slate-500">
                    Click &ldquo;Run in Sandbox&rdquo; or interact with the rendered preview to inspect output.
                  </div>
                ) : (
                  consoleLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className={
                        entry.level === 'error' || entry.level === 'fail'
                          ? 'text-rose-400'
                          : entry.level === 'pass'
                            ? 'text-emerald-400'
                            : entry.level === 'warn'
                              ? 'text-amber-300'
                              : entry.level === 'info'
                                ? 'text-sky-300'
                                : 'text-slate-200'
                      }
                    >
                      <span className="text-slate-500 mr-2">[{entry.timestamp}]</span>
                      <span className="uppercase mr-2 text-[10px] opacity-80">
                        {entry.level}
                      </span>
                      <span>{entry.text}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
