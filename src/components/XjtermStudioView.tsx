import React, { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  CheckCircle2,
  Download,
  FileCode2,
  GitBranch,
  Github,
  LogOut,
  Plus,
  Send,
  Terminal,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { GeneratedProjectFile, ScannedArtifact } from '../types/forensics';

interface XjtermStudioViewProps {
  artifacts: ScannedArtifact[];
  projectName: string;
  projectFiles: GeneratedProjectFile[];
  snippets: string[];
  driveAccessToken: string | null;
  onUpdateProject: (name: string, files: GeneratedProjectFile[]) => void;
  onUpdateSnippets: (snippets: string[]) => void;
  onSaveZipToDrive: (filename: string, blob: Blob) => Promise<void>;
}

interface TerminalLine {
  id: string;
  kind: 'cmd' | 'out' | 'ok' | 'err';
  text: string;
}

interface GitHubUser {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
}

interface GitHubRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
}

export const XjtermStudioView: React.FC<XjtermStudioViewProps> = ({
  artifacts,
  projectName,
  projectFiles,
  snippets,
  driveAccessToken,
  onUpdateProject,
  onUpdateSnippets,
  onSaveZipToDrive,
}) => {
  const [engineMode, setEngineMode] = useState<'gemini' | 'ollama'>('gemini');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [ollamaModel, setOllamaModel] = useState('qwen2.5-coder');
  const [inputCmd, setInputCmd] = useState('');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isBusy, setIsBusy] = useState(false);

  const [lines, setLines] = useState<TerminalLine[]>([
    {
      id: 'init-1',
      kind: 'ok',
      text: 'Nexus xjterm interactive synthesizer ready (Gemini 4 Hydrogen + optional local Ollama bridge).',
    },
    {
      id: 'init-2',
      kind: 'out',
      text: 'Type "help" for commands, or enter any feature prompt (e.g. "synth enclave snapshot verifier CLI").',
    },
  ]);

  const [newSnippet, setNewSnippet] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(
    projectFiles[0]?.path ?? null
  );

  // GitHub OAuth state (opaque session token strictly in React memory)
  const [ghSessionToken, setGhSessionToken] = useState<string | null>(null);
  const [ghUser, setGhUser] = useState<GitHubUser | null>(null);
  const [ghConfigured, setGhConfigured] = useState<boolean>(false);
  const [ghCallbackUrl, setGhCallbackUrl] = useState<string>('');
  const [ghRepos, setGhRepos] = useState<GitHubRepo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState('');
  const [createNewRepo, setCreateNewRepo] = useState(true);
  const [newRepoName, setNewRepoName] = useState(projectName || 'nexus-synth-project');
  const [isPrivateRepo, setIsPrivateRepo] = useState(true);
  const [commitMessage, setCommitMessage] = useState('Initial commit from Nexus xjterm');
  const [confirmPushOpen, setConfirmPushOpen] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<{
    repoFullName: string;
    repoHtmlUrl: string;
    count: number;
  } | null>(null);

  const terminalEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  useEffect(() => {
    if (projectFiles.length > 0 && !projectFiles.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(projectFiles[0].path);
    }
  }, [projectFiles, selectedFilePath]);

  useEffect(() => {
    setNewRepoName(projectName || 'nexus-synth-project');
  }, [projectName]);

  // Check GitHub OAuth configuration status
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/github/status');
        if (res.ok) {
          const data = (await res.json()) as {
            configured: boolean;
            callbackUrl: string;
          };
          setGhConfigured(data.configured);
          setGhCallbackUrl(data.callbackUrl);
        }
      } catch {
        // Ignore transient startup status check error
      }
    })();
  }, []);

  // Listen for GitHub OAuth popup completion
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      if (event.data?.type === 'GITHUB_OAUTH_SUCCESS' && event.data.sessionToken) {
        const token = String(event.data.sessionToken);
        setGhSessionToken(token);
        setGhUser(event.data.user as GitHubUser);
        appendLine('ok', `GitHub connected as @${event.data.user?.login}.`);
        void loadGitHubRepos(token);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const appendLine = (kind: TerminalLine['kind'], text: string) => {
    setLines((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  };

  const loadGitHubRepos = async (token: string) => {
    try {
      const res = await fetch('/api/github/repos', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = (await res.json()) as { repos: GitHubRepo[] };
      setGhRepos(data.repos ?? []);
      if (data.repos?.[0]) {
        setSelectedRepo(data.repos[0].full_name);
      }
    } catch {
      // ignore
    }
  };

  const handleConnectGitHub = async () => {
    try {
      const res = await fetch('/api/github/auth-url');
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        appendLine('err', data.error || 'GitHub OAuth is not configured on the server.');
        return;
      }
      const popup = window.open(data.url, 'github_oauth_popup', 'width=640,height=720');
      if (!popup) {
        appendLine('err', 'Popup blocked by browser. Allow popups to sign into GitHub.');
      }
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'Unable to start GitHub OAuth flow.'
      );
    }
  };

  const handleDisconnectGitHub = async () => {
    if (ghSessionToken) {
      await fetch('/api/github/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ghSessionToken}` },
      }).catch(() => undefined);
    }
    setGhSessionToken(null);
    setGhUser(null);
    setGhRepos([]);
    appendLine('out', 'Disconnected GitHub session.');
  };

  const runSynthesis = async (promptText: string) => {
    setIsBusy(true);
    appendLine(
      'out',
      `[${engineMode === 'gemini' ? 'gemini-4-hydrogen' : `ollama:${ollamaModel}`}] Synthesizing project from prompt & ${snippets.length} sparse snippet(s)...`
    );

    try {
      if (engineMode === 'ollama') {
        const res = await fetch(`${ollamaUrl.replace(/\/+$/, '')}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: ollamaModel,
            stream: false,
            prompt: `Return ONLY valid JSON with keys summary, projectName, commands (string[]), files ([{path, language, summary, content}]). Build: ${promptText}\nSnippets:\n${snippets.join('\n---\n')}`,
          }),
        });
        if (!res.ok) {
          throw new Error(`Local Ollama endpoint returned HTTP ${res.status}.`);
        }
        const raw = (await res.json()) as { response?: string };
        const jsonMatch = (raw.response || '').match(/\{[\s\S]*\}/);
        const parsed = jsonMatch
          ? JSON.parse(jsonMatch[0])
          : {
              summary: raw.response || 'Ollama returned raw text output.',
              projectName: 'ollama-project',
              commands: [],
              files: [
                {
                  path: 'README.md',
                  language: 'markdown',
                  summary: 'Ollama generated specification',
                  content: raw.response || '',
                },
              ],
            };
        const mergedFiles = [...projectFiles];
        for (const f of (parsed.files ?? []) as GeneratedProjectFile[]) {
          const idx = mergedFiles.findIndex((existing) => existing.path === f.path);
          if (idx >= 0) mergedFiles[idx] = f;
          else mergedFiles.push(f);
        }
        onUpdateProject(parsed.projectName || projectName, mergedFiles);
        appendLine('ok', parsed.summary || 'Ollama synthesis complete.');
        return;
      }

      const res = await fetch('/api/gemini/terminal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptText,
          snippets,
          driveContext: artifacts.slice(0, 25).map((a) => ({
            path: a.path,
            terms: a.keywordHits.map((k) => k.term),
            enclave: Boolean(a.isEnclave),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gemini terminal synthesis failed.');

      const incoming = (data.files ?? []) as GeneratedProjectFile[];
      const merged = [...projectFiles];
      for (const file of incoming) {
        const idx = merged.findIndex((f) => f.path === file.path);
        if (idx >= 0) merged[idx] = file;
        else merged.push(file);
      }
      onUpdateProject(data.projectName || projectName, merged);
      if (incoming[0]) setSelectedFilePath(incoming[0].path);

      appendLine('ok', data.summary || `Generated ${incoming.length} file(s).`);
      for (const f of incoming) {
        appendLine('out', `  + ${f.path} (${f.language}) — ${f.summary}`);
      }
      if (Array.isArray(data.commands) && data.commands.length > 0) {
        appendLine('out', `Suggested commands: ${data.commands.join('  |  ')}`);
      }
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'Synthesis failed.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleCommandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inputCmd.trim();
    if (!raw || isBusy) return;

    setCmdHistory((prev) => [raw, ...prev.slice(0, 40)]);
    setHistoryIndex(-1);
    setInputCmd('');
    appendLine('cmd', `nexus@xjterm:~$ ${raw}`);

    const lower = raw.toLowerCase();
    if (lower === 'help') {
      appendLine(
        'out',
        'Commands: help | clear | ls | status | enclave | cat <path> | synth <prompt> | git status | git push | export zip'
      );
      return;
    }
    if (lower === 'clear') {
      setLines([]);
      return;
    }
    if (lower === 'ls') {
      if (projectFiles.length === 0) {
        appendLine('out', '(empty workspace — run "synth <idea>" to build project files)');
      } else {
        projectFiles.forEach((f) => appendLine('out', `  ${f.path}  [${f.language}]`));
      }
      return;
    }
    if (lower === 'status' || lower === 'git status') {
      appendLine(
        'out',
        `Project: ${projectName} | Staged files: ${projectFiles.length} | Snippets: ${snippets.length} | Audited Drive docs: ${artifacts.length} | GitHub: ${ghUser ? `@${ghUser.login}` : 'disconnected'}`
      );
      return;
    }
    if (lower === 'enclave') {
      const enclaves = artifacts.filter((a) => a.isEnclave);
      if (enclaves.length === 0) {
        appendLine('out', 'No enclave documents audited yet. Run Google Drive Audit first.');
      } else {
        enclaves.slice(0, 15).forEach((a) => appendLine('ok', `  [ENCLAVE] ${a.path}`));
      }
      return;
    }
    if (lower.startsWith('cat ')) {
      const target = raw.slice(4).trim();
      const found = projectFiles.find((f) => f.path === target || f.path.endsWith(target));
      if (!found) {
        appendLine('err', `File not found in xjterm workspace: ${target}`);
      } else {
        setSelectedFilePath(found.path);
        appendLine('out', found.content.slice(0, 800));
      }
      return;
    }
    if (lower === 'export zip') {
      await handleDownloadProjectZip();
      return;
    }
    if (lower === 'git push') {
      if (!ghSessionToken) {
        appendLine('err', 'Connect GitHub first using the "Connect GitHub" button.');
        return;
      }
      if (projectFiles.length === 0) {
        appendLine('err', 'No files staged to push. Synthesize a project first.');
        return;
      }
      setConfirmPushOpen(true);
      return;
    }

    const promptText = lower.startsWith('synth ') ? raw.slice(6).trim() : raw;
    await runSynthesis(promptText);
  };

  const buildProjectZipBlob = async (): Promise<Blob> => {
    const zip = new JSZip();
    for (const file of projectFiles) {
      zip.file(file.path, file.content);
    }
    return zip.generateAsync({ type: 'blob' });
  };

  const handleDownloadProjectZip = async () => {
    if (projectFiles.length === 0) return;
    const blob = await buildProjectZipBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${projectName || 'nexus-project'}.zip`;
    a.click();
    URL.revokeObjectURL(url);
    appendLine('ok', `Downloaded ${projectName || 'nexus-project'}.zip (${projectFiles.length} file(s)).`);
  };

  const handlePushToGitHub = async () => {
    if (!ghSessionToken) return;
    setIsPublishing(true);
    try {
      const res = await fetch('/api/github/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ghSessionToken}`,
        },
        body: JSON.stringify({
          repoFullName: createNewRepo ? undefined : selectedRepo,
          createNewRepo,
          newRepoName,
          isPrivate: isPrivateRepo,
          commitMessage,
          files: projectFiles.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'GitHub publish failed.');

      setPublishResult({
        repoFullName: data.repoFullName,
        repoHtmlUrl: data.repoHtmlUrl,
        count: data.committed?.length ?? projectFiles.length,
      });
      appendLine(
        'ok',
        `Published ${data.committed?.length ?? projectFiles.length} file(s) to ${data.repoFullName} (${data.repoHtmlUrl}).`
      );
      setConfirmPushOpen(false);
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'GitHub push failed.'
      );
    } finally {
      setIsPublishing(false);
    }
  };

  const selectedFile =
    projectFiles.find((f) => f.path === selectedFilePath) ?? null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            xjterm Snippet-to-Project Studio & GitHub Publisher
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono">{projectName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{projectFiles.length} staged file(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{snippets.length} sparse snippet(s)</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setEngineMode('gemini')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer ${
                engineMode === 'gemini'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Gemini Engine
            </button>
            <button
              type="button"
              onClick={() => setEngineMode('ollama')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer ${
                engineMode === 'ollama'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              Local Ollama
            </button>
          </div>

          {ghUser ? (
            <button
              type="button"
              onClick={() => void handleDisconnectGitHub()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <Github className="w-3.5 h-3.5" />
              <span>@{ghUser.login}</span>
              <LogOut className="w-3 h-3 text-slate-400" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnectGitHub()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <Github className="w-3.5 h-3.5" />
              <span>Connect GitHub</span>
            </button>
          )}
        </div>
      </div>

      {engineMode === 'ollama' && (
        <div className="bg-white border border-slate-200 rounded-md p-3.5 flex flex-wrap items-center gap-3 text-xs">
          <span className="font-medium text-slate-900">Local Ollama Endpoint:</span>
          <input
            type="text"
            value={ollamaUrl}
            onChange={(e) => setOllamaUrl(e.target.value)}
            className="px-2.5 py-1 border border-slate-200 rounded-sm font-mono text-xs w-56"
            placeholder="http://localhost:11434"
          />
          <span className="text-slate-500">Model:</span>
          <input
            type="text"
            value={ollamaModel}
            onChange={(e) => setOllamaModel(e.target.value)}
            className="px-2.5 py-1 border border-slate-200 rounded-sm font-mono text-xs w-40"
          />
          <span className="text-slate-500">
            Calls run directly from your browser to your local Ollama daemon.
          </span>
        </div>
      )}

      {!ghConfigured && !ghUser && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-md px-4 py-3 text-xs text-amber-950 leading-relaxed">
          <span className="font-semibold">GitHub OAuth Setup: </span>
          To publish repositories directly, create a GitHub OAuth App with callback URL{' '}
          <span className="font-mono break-all">
            {ghCallbackUrl || `${window.location.origin}/auth/github/callback`}
          </span>{' '}
          and add <span className="font-mono">GITHUB_CLIENT_ID</span> and{' '}
          <span className="font-mono">GITHUB_CLIENT_SECRET</span> in Settings → Secrets. You can still synthesize projects and export ZIP bundles or save to Google Drive immediately.
        </div>
      )}

      {/* Main Grid: xjterm Console + Sparse Snippets on left, Project Files & GitHub Push on right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 columns: CSS Terminal xjterm + Sparse Snippet Tray */}
        <div className="lg:col-span-7 space-y-5">
          {/* CSS Terminal xjterm */}
          <div className="bg-slate-950 text-slate-100 rounded-md border border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs font-mono">
              <div className="flex items-center gap-2 text-slate-300">
                <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                <span>xjterm · nexus-synth-shell</span>
              </div>
              <span className="text-slate-500">
                {engineMode === 'gemini' ? 'gemini-4-hydrogen' : ollamaModel}
              </span>
            </div>

            <div className="h-[340px] overflow-y-auto p-4 font-mono text-xs space-y-1.5 leading-relaxed">
              {lines.map((line) => (
                <div
                  key={line.id}
                  className={
                    line.kind === 'cmd'
                      ? 'text-sky-300 font-medium'
                      : line.kind === 'ok'
                        ? 'text-emerald-400'
                        : line.kind === 'err'
                          ? 'text-rose-400'
                          : 'text-slate-300 whitespace-pre-wrap break-words'
                  }
                >
                  {line.text}
                </div>
              ))}
              {isBusy && (
                <div className="text-amber-300">Synthesizing workspace artifacts...</div>
              )}
              <div ref={terminalEndRef} />
            </div>

            <form
              onSubmit={(e) => void handleCommandSubmit(e)}
              className="border-t border-slate-800 bg-slate-900/70 px-3 py-2.5 flex items-center gap-2"
            >
              <span className="font-mono text-xs text-emerald-400 shrink-0">
                nexus@xjterm:~$
              </span>
              <input
                type="text"
                value={inputCmd}
                onChange={(e) => setInputCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(historyIndex + 1, cmdHistory.length - 1);
                    setHistoryIndex(nextIdx);
                    setInputCmd(cmdHistory[nextIdx]);
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (historyIndex <= 0) {
                      setHistoryIndex(-1);
                      setInputCmd('');
                    } else {
                      const nextIdx = historyIndex - 1;
                      setHistoryIndex(nextIdx);
                      setInputCmd(cmdHistory[nextIdx]);
                    }
                  }
                }}
                placeholder='synth "enclave sync verifier with SHA-256 ledger" or type help'
                className="flex-1 bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-sm disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3 h-3" />
                <span>Run</span>
              </button>
            </form>
          </div>

          {/* Sparse Snippets & Features Tray */}
          <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-900">
                Sparse Snippets & Feature Seeds ({snippets.length})
              </h2>
              {snippets.length > 0 && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    void runSynthesis(
                      `Assemble a cohesive, runnable project integrating all ${snippets.length} supplied feature snippets.`
                    )
                  }
                  className="px-3 py-1 text-xs font-medium bg-slate-900 text-white rounded-sm hover:bg-slate-800 cursor-pointer"
                >
                  Synthesize From Snippets
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <textarea
                rows={2}
                value={newSnippet}
                onChange={(e) => setNewSnippet(e.target.value)}
                placeholder="Paste a sparse code snippet, bash command, schema fragment, or feature requirement..."
                className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-slate-400"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newSnippet.trim()) return;
                  onUpdateSnippets([...snippets, newSnippet.trim()]);
                  setNewSnippet('');
                }}
                className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-md self-start inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>

            {snippets.length > 0 && (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md max-h-40 overflow-y-auto">
                {snippets.map((snip, idx) => (
                  <div
                    key={idx}
                    className="px-3 py-2 flex items-start justify-between gap-2 text-xs font-mono text-slate-700"
                  >
                    <span className="line-clamp-2 break-words">{snip}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSnippets(snippets.filter((_, i) => i !== idx))
                      }
                      className="text-slate-400 hover:text-rose-700 shrink-0 cursor-pointer"
                      aria-label="Remove snippet"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right 5 columns: Generated Project Tree + Publish Controls */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Generated Project Files ({projectFiles.length})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={projectFiles.length === 0}
                  onClick={() => void handleDownloadProjectZip()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>ZIP</span>
                </button>
                {driveAccessToken && (
                  <button
                    type="button"
                    disabled={projectFiles.length === 0}
                    onClick={async () => {
                      const blob = await buildProjectZipBlob();
                      await onSaveZipToDrive(`${projectName || 'nexus-project'}.zip`, blob);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 text-slate-800 rounded-sm hover:bg-slate-100 disabled:opacity-45 cursor-pointer"
                  >
                    <UploadCloud className="w-3 h-3" />
                    <span>Drive</span>
                  </button>
                )}
              </div>
            </div>

            {projectFiles.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                No project files staged yet. Run a synthesis prompt in xjterm to create files.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                <div className="flex flex-wrap gap-1 p-2.5 bg-slate-50/70">
                  {projectFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      onClick={() => setSelectedFilePath(f.path)}
                      className={`px-2.5 py-1 text-[11px] font-mono rounded-sm cursor-pointer ${
                        selectedFilePath === f.path
                          ? 'bg-slate-900 text-white'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {f.path}
                    </button>
                  ))}
                </div>

                {selectedFile && (
                  <div className="p-3 space-y-2">
                    <div className="text-[11px] text-slate-500 flex items-center justify-between">
                      <span>{selectedFile.summary}</span>
                      <span className="font-mono">{selectedFile.language}</span>
                    </div>
                    <textarea
                      rows={12}
                      value={selectedFile.content}
                      onChange={(e) => {
                        const updated = projectFiles.map((f) =>
                          f.path === selectedFile.path
                            ? { ...f, content: e.target.value }
                            : f
                        );
                        onUpdateProject(projectName, updated);
                      }}
                      className="w-full p-3 font-mono text-[11px] bg-slate-950 text-slate-100 rounded-md border border-slate-800 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* GitHub Repository Publish Card */}
          <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900 flex items-center gap-1.5">
                <GitBranch className="w-3.5 h-3.5 text-slate-500" />
                <span>Publish to GitHub</span>
              </h2>
              <span className="font-mono text-[11px] text-slate-500">
                {ghUser ? `Signed in: @${ghUser.login}` : 'Not connected'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreateNewRepo(true)}
                className={`px-2.5 py-1 rounded-sm font-medium cursor-pointer ${
                  createNewRepo
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                New Repo
              </button>
              <button
                type="button"
                onClick={() => setCreateNewRepo(false)}
                className={`px-2.5 py-1 rounded-sm font-medium cursor-pointer ${
                  !createNewRepo
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                Existing Repo
              </button>
            </div>

            {createNewRepo ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  placeholder="repository-name"
                  className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md"
                />
                <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPrivateRepo}
                    onChange={(e) => setIsPrivateRepo(e.target.checked)}
                  />
                  <span>Create as private repository</span>
                </label>
              </div>
            ) : (
              <select
                value={selectedRepo}
                onChange={(e) => setSelectedRepo(e.target.value)}
                className="w-full px-3 py-1.5 font-mono text-xs border border-slate-200 rounded-md bg-white"
              >
                {ghRepos.length === 0 ? (
                  <option value="">Connect GitHub to load repositories</option>
                ) : (
                  ghRepos.map((r) => (
                    <option key={r.id} value={r.full_name}>
                      {r.full_name} {r.private ? '(private)' : '(public)'}
                    </option>
                  ))
                )}
              </select>
            )}

            <input
              type="text"
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder="Commit message"
              className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md"
            />

            <button
              type="button"
              disabled={!ghSessionToken || projectFiles.length === 0 || isPublishing}
              onClick={() => setConfirmPushOpen(true)}
              className="w-full py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
            >
              Review & Push {projectFiles.length} File(s) to GitHub
            </button>

            {publishResult && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-900 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Pushed {publishResult.count} file(s) to {publishResult.repoFullName}
                  </span>
                </span>
                <a
                  href={publishResult.repoHtmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-medium shrink-0"
                >
                  Open
                </a>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Modal before GitHub Commit/Push */}
      {confirmPushOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Confirm GitHub Repository Publish
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will {createNewRepo ? `create repository "${newRepoName}" (${isPrivateRepo ? 'private' : 'public'}) and commit` : `commit directly to "${selectedRepo}"`}{' '}
              <span className="font-mono font-medium text-slate-900">
                {projectFiles.length} file(s)
              </span>{' '}
              under commit message "{commitMessage}".
            </p>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-md p-2.5 font-mono text-[11px] text-slate-700 space-y-1 bg-slate-50">
              {projectFiles.map((f) => (
                <div key={f.path}>+ {f.path}</div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmPushOpen(false)}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPublishing}
                onClick={() => void handlePushToGitHub()}
                className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {isPublishing ? 'Pushing...' : 'Confirm & Push'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
