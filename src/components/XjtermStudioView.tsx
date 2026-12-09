import React, { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  Github,
  KeyRound,
  LogOut,
  Plus,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { GeneratedProjectFile, ScannedArtifact } from '../types/forensics';
import {
  encodeReversedSeq2SeqVector,
  openZenithBroadcastChannel,
  ZenithSilentDriftEngine,
} from '../utils/zenithSeq2SeqChannel';
import {
  formatBytes,
  getRuntimeLabel,
  UniversalPackageManifest,
} from '../utils/universalPackageEngine';

interface XjtermStudioViewProps {
  artifacts: ScannedArtifact[];
  projectName: string;
  projectFiles: GeneratedProjectFile[];
  snippets: string[];
  driveAccessToken: string | null;
  onUpdateProject: (name: string, files: GeneratedProjectFile[]) => void;
  onUpdateSnippets: (snippets: string[]) => void;
  onSaveZipToDrive: (filename: string, blob: Blob) => Promise<void>;
  installedPackages?: UniversalPackageManifest[];
  onPkgRun?: (packageId: string) => void;
  onPkgConfig?: (packageId: string, key: string, value: string) => Promise<string>;
  onPkgExport?: (packageId: string) => Promise<string>;
  onPkgRemove?: (packageId: string) => Promise<string>;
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
  installedPackages = [],
  onPkgRun,
  onPkgConfig,
  onPkgExport,
  onPkgRemove,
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
  const [ghServerTokenConfigured, setGhServerTokenConfigured] = useState<boolean>(false);
  const [ghClientId, setGhClientId] = useState<string | null>(null);
  const [ghCallbackUrl, setGhCallbackUrl] = useState<string>('');
  const [pendingAuth, setPendingAuth] = useState<{
    url: string;
    redirectUri: string;
    state: string;
    isGitHubApp: boolean;
    clientId: string;
  } | null>(null);
  const [pendingDeviceAuth, setPendingDeviceAuth] = useState<{
    flowId: string;
    userCode: string;
    verificationUri: string;
    expiresAt: number;
    interval: number;
    clientId: string;
    isGitHubApp: boolean;
  } | null>(null);
  const [copiedDeviceCode, setCopiedDeviceCode] = useState(false);
  const [isStartingDeviceLogin, setIsStartingDeviceLogin] = useState(false);
  const [isConnectingServerToken, setIsConnectingServerToken] = useState(false);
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
  const pollTimerRef = useRef<number | null>(null);
  const devicePollTimerRef = useRef<number | null>(null);
  const zenithEngineRef = useRef<ZenithSilentDriftEngine>(new ZenithSilentDriftEngine());

  const stopOAuthPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (devicePollTimerRef.current !== null) {
      window.clearTimeout(devicePollTimerRef.current);
      devicePollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  useEffect(() => {
    return () => {
      stopOAuthPolling();
    };
  }, [stopOAuthPolling]);

  useEffect(() => {
    if (projectFiles.length > 0 && !projectFiles.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(projectFiles[0].path);
    }
  }, [projectFiles, selectedFilePath]);

  useEffect(() => {
    setNewRepoName(projectName || 'nexus-synth-project');
  }, [projectName]);

  const appendLine = useCallback((kind: TerminalLine['kind'], text: string) => {
    setLines((prev) => [
      ...prev,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, kind, text },
    ]);
  }, []);

  const loadGitHubRepos = useCallback(async (token: string) => {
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
  }, []);

  const completeGitHubAuth = useCallback(
    (token: string, user: GitHubUser, sourceLabel?: string) => {
      stopOAuthPolling();
      setPendingAuth(null);
      setPendingDeviceAuth(null);
      setGhSessionToken(token);
      setGhUser(user);
      appendLine(
        'ok',
        `✓ Logged in to github.com as @${user.login}${sourceLabel ? ` (${sourceLabel})` : ''} — GitHub session & repositories assigned.`
      );
      void loadGitHubRepos(token);
    },
    [appendLine, loadGitHubRepos, stopOAuthPolling]
  );

  // Check GitHub OAuth & server token configuration status
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/github/status');
        if (res.ok) {
          const data = (await res.json()) as {
            configured: boolean;
            serverTokenConfigured?: boolean;
            clientId?: string | null;
            isGitHubApp?: boolean;
            callbackUrl: string;
          };
          setGhConfigured(data.configured);
          setGhServerTokenConfigured(Boolean(data.serverTokenConfigured));
          setGhClientId(data.clientId ?? null);
          setGhCallbackUrl(data.callbackUrl);
        }
      } catch {
        // Ignore transient startup status check error
      }
    })();
  }, []);

  // Listen for GitHub OAuth popup completion across dev/shared preview origins
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const isTrustedOrigin =
        event.origin === window.location.origin ||
        /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(event.origin) ||
        /^http:\/\/localhost:\d+$/.test(event.origin);
      if (!isTrustedOrigin) {
        return;
      }
      if (event.data?.type === 'GITHUB_OAUTH_SUCCESS' && event.data.sessionToken && event.data.user) {
        completeGitHubAuth(
          String(event.data.sessionToken),
          event.data.user as GitHubUser,
          'OAuth popup'
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [completeGitHubAuth]);

  const startOAuthPolling = useCallback(
    (state: string) => {
      stopOAuthPolling();
      const startedAt = Date.now();
      pollTimerRef.current = window.setInterval(() => {
        if (Date.now() - startedAt > 3 * 60 * 1000) {
          stopOAuthPolling();
          setPendingAuth(null);
          appendLine('err', 'GitHub authorization timed out after 3 minutes. Click Connect GitHub to retry.');
          return;
        }
        void (async () => {
          try {
            const res = await fetch(`/api/github/oauth-poll?state=${encodeURIComponent(state)}`);
            if (!res.ok) return;
            const data = (await res.json()) as {
              status: 'pending' | 'completed' | 'error' | 'expired' | 'invalid';
              sessionToken?: string;
              user?: GitHubUser;
              error?: string;
            };
            if (data.status === 'completed' && data.sessionToken && data.user) {
              completeGitHubAuth(data.sessionToken, data.user, 'OAuth verified');
            } else if (data.status === 'error' || data.status === 'expired' || data.status === 'invalid') {
              stopOAuthPolling();
              setPendingAuth(null);
              appendLine('err', data.error || 'GitHub authorization did not complete.');
            }
          } catch {
            // Keep polling on transient network hiccup
          }
        })();
      }, 1500);
    },
    [appendLine, completeGitHubAuth, stopOAuthPolling]
  );

  const handleConnectGitHub = async () => {
    try {
      const res = await fetch('/api/github/auth-url');
      const data = (await res.json()) as {
        url?: string;
        redirectUri?: string;
        state?: string;
        isGitHubApp?: boolean;
        clientId?: string;
        error?: string;
      };
      if (!res.ok || !data.url || !data.state) {
        appendLine('err', data.error || 'GitHub OAuth is not configured on the server.');
        return;
      }
      if (!data.url.startsWith('https://github.com/login/oauth/authorize')) {
        appendLine('err', 'Unexpected GitHub authorization URL returned by server.');
        return;
      }

      setPendingAuth({
        url: data.url,
        redirectUri: data.redirectUri || ghCallbackUrl,
        state: data.state,
        isGitHubApp: Boolean(data.isGitHubApp),
        clientId: data.clientId || ghClientId || '',
      });
      startOAuthPolling(data.state);
      appendLine(
        'out',
        'GitHub authorization link ready — click "Open GitHub Authorization" above to approve in a new tab. Nexus Studio will connect automatically once GitHub redirects back.'
      );
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'Unable to start GitHub OAuth flow.'
      );
    }
  };

  const scheduleDevicePoll = useCallback(
    (flowId: string, intervalSeconds: number) => {
      if (devicePollTimerRef.current !== null) {
        window.clearTimeout(devicePollTimerRef.current);
      }
      devicePollTimerRef.current = window.setTimeout(() => {
        void (async () => {
          try {
            const res = await fetch('/api/github/device/poll', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ flowId }),
            });
            const data = (await res.json()) as {
              status: 'pending' | 'completed' | 'error' | 'expired' | 'invalid';
              interval?: number;
              sessionToken?: string;
              user?: GitHubUser;
              error?: string;
            };
            if (data.status === 'completed' && data.sessionToken && data.user) {
              completeGitHubAuth(data.sessionToken, data.user, 'gh auth login');
              return;
            }
            if (data.status === 'pending') {
              const nextInterval = Math.max(5, Number(data.interval) || intervalSeconds);
              scheduleDevicePoll(flowId, nextInterval);
              return;
            }
            stopOAuthPolling();
            setPendingDeviceAuth(null);
            appendLine('err', data.error || 'GitHub CLI device login did not complete.');
          } catch {
            // Retry cleanly on transient hiccup
            scheduleDevicePoll(flowId, Math.max(5, intervalSeconds));
          }
        })();
      }, Math.max(5, intervalSeconds) * 1000);
    },
    [appendLine, completeGitHubAuth, stopOAuthPolling]
  );

  const handleStartGhCliLogin = async () => {
    setIsStartingDeviceLogin(true);
    stopOAuthPolling();
    setPendingAuth(null);
    appendLine('out', '? What account do you want to log into? GitHub.com');
    appendLine('out', '? How would you like to authenticate GitHub CLI? Login with a one-time code (Device Flow)');
    try {
      const res = await fetch('/api/github/device/start', {
        method: 'POST',
      });
      const data = (await res.json()) as {
        flowId?: string;
        userCode?: string;
        verificationUri?: string;
        expiresIn?: number;
        interval?: number;
        clientId?: string;
        isGitHubApp?: boolean;
        error?: string;
      };
      if (!res.ok || !data.flowId || !data.userCode || !data.verificationUri) {
        appendLine('err', data.error || 'Unable to start gh auth login device flow.');
        return;
      }
      if (!data.verificationUri.startsWith('https://github.com/')) {
        appendLine('err', 'Unexpected GitHub device verification URI returned by server.');
        return;
      }

      const interval = Math.max(5, Number(data.interval) || 5);
      setCopiedDeviceCode(false);
      setPendingDeviceAuth({
        flowId: data.flowId,
        userCode: data.userCode,
        verificationUri: data.verificationUri,
        expiresAt: Date.now() + (Number(data.expiresIn) || 900) * 1000,
        interval,
        clientId: data.clientId || ghClientId || '',
        isGitHubApp: Boolean(data.isGitHubApp),
      });

      appendLine('ok', `! First copy your one-time code: ${data.userCode}`);
      appendLine(
        'out',
        `Open ${data.verificationUri} (button above) and enter ${data.userCode}. Waiting for GitHub to confirm and auto-assign your session...`
      );
      scheduleDevicePoll(data.flowId, interval);
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'Unable to start gh auth login.'
      );
    } finally {
      setIsStartingDeviceLogin(false);
    }
  };

  const handleCopyDeviceCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedDeviceCode(true);
      window.setTimeout(() => setCopiedDeviceCode(false), 2000);
    } catch {
      appendLine('out', `One-time code: ${code}`);
    }
  };

  const handleConnectServerToken = async () => {
    setIsConnectingServerToken(true);
    try {
      const apps = getApps();
      const firebaseUser = apps.length > 0 ? getAuth(apps[0]).currentUser : null;
      const idToken = firebaseUser ? await firebaseUser.getIdToken() : null;
      if (!idToken) {
        appendLine(
          'err',
          'Sign in with Google first (top bar) to connect using the server GITHUB_TOKEN.'
        );
        return;
      }
      const res = await fetch('/api/github/connect-server-token', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = (await res.json()) as {
        sessionToken?: string;
        user?: GitHubUser;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.user) {
        appendLine('err', data.error || 'Unable to connect using server GITHUB_TOKEN.');
        return;
      }
      completeGitHubAuth(data.sessionToken, data.user, 'server token');
    } catch (err) {
      appendLine(
        'err',
        err instanceof Error ? err.message : 'Server GitHub token connection failed.'
      );
    } finally {
      setIsConnectingServerToken(false);
    }
  };

  const handleDisconnectGitHub = async () => {
    stopOAuthPolling();
    setPendingAuth(null);
    setPendingDeviceAuth(null);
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
        'Commands: help | clear | ls | status | enclave | cat <path> | synth <prompt> | pkg list | pkg info <id> | pkg inspect <id> | pkg run <id> | pkg config <id> <key> <val> | pkg export <id> | pkg remove <id> | gh auth login | gh auth status | gh auth logout | gh repo list | seq2seq <text> | zenith [text] | git status | git push | export zip'
      );
      return;
    }
    if (lower === 'pkg' || lower.startsWith('pkg ')) {
      const parts = raw.split(/\s+/).filter(Boolean);
      const sub = (parts[1] || 'list').toLowerCase();
      const targetQuery = parts[2] || '';
      const findPkg = (queryStr: string): UniversalPackageManifest | undefined => {
        const q = queryStr.toLowerCase();
        return installedPackages.find(
          (p) => p.id.toLowerCase() === q || p.slug.toLowerCase() === q || p.name.toLowerCase().includes(q)
        );
      };

      if (sub === 'list' || sub === 'ls') {
        if (installedPackages.length === 0) {
          appendLine('out', '[pkg] No universal packages installed yet. Open the Package Manager tab to install a .zip archive.');
          return;
        }
        appendLine('ok', `[pkg] ${installedPackages.length} universal package(s) installed:`);
        installedPackages.forEach((p) => {
          appendLine(
            'out',
            `  ${p.slug} (v${p.version}) · ${getRuntimeLabel(p.detectedType)} · ${p.fileCount} files · ${formatBytes(p.totalBytes)} · sha256:${p.sha256.slice(0, 10)}`
          );
        });
        return;
      }

      if (!targetQuery) {
        appendLine('err', `[pkg] Missing package slug or id. Usage: pkg ${sub} <slug|id>`);
        return;
      }

      const matched = findPkg(targetQuery);
      if (!matched) {
        appendLine('err', `[pkg] Package "${targetQuery}" not found. Run "pkg list" to see installed packages.`);
        return;
      }

      if (sub === 'info') {
        appendLine('ok', `[pkg] ${matched.name} (${matched.slug}) v${matched.version}`);
        appendLine('out', `  id: ${matched.id} | runtime: ${getRuntimeLabel(matched.detectedType)} | status: ${matched.installStatus}`);
        appendLine('out', `  entry: ${matched.entryPoint} -> ${matched.universalEntry} | sha256: ${matched.sha256}`);
        const envKeys = Object.keys(matched.config.envVars || {});
        appendLine('out', `  adapters: ${matched.targetAdapters.join(', ')} | env keys: ${envKeys.length ? envKeys.join(', ') : '(none)'}`);
        return;
      }

      if (sub === 'inspect') {
        appendLine('ok', `[pkg] Structural remap for ${matched.slug} (${matched.structureMap.length} files):`);
        matched.structureMap.slice(0, 16).forEach((entry) => {
          appendLine('out', `  ${entry.originalPath}  ->  ${entry.universalPath} (${formatBytes(entry.byteSize)})`);
        });
        if (matched.structureMap.length > 16) {
          appendLine('out', `  ... and ${matched.structureMap.length - 16} more mapped file(s).`);
        }
        return;
      }

      if (sub === 'run') {
        if (!onPkgRun) {
          appendLine('err', '[pkg] Universal runner bridge is unavailable.');
          return;
        }
        appendLine('ok', `[pkg] Launching universal instance "${matched.name}" in sandbox runner...`);
        onPkgRun(matched.id);
        return;
      }

      if (sub === 'config') {
        const key = parts[3];
        const value = parts.slice(4).join(' ');
        if (!key) {
          appendLine('err', '[pkg] Usage: pkg config <slug|id> <KEY> <VALUE>');
          return;
        }
        if (!onPkgConfig) {
          appendLine('err', '[pkg] Package config bridge is unavailable.');
          return;
        }
        try {
          const msg = await onPkgConfig(matched.id, key, value);
          appendLine('ok', `[pkg] ${msg}`);
        } catch (err) {
          appendLine('err', `[pkg] Config update failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      if (sub === 'export') {
        if (!onPkgExport) {
          appendLine('err', '[pkg] Export bridge is unavailable.');
          return;
        }
        try {
          const msg = await onPkgExport(matched.id);
          appendLine('ok', `[pkg] ${msg}`);
        } catch (err) {
          appendLine('err', `[pkg] Export failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      if (sub === 'remove' || sub === 'rm' || sub === 'uninstall') {
        if (!onPkgRemove) {
          appendLine('err', '[pkg] Uninstall bridge is unavailable.');
          return;
        }
        try {
          const msg = await onPkgRemove(matched.id);
          appendLine('ok', `[pkg] ${msg}`);
        } catch (err) {
          appendLine('err', `[pkg] Uninstall failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        return;
      }

      appendLine('err', `[pkg] Unknown subcommand "${sub}". Try: pkg list | info | inspect | run | config | export | remove`);
      return;
    }
    if (lower.startsWith('seq2seq ') || lower === 'zenith' || lower.startsWith('zenith ')) {
      const payloadText = lower.startsWith('seq2seq ')
        ? raw.slice(8).trim()
        : raw.slice(6).trim();
      const encoded = encodeReversedSeq2SeqVector(payloadText || 'ABC');
      const result = await zenithEngineRef.current.runSilent(payloadText || undefined, 'xjterm');
      const bc = openZenithBroadcastChannel();
      bc.postResult(result);
      bc.close();
      appendLine(
        'ok',
        `[zenith] Reversed LSTM Seq2Seq encoded (${encoded.reversedTokens.length} token(s)) -> broadcast on BroadcastChannel("zenith").`
      );
      appendLine(
        'out',
        `  reversed: [${encoded.reversedTokens.slice(0, 12).join(' ')}] | vector[0..5]: [${result.vectorPreview.join(', ')}]`
      );
      appendLine(
        'out',
        `  drift: ${result.drift >= 0 ? '+' : ''}${result.drift} rad | cosSim: ${result.cosineSimilarity} | beamCoherence: ${encoded.beamScoreEstimate} | digest: ${result.digestHex}`
      );
      return;
    }
    if (lower === 'gh auth login' || lower === 'gh login') {
      await handleStartGhCliLogin();
      return;
    }
    if (lower === 'gh auth status') {
      if (ghUser) {
        appendLine(
          'ok',
          `github.com — ✓ Logged in as @${ghUser.login} (${ghRepos.length} repo(s) loaded${ghClientId ? ` · Client ID: ${ghClientId}` : ''})`
        );
      } else {
        appendLine(
          'out',
          `github.com — Not logged in. Run "gh auth login" to sign in via one-time device code${ghClientId ? ` (Client ID: ${ghClientId})` : ''}.`
        );
      }
      return;
    }
    if (lower === 'gh auth logout') {
      await handleDisconnectGitHub();
      return;
    }
    if (lower === 'gh repo list') {
      if (!ghUser) {
        appendLine('err', 'Not logged into GitHub. Run "gh auth login" first.');
        return;
      }
      if (ghRepos.length === 0) {
        appendLine('out', 'No repositories returned for this session yet.');
      } else {
        ghRepos.slice(0, 20).forEach((r) =>
          appendLine('out', `  ${r.full_name}  [${r.private ? 'private' : 'public'}]  (${r.default_branch})`)
        );
      }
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
            <div className="flex flex-wrap items-center gap-2">
              {ghServerTokenConfigured && (
                <button
                  type="button"
                  disabled={isConnectingServerToken}
                  onClick={() => void handleConnectServerToken()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{isConnectingServerToken ? 'Connecting...' : 'Use Server Token'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={isStartingDeviceLogin}
                onClick={() => void handleStartGhCliLogin()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-900 rounded-md hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Terminal className="w-3.5 h-3.5 text-emerald-700" />
                <span className="font-mono">{isStartingDeviceLogin ? 'Starting...' : 'gh auth login'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleConnectGitHub()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
              >
                <Github className="w-3.5 h-3.5" />
                <span>Connect GitHub</span>
              </button>
            </div>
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

      {pendingDeviceAuth && !ghUser && (
        <div className="bg-slate-950 text-slate-100 border border-slate-800 rounded-md px-4 py-4 text-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-mono font-semibold text-emerald-400">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>gh auth login — Waiting for GitHub Device Verification</span>
            </div>
            <button
              type="button"
              onClick={() => {
                stopOAuthPolling();
                setPendingDeviceAuth(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-300 hover:text-white border border-slate-700 bg-slate-900 rounded-md cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-md px-4 py-3">
            <div>
              <div className="text-[11px] text-slate-400 uppercase tracking-wider">
                One-Time Device Code
              </div>
              <div className="mt-1 font-mono text-xl font-semibold tracking-[0.18em] text-white select-all">
                {pendingDeviceAuth.userCode}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyDeviceCode(pendingDeviceAuth.userCode)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-md cursor-pointer"
              >
                {copiedDeviceCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
              <a
                href={pendingDeviceAuth.verificationUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open github.com/login/device</span>
              </a>
            </div>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Copy the code above, open <span className="font-mono text-slate-200">{pendingDeviceAuth.verificationUri}</span>, and authorize. No callback URL is needed — Nexus Studio automatically assigns your GitHub session and loads your repositories as soon as you approve.
          </p>
        </div>
      )}

      {pendingAuth && !ghUser && (
        <div className="bg-slate-50 border border-slate-300 rounded-md px-4 py-3.5 text-xs text-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
              <span>Waiting for GitHub Authorization</span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={pendingAuth.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open GitHub Authorization</span>
              </a>
              <button
                type="button"
                onClick={() => {
                  stopOAuthPolling();
                  setPendingAuth(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 bg-white rounded-md cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
          <p className="text-slate-600 leading-relaxed">
            Click <span className="font-medium text-slate-900">Open GitHub Authorization</span> to approve in a new browser tab. Once GitHub redirects back, this workspace connects automatically without needing a popup bridge.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 border-t border-slate-200 font-mono text-[11px] text-slate-600">
            <div>
              <span className="text-slate-400">Active Client ID ({pendingAuth.isGitHubApp ? 'GitHub App' : 'OAuth App'}): </span>
              <span className="text-slate-900 break-all">{pendingAuth.clientId}</span>
            </div>
            <div>
              <span className="text-slate-400">Callback URL: </span>
              <span className="text-slate-900 break-all">{pendingAuth.redirectUri}</span>
            </div>
          </div>
        </div>
      )}

      {!ghConfigured && !ghServerTokenConfigured && !ghUser && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-md px-4 py-3 text-xs text-amber-950 leading-relaxed">
          <span className="font-semibold">GitHub Setup: </span>
          To publish repositories directly, register callback URL{' '}
          <span className="font-mono break-all">
            {ghCallbackUrl || `${window.location.origin}/auth/github/callback`}
          </span>{' '}
          on your GitHub App / OAuth App and add <span className="font-mono">GITHUB_CLIENT_ID</span> and{' '}
          <span className="font-mono">GITHUB_CLIENT_SECRET</span> (or a personal access token as{' '}
          <span className="font-mono">GITHUB_TOKEN</span>) in Settings → Secrets. You can still synthesize projects and export ZIP bundles or save to Google Drive immediately.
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
