import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Hash,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Play,
  Plus,
  Radio,
  Save,
  Send,
  Shield,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react';
import { getFirebaseIdToken } from '../utils/googleAuth';
import { executePythonCell } from '../utils/pyodideKernel';
import {
  buildTailscaleCompanionRelayKitZip,
  getCanonicalAppUrl,
  triggerBlobDownload,
} from '../utils/appPackager';

type EnclaveSubTab = 'terminal' | 'webrtc' | 'irc' | 'gateway';
type RuntimeProfile = 'crostini' | 'jetson' | 'colab';

interface MountedEnclaveFile {
  name: string;
  content: string;
  driveFileId?: string;
  updatedAt: string;
}

interface TerminalLine {
  id: string;
  kind: 'cmd' | 'out' | 'err' | 'sys';
  text: string;
}

interface DnsRule {
  id: string;
  pattern: string;
  action: 'allow' | 'block';
  note?: string;
}

interface DohResult {
  domain: string;
  verdict: 'allowed' | 'blocked';
  reason: string;
  statusCode?: number;
  answers?: Array<{ name: string; type: number; data: string; ttl?: number }>;
  privateIpDetected?: boolean;
}

interface IrcMessage {
  id: string;
  channel: string;
  from: string;
  text: string;
  at: string;
  system?: boolean;
}

interface CloudEnclaveGatewayViewProps {
  operatorName: string;
  incomingFile: { name: string; content: string; driveFileId?: string } | null;
  onConsumeIncomingFile: () => void;
  onRequestDriveSave: (filename: string, content: string) => void;
}

const DEFAULT_SCRIPT = `# Nexus Cloud Enclave — Drive-Backed Python Probe
import math, json

profile = nexus_context.get("profile", "colab")
files = nexus_context.get("mounted_files", [])
print(f"[Enclave Runtime] Active Profile: {profile}")
print(f"[Enclave VFS] Mounted Drive Files: {len(files)}")
for f in files:
    print(f"  - /drive/{f}")

harmonics = [round(math.sin(i * math.pi / 4), 4) for i in range(8)]
print("Harmonic check:", json.dumps(harmonics))
`;

const PROFILE_META: Record<
  RuntimeProfile,
  { label: string; uname: string; promptHost: string; desc: string }
> = {
  crostini: {
    label: 'Crostini Linux (WASM)',
    uname: 'Linux nexus-crostini 6.6.32-wasm #1 SMP PREEMPT x86_64 GNU/Linux',
    promptHost: 'operator@crostini',
    desc: 'ChromeOS-style sandboxed Linux shell + Pyodide CPython WASM runtime.',
  },
  jetson: {
    label: 'Jetson Orin Edge Profile',
    uname: 'Linux nexus-jetson-orin 5.15.136-tegra-sandbox #1 SMP aarch64 GNU/Linux',
    promptHost: 'jetson@orin-edge',
    desc: 'Edge robotics & sensor telemetry profile with virtual POSIX FS.',
  },
  colab: {
    label: 'Colab Python 3.12',
    uname: 'Linux nexus-colab-wasm 6.1.85-pyodide #1 SMP wasm32 Python/3.12',
    promptHost: 'colab@drive-enclave',
    desc: 'Notebook-grade Python 3.12 runtime backed directly by mounted Drive files.',
  },
};

export const CloudEnclaveGatewayView: React.FC<CloudEnclaveGatewayViewProps> = ({
  operatorName,
  incomingFile,
  onConsumeIncomingFile,
  onRequestDriveSave,
}) => {
  const [subTab, setSubTab] = useState<EnclaveSubTab>('terminal');
  const [profile, setProfile] = useState<RuntimeProfile>('crostini');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Virtual POSIX Filesystem mounted from Google Drive
  const [vfsFiles, setVfsFiles] = useState<MountedEnclaveFile[]>([
    {
      name: 'enclave_probe.py',
      content: DEFAULT_SCRIPT,
      updatedAt: new Date().toISOString(),
    },
  ]);
  const [activeFileName, setActiveFileName] = useState<string>('enclave_probe.py');
  const [cmdInput, setCmdInput] = useState('');
  const [pyStatus, setPyStatus] = useState<string>('Idle (Pyodide WASM ready on demand)');
  const [runningCmd, setRunningCmd] = useState(false);
  const [execCounter, setExecCounter] = useState(1);
  const [termLines, setTermLines] = useState<TerminalLine[]>([
    {
      id: 'boot-1',
      kind: 'sys',
      text: 'Nexus Sandboxed Cloud Enclave initialized. Type `help`, `ls`, `python enclave_probe.py`, or `doh dns.google`.',
    },
  ]);

  // Real Gateway WebSocket (/ws/gateway) shared for WebRTC Signaling, IRC Channels, and Telemetry
  const wsRef = useRef<WebSocket | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsSelfId, setWsSelfId] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<{
    connectedPeers: number;
    activeRtcRooms: number;
    activeIrcChannels: number;
    timestamp?: string;
  }>({ connectedPeers: 0, activeRtcRooms: 0, activeIrcChannels: 0 });

  // WebRTC STUN/TURN Remote Desktop & VoIP
  const [rtcRoom, setRtcRoom] = useState('nexus-remote-1');
  const [rtcJoined, setRtcJoined] = useState(false);
  const [rtcPeers, setRtcPeers] = useState<Array<{ id: string; nick: string }>>([]);
  const [stunUrl, setStunUrl] = useState('stun:stun.l.google.com:19302');
  const [turnUrl, setTurnUrl] = useState('');
  const [turnUser, setTurnUser] = useState('');
  const [turnPass, setTurnPass] = useState('');
  const [screenSharing, setScreenSharing] = useState(false);
  const [voipActive, setVoipActive] = useState(false);
  const [rtcState, setRtcState] = useState<string>('idle');
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);

  // IRC Channels
  const [ircChannel, setIrcChannel] = useState('#nexus-ops');
  const [ircJoinedChannels, setIrcJoinedChannels] = useState<string[]>([
    '#nexus-ops',
    '#enclave-dev',
    '#geo-home',
  ]);
  const [ircMessages, setIrcMessages] = useState<IrcMessage[]>([]);
  const [ircInput, setIrcInput] = useState('');

  // DoH DNS Filter & Policy Rules
  const [dnsRules, setDnsRules] = useState<DnsRule[]>([]);
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleAction, setNewRuleAction] = useState<'allow' | 'block'>('block');
  const [dohDomain, setDohDomain] = useState('googleapis.com');
  const [dohResult, setDohResult] = useState<DohResult | null>(null);
  const [dohBusy, setDohBusy] = useState(false);
  const [downloadingRelay, setDownloadingRelay] = useState(false);

  const appendTerm = useCallback((kind: TerminalLine['kind'], text: string) => {
    setTermLines((prev) => [
      ...prev.slice(-160),
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, text },
    ]);
  }, []);

  // Consume files handed off from Google Workspace or Owlfiles Explorer
  useEffect(() => {
    if (!incomingFile) return;
    setVfsFiles((prev) => {
      const filtered = prev.filter((f) => f.name !== incomingFile.name);
      return [
        {
          name: incomingFile.name,
          content: incomingFile.content,
          driveFileId: incomingFile.driveFileId,
          updatedAt: new Date().toISOString(),
        },
        ...filtered,
      ];
    });
    setActiveFileName(incomingFile.name);
    setSubTab('terminal');
    appendTerm('sys', `Mounted /drive/${incomingFile.name} (${incomingFile.content.length} chars) into enclave VFS.`);
    onConsumeIncomingFile();
  }, [incomingFile, onConsumeIncomingFile, appendTerm]);

  const activeFile = vfsFiles.find((f) => f.name === activeFileName) || vfsFiles[0] || null;

  const authedFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const idToken = await getFirebaseIdToken();
    const headers = new Headers(init.headers);
    if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const res = await fetch(url, { ...init, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const loadDnsRules = useCallback(async () => {
    const idToken = await getFirebaseIdToken();
    if (!idToken) return;
    try {
      const res = (await authedFetch('/api/gateway/rules')) as { rules?: DnsRule[] };
      setDnsRules(res.rules ?? []);
    } catch {
      // Wait until authenticated
    }
  }, [authedFetch]);

  useEffect(() => {
    void loadDnsRules();
  }, [loadDnsRules]);

  const createPeerConnection = useCallback(
    (remotePeerId: string) => {
      if (pcRef.current) {
        pcRef.current.close();
      }
      const iceServers: RTCIceServer[] = [{ urls: stunUrl.trim() || 'stun:stun.l.google.com:19302' }];
      if (turnUrl.trim()) {
        iceServers.push({
          urls: turnUrl.trim(),
          ...(turnUser.trim() ? { username: turnUser.trim() } : {}),
          ...(turnPass.trim() ? { credential: turnPass.trim() } : {}),
        });
      }

      const pc = new RTCPeerConnection({ iceServers });
      pc.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'rtc:ice',
              targetId: remotePeerId,
              candidate: ev.candidate,
            })
          );
        }
      };
      pc.onconnectionstatechange = () => {
        setRtcState(pc.connectionState);
      };
      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
        }
      };

      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pcRef.current = pc;
      return pc;
    },
    [stunUrl, turnPass, turnUrl, turnUser]
  );

  // Connect live /ws/gateway WebSocket
  const connectGatewaySocket = useCallback(async () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    setError(null);
    const idToken = await getFirebaseIdToken();
    if (!idToken) {
      setError('Sign in with Google first to connect to the authenticated WebSocket Gateway.');
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const nick = encodeURIComponent(operatorName || 'operator');
    const url = `${proto}//${window.location.host}/ws/gateway?token=${encodeURIComponent(idToken)}&nick=${nick}`;

    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsConnected(true);
      ws.send(JSON.stringify({ type: 'irc:join', channel: ircChannel }));
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data as string) as Record<string, unknown>;
        const t = String(msg.type || '');

        if (t === 'gateway:welcome') {
          setWsSelfId(String(msg.peerId || ''));
        } else if (t === 'gateway:telemetry') {
          setTelemetry({
            connectedPeers: Number(msg.connectedPeers || 0),
            activeRtcRooms: Number(msg.activeRtcRooms || 0),
            activeIrcChannels: Number(msg.activeIrcChannels || 0),
            timestamp: String(msg.timestamp || ''),
          });
        } else if (t === 'irc:msg') {
          setIrcMessages((prev) => [
            ...prev.slice(-140),
            {
              id: `${Date.now()}-${Math.random()}`,
              channel: String(msg.channel || '#nexus-ops'),
              from: String(msg.from || 'peer'),
              text: String(msg.text || ''),
              at: String(msg.at || new Date().toISOString()),
            },
          ]);
        } else if (t === 'irc:presence') {
          setIrcMessages((prev) => [
            ...prev.slice(-140),
            {
              id: `${Date.now()}-${Math.random()}`,
              channel: String(msg.channel || '#nexus-ops'),
              from: 'system',
              text: `${msg.nick} ${msg.action} ${msg.channel} (${msg.count} online)`,
              at: new Date().toISOString(),
              system: true,
            },
          ]);
        } else if (t === 'rtc:peers') {
          setRtcPeers((msg.peers as Array<{ id: string; nick: string }>) ?? []);
        } else if (t === 'rtc:peer-joined') {
          setRtcPeers((prev) => [
            ...prev.filter((p) => p.id !== String(msg.peerId)),
            { id: String(msg.peerId), nick: String(msg.nick || 'Peer') },
          ]);
        } else if (t === 'rtc:peer-left') {
          setRtcPeers((prev) => prev.filter((p) => p.id !== String(msg.peerId)));
        } else if (t === 'rtc:offer' && msg.sdp && msg.fromId) {
          const pc = createPeerConnection(String(msg.fromId));
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'rtc:answer',
              targetId: String(msg.fromId),
              sdp: answer,
            })
          );
          setRtcState('connected (answering)');
        } else if (t === 'rtc:answer' && msg.sdp && pcRef.current) {
          await pcRef.current.setRemoteDescription(
            new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit)
          );
        } else if (t === 'rtc:ice' && msg.candidate && pcRef.current) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      setRtcJoined(false);
    };
  }, [createPeerConnection, ircChannel, operatorName]);

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      pcRef.current?.close();
      localStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  // Run sandboxed virtual POSIX command or Pyodide Python
  const runTerminalCommand = async (raw: string) => {
    const line = raw.trim();
    if (!line) return;
    setCmdInput('');
    appendTerm('cmd', `${PROFILE_META[profile].promptHost}:/drive$ ${line}`);

    const [cmd, ...args] = line.split(/\s+/);
    const argStr = args.join(' ');

    if (cmd === 'help') {
      appendTerm(
        'out',
        [
          'Available Enclave Commands (100% Sandboxed Browser/WASM Runtime):',
          '  ls                      List Drive-mounted files in /drive',
          '  cat <filename>          Print file contents',
          '  python <filename>       Execute Python file in Pyodide CPython 3.12 WASM',
          '  touch <filename>        Create an empty script/file in /drive',
          '  rm <filename>           Remove file from enclave memory',
          '  uname [-a]              Show active Crostini / Jetson / Colab profile kernel',
          '  doh <domain>            Check domain against live Google DoH DNS filter',
          '  clear                   Clear terminal history',
        ].join('\n')
      );
      return;
    }

    if (cmd === 'clear') {
      setTermLines([]);
      return;
    }

    if (cmd === 'pwd') {
      appendTerm('out', '/drive');
      return;
    }

    if (cmd === 'uname') {
      appendTerm('out', PROFILE_META[profile].uname);
      return;
    }

    if (cmd === 'ls') {
      appendTerm(
        'out',
        vfsFiles.map((f) => `${f.name.padEnd(28)} ${String(f.content.length).padStart(7)} bytes`).join('\n') ||
          '(empty)'
      );
      return;
    }

    if (cmd === 'cat') {
      const found = vfsFiles.find((f) => f.name === argStr);
      if (!found) {
        appendTerm('err', `cat: ${argStr}: No such file in /drive`);
      } else {
        appendTerm('out', found.content);
      }
      return;
    }

    if (cmd === 'touch') {
      if (!argStr) {
        appendTerm('err', 'Usage: touch <filename>');
        return;
      }
      if (!vfsFiles.some((f) => f.name === argStr)) {
        setVfsFiles((prev) => [
          { name: argStr, content: '', updatedAt: new Date().toISOString() },
          ...prev,
        ]);
      }
      setActiveFileName(argStr);
      appendTerm('out', `Created /drive/${argStr}`);
      return;
    }

    if (cmd === 'rm') {
      setVfsFiles((prev) => prev.filter((f) => f.name !== argStr));
      appendTerm('out', `Removed /drive/${argStr} from enclave VFS.`);
      return;
    }

    if (cmd === 'doh') {
      if (!argStr) {
        appendTerm('err', 'Usage: doh <domain>');
        return;
      }
      try {
        const res = (await authedFetch('/api/gateway/doh-check', {
          method: 'POST',
          body: JSON.stringify({ domain: argStr }),
        })) as DohResult;
        appendTerm(
          res.verdict === 'allowed' ? 'out' : 'err',
          `[DoH ${res.verdict.toUpperCase()}] ${res.domain} — ${res.reason} ${
            res.answers?.length ? `(${res.answers.map((a) => a.data).join(', ')})` : ''
          }`
        );
      } catch (err) {
        appendTerm('err', err instanceof Error ? err.message : 'DoH check failed.');
      }
      return;
    }

    if (cmd === 'python' || cmd === 'python3') {
      const targetName = argStr || activeFile?.name || '';
      const target = vfsFiles.find((f) => f.name === targetName);
      if (!target) {
        appendTerm('err', `python: can't open file '/drive/${targetName}': No such file`);
        return;
      }
      setRunningCmd(true);
      try {
        const res = await executePythonCell(
          target.content,
          execCounter,
          {
            profile,
            mounted_files: vfsFiles.map((f) => f.name),
            active_file: target.name,
          },
          (st) => setPyStatus(st)
        );
        setExecCounter((c) => c + 1);
        for (const out of res.outputs) {
          if (out.output_type === 'stream' && out.text) {
            appendTerm(out.name === 'stderr' ? 'err' : 'out', out.text.join(''));
          } else if (out.output_type === 'execute_result' && out.data?.['text/plain']) {
            appendTerm('out', out.data['text/plain'].join(''));
          } else if (out.output_type === 'error') {
            appendTerm('err', `${out.ename}: ${out.evalue}`);
          }
        }
        if (res.outputs.length === 0) {
          appendTerm('sys', '(Script completed with no stdout)');
        }
      } catch (err) {
        appendTerm('err', err instanceof Error ? err.message : 'Pyodide execution failed.');
      } finally {
        setRunningCmd(false);
      }
      return;
    }

    appendTerm('err', `enclave-sh: ${cmd}: command not found. Type 'help' for supported commands.`);
  };

  // WebRTC Controls
  const handleJoinRtcRoom = async () => {
    if (!wsConnected) {
      await connectGatewaySocket();
    }
    setTimeout(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'rtc:join', room: rtcRoom.trim() || 'nexus-remote-1' }));
        setRtcJoined(true);
        setNotice(`Joined WebRTC room "${rtcRoom.trim()}".`);
      }
    }, 250);
  };

  const handleToggleScreenShare = async () => {
    if (screenSharing) {
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      if (localVideoRef.current) localVideoRef.current.srcObject = null;
      setScreenSharing(false);
      setVoipActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      setScreenSharing(true);
      stream.getVideoTracks()[0].onended = () => setScreenSharing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Screen share permission declined.');
    }
  };

  const handleToggleVoip = async () => {
    if (voipActive) {
      localStreamRef.current?.getAudioTracks().forEach((t) => t.stop());
      setVoipActive(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      localStreamRef.current = stream;
      setVoipActive(true);
      setNotice('Microphone active for P2P VoIP audio over WebRTC.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone permission declined.');
    }
  };

  const handleCallPeer = async (peerId: string) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    const pc = createPeerConnection(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsRef.current.send(
      JSON.stringify({
        type: 'rtc:offer',
        targetId: peerId,
        sdp: offer,
      })
    );
    setRtcState('calling peer...');
  };

  // IRC Controls
  const handleJoinIrcChannel = (ch: string) => {
    const clean = ch.startsWith('#') ? ch : `#${ch}`;
    setIrcChannel(clean);
    if (!ircJoinedChannels.includes(clean)) {
      setIrcJoinedChannels((prev) => [...prev, clean]);
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'irc:join', channel: clean }));
    }
  };

  const handleSendIrcMessage = () => {
    const text = ircInput.trim();
    if (!text) return;
    setIrcInput('');
    if (text.startsWith('/join ')) {
      handleJoinIrcChannel(text.slice(6).trim());
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setError('Connect the WebSocket Gateway first to send IRC messages.');
      return;
    }
    wsRef.current.send(JSON.stringify({ type: 'irc:msg', channel: ircChannel, text }));
  };

  // DoH DNS Filter & Tailscale Kit Controls
  const handleRunDohCheck = async () => {
    if (!dohDomain.trim()) return;
    setDohBusy(true);
    setError(null);
    try {
      const res = (await authedFetch('/api/gateway/doh-check', {
        method: 'POST',
        body: JSON.stringify({ domain: dohDomain.trim() }),
      })) as DohResult;
      setDohResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'DoH check failed.');
    } finally {
      setDohBusy(false);
    }
  };

  const handleAddDnsRule = async () => {
    if (!newRulePattern.trim()) return;
    setError(null);
    try {
      const res = (await authedFetch('/api/gateway/rules', {
        method: 'POST',
        body: JSON.stringify({ pattern: newRulePattern.trim(), action: newRuleAction }),
      })) as { rule: DnsRule };
      setDnsRules((prev) => [res.rule, ...prev]);
      setNewRulePattern('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save DNS rule.');
    }
  };

  const handleDeleteDnsRule = async (id: string) => {
    try {
      await authedFetch(`/api/gateway/rules/${id}`, { method: 'DELETE' });
      setDnsRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove rule.');
    }
  };

  const handleDownloadTailscaleKit = async () => {
    setDownloadingRelay(true);
    try {
      const blob = await buildTailscaleCompanionRelayKitZip(getCanonicalAppUrl());
      triggerBlobDownload(blob, 'NexusStudio-Tailscale-Relay-Kit.zip');
      setNotice('Downloaded Tailscale + Local LAN Companion Relay Kit (.zip).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to build Tailscale kit.');
    } finally {
      setDownloadingRelay(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Drive-Backed Cloud Enclave, WebRTC P2P & DNS Gateway
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Run Drive-mounted scripts inside a sandboxed Crostini/Jetson/Colab terminal, stream remote desktops & VoIP over WebRTC STUN/TURN, coordinate via IRC rooms, and inspect outbound routes with real Google DoH filtering.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void connectGatewaySocket()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
              wsConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            {wsConnected ? `Gateway Online (${telemetry.connectedPeers})` : 'Connect Gateway'}
          </button>
        </div>
      </div>

      {/* Sub-Navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap gap-1">
        {(
          [
            ['terminal', 'Cloud Enclave Terminal', Terminal],
            ['webrtc', 'WebRTC Remote & VoIP', Monitor],
            ['irc', 'IRC Channels', Hash],
            ['gateway', 'DoH Filter & Tailscale Kit', Shield],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              subTab === id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {/* TAB 1: SANDBOXED CLOUD ENCLAVE TERMINAL + DRIVE VFS */}
      {subTab === 'terminal' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Cpu className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-semibold text-slate-700">Runtime Profile:</span>
              {(Object.keys(PROFILE_META) as RuntimeProfile[]).map((p) => (
                <button
                  key={p}
                  onClick={() => {
                    setProfile(p);
                    appendTerm('sys', `Switched enclave runtime profile -> ${PROFILE_META[p].label}`);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border ${
                    profile === p
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-800 font-semibold'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {PROFILE_META[p].label}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-slate-500">{pyStatus}</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Mounted /drive Files + Editor */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 text-indigo-600" />
                  /drive VFS ({vfsFiles.length})
                </span>
                {activeFile && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => void runTerminalCommand(`python ${activeFile.name}`)}
                      disabled={runningCmd}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-md disabled:opacity-50"
                    >
                      <Play className="w-3 h-3" />
                      Run Python
                    </button>
                    <button
                      onClick={() => onRequestDriveSave(activeFile.name, activeFile.content)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-md"
                    >
                      <Save className="w-3 h-3" />
                      Save to Drive
                    </button>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1 p-2 border-b border-slate-100 bg-slate-50/40">
                {vfsFiles.map((f) => (
                  <button
                    key={f.name}
                    onClick={() => setActiveFileName(f.name)}
                    className={`px-2 py-1 text-[11px] font-mono rounded ${
                      activeFile?.name === f.name
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
              {activeFile && (
                <textarea
                  value={activeFile.content}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setVfsFiles((prev) =>
                      prev.map((f) =>
                        f.name === activeFile.name
                          ? { ...f, content: nextVal, updatedAt: new Date().toISOString() }
                          : f
                      )
                    );
                  }}
                  rows={16}
                  spellCheck={false}
                  className="flex-1 p-3 text-xs font-mono text-slate-800 bg-white focus:outline-none resize-none"
                />
              )}
            </div>

            {/* Interactive Sandboxed Terminal */}
            <div className="lg:col-span-7 bg-slate-950 border border-slate-800 rounded-xl overflow-hidden flex flex-col min-h-[420px]">
              <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>{PROFILE_META[profile].promptHost}:/drive — Browser WASM Enclave</span>
                <span>Zero Server Shell Execution</span>
              </div>
              <div className="flex-1 p-4 font-mono text-xs space-y-1.5 overflow-y-auto max-h-[380px]">
                {termLines.map((l) => (
                  <pre
                    key={l.id}
                    className={`whitespace-pre-wrap break-words ${
                      l.kind === 'cmd'
                        ? 'text-sky-300 font-semibold'
                        : l.kind === 'err'
                          ? 'text-rose-400'
                          : l.kind === 'sys'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                    }`}
                  >
                    {l.text}
                  </pre>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runTerminalCommand(cmdInput);
                }}
                className="p-2.5 bg-slate-900 border-t border-slate-800 flex items-center gap-2"
              >
                <span className="font-mono text-xs text-indigo-400 pl-1">$</span>
                <input
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  disabled={runningCmd}
                  placeholder="Enter command (help, ls, python enclave_probe.py, doh googleapis.com)..."
                  className="flex-1 bg-transparent text-xs font-mono text-slate-100 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={runningCmd || !cmdInput.trim()}
                  className="px-3 py-1 text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white rounded disabled:opacity-50"
                >
                  {runningCmd ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Run'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WEBRTC STUN/TURN P2P REMOTE DESKTOP & VOIP */}
      {subTab === 'webrtc' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                WebRTC Room ID
              </label>
              <input
                value={rtcRoom}
                onChange={(e) => setRtcRoom(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                STUN Server
              </label>
              <input
                value={stunUrl}
                onChange={(e) => setStunUrl(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Optional TURN URL
              </label>
              <input
                value={turnUrl}
                onChange={(e) => setTurnUrl(e.target.value)}
                placeholder="turn:relay.example.com:3478"
                className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
            </div>
            <div className="md:col-span-3 flex gap-2">
              <button
                onClick={() => void handleJoinRtcRoom()}
                className="flex-1 px-3 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
              >
                {rtcJoined ? 'Rejoin Room' : 'Join P2P Room'}
              </button>
            </div>
            {turnUrl.trim() && (
              <>
                <div className="md:col-span-3">
                  <input
                    value={turnUser}
                    onChange={(e) => setTurnUser(e.target.value)}
                    placeholder="TURN username"
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
                  />
                </div>
                <div className="md:col-span-3">
                  <input
                    type="password"
                    value={turnPass}
                    onChange={(e) => setTurnPass(e.target.value)}
                    placeholder="TURN credential"
                    className="w-full px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
                  />
                </div>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                  <span>Local Desktop / Media Preview</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => void handleToggleScreenShare()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white"
                    >
                      {screenSharing ? (
                        <MonitorOff className="w-3 h-3 text-rose-400" />
                      ) : (
                        <Monitor className="w-3 h-3 text-emerald-400" />
                      )}
                      {screenSharing ? 'Stop' : 'Share Screen'}
                    </button>
                    <button
                      onClick={() => void handleToggleVoip()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white"
                    >
                      {voipActive ? (
                        <MicOff className="w-3 h-3 text-rose-400" />
                      ) : (
                        <Mic className="w-3 h-3 text-sky-400" />
                      )}
                      VoIP
                    </button>
                  </div>
                </div>
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-full h-56 bg-slate-900 rounded-lg object-contain"
                />
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                  <span>Remote Peer Stream</span>
                  <span className="text-indigo-400">ICE: {rtcState}</span>
                </div>
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  className="w-full h-56 bg-slate-900 rounded-lg object-contain"
                />
              </div>
            </div>

            <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Peers in {rtcRoom} ({rtcPeers.length})
                </h3>
                {wsSelfId && (
                  <span className="text-[10px] font-mono text-slate-400">You: {wsSelfId}</span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Open Nexus Studio on a second device signed into Google, join the same room ID, and click Stream to Peer to start a direct encrypted WebRTC link.
              </p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {rtcPeers.length === 0 ? (
                  <div className="p-5 text-center text-xs text-slate-500">
                    Waiting for another peer to join room <span className="font-mono">{rtcRoom}</span>.
                  </div>
                ) : (
                  rtcPeers.map((peer) => (
                    <div key={peer.id} className="p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-semibold text-slate-900">{peer.nick}</div>
                        <div className="font-mono text-[10px] text-slate-400">{peer.id}</div>
                      </div>
                      <button
                        onClick={() => void handleCallPeer(peer.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-indigo-600 text-white rounded hover:bg-indigo-700"
                      >
                        <Radio className="w-3 h-3" />
                        Stream
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: IRC-STYLE MULTI-ROOM CHANNELS */}
      {subTab === 'irc' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-xl p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              IRC Rooms
            </h3>
            {ircJoinedChannels.map((ch) => (
              <button
                key={ch}
                onClick={() => handleJoinIrcChannel(ch)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono ${
                  ircChannel === ch
                    ? 'bg-slate-900 text-white font-semibold'
                    : 'hover:bg-slate-100 text-slate-700'
                }`}
              >
                {ch}
              </button>
            ))}
            <p className="text-[11px] text-slate-500 pt-2">
              Tip: Type <code className="font-mono">/join #custom-room</code> in chat to create or join any live room.
            </p>
          </div>

          <div className="lg:col-span-9 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col min-h-[380px]">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-mono font-bold text-slate-900">{ircChannel}</span>
              <span className="font-mono text-[11px] text-slate-500">
                {wsConnected ? 'Authenticated /ws/gateway' : 'Click Connect Gateway above'}
              </span>
            </div>
            <div className="flex-1 p-4 space-y-2 overflow-y-auto max-h-[340px] font-mono text-xs">
              {ircMessages.filter((m) => m.channel === ircChannel).length === 0 ? (
                <div className="text-slate-400 text-center py-12">
                  No messages in {ircChannel} yet. Connect Gateway and send a message below.
                </div>
              ) : (
                ircMessages
                  .filter((m) => m.channel === ircChannel)
                  .map((m) => (
                    <div key={m.id} className={m.system ? 'text-slate-400 italic' : 'text-slate-800'}>
                      <span className="text-slate-400 mr-2">[{m.at.slice(11, 19)}]</span>
                      {!m.system && (
                        <span className="font-bold text-indigo-700 mr-2">&lt;{m.from}&gt;</span>
                      )}
                      <span>{m.text}</span>
                    </div>
                  ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendIrcMessage();
              }}
              className="p-3 border-t border-slate-200 flex gap-2"
            >
              <input
                value={ircInput}
                onChange={(e) => setIrcInput(e.target.value)}
                placeholder={`Message ${ircChannel} or /join #room...`}
                className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4: MONITORED GATEWAY TELEMETRY, GOOGLE DOH DNS FILTER & TAILSCALE KIT */}
      {subTab === 'gateway' && (
        <div className="space-y-5">
          {/* Telemetry Summary Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-indigo-600" />
                Active Gateway Peers
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {telemetry.connectedPeers}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Active WebRTC Rooms
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {telemetry.activeRtcRooms}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-[11px] font-semibold uppercase text-slate-500">
                Custom DNS Rules
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {dnsRules.length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Real Google DoH Domain Check + Allow/Block Policy */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  DNS-over-HTTPS (DoH) Outbound Filter & Private-IP Guard
                </h3>
              </div>
              <div className="flex gap-2">
                <input
                  value={dohDomain}
                  onChange={(e) => setDohDomain(e.target.value)}
                  placeholder="Enter domain to test (e.g. googleapis.com)"
                  className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
                />
                <button
                  onClick={() => void handleRunDohCheck()}
                  disabled={dohBusy}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg disabled:opacity-50"
                >
                  {dohBusy ? 'Resolving...' : 'Check DoH'}
                </button>
              </div>

              {dohResult && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1 ${
                    dohResult.verdict === 'allowed'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="font-mono font-bold uppercase">
                    {dohResult.verdict} · {dohResult.domain}
                  </div>
                  <div>{dohResult.reason}</div>
                  {dohResult.answers && dohResult.answers.length > 0 && (
                    <div className="font-mono text-[11px] pt-1">
                      Records: {dohResult.answers.map((a) => `${a.data} (TTL ${a.ttl ?? 0}s)`).join(' · ')}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">Allow / Block Domain Rules</div>
                <div className="flex gap-2">
                  <input
                    value={newRulePattern}
                    onChange={(e) => setNewRulePattern(e.target.value)}
                    placeholder="tracker.example.com"
                    className="flex-1 px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-slate-50"
                  />
                  <select
                    value={newRuleAction}
                    onChange={(e) => setNewRuleAction(e.target.value as 'allow' | 'block')}
                    className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50"
                  >
                    <option value="block">Block</option>
                    <option value="allow">Allow</option>
                  </select>
                  <button
                    onClick={() => void handleAddDnsRule()}
                    disabled={!newRulePattern.trim()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-[190px] overflow-y-auto">
                  {dnsRules.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500">
                      No custom domain rules yet. Private/loopback IP protection is always active by default.
                    </div>
                  ) : (
                    dnsRules.map((r) => (
                      <div key={r.id} className="px-3 py-2 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${
                              r.action === 'block'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {r.action}
                          </span>
                          <span className="font-mono text-slate-800">{r.pattern}</span>
                        </div>
                        <button
                          onClick={() => void handleDeleteDnsRule(r.id)}
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Tailscale + Local LAN/ADB Companion Relay Kit */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Tailscale & Local LAN Companion Relay Kit
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Because hosted cloud containers cannot install a kernel WireGuard daemon directly, download this ready-to-run Companion Kit to bridge your Mac, Linux, or Jetson workstation into your private Tailscale tailnet with Google DoH enforced.
                </p>
                <ul className="text-xs text-slate-600 space-y-1.5 list-disc pl-4">
                  <li>Least-privilege <code className="font-mono">tailscale-acl.json</code> template</li>
                  <li>Origin-locked Node.js health relay (<code className="font-mono">local-gateway-relay.mjs</code>)</li>
                  <li>One-command <code className="font-mono">setup-tailscale-relay.sh</code> launcher</li>
                </ul>
              </div>
              <button
                onClick={() => void handleDownloadTailscaleKit()}
                disabled={downloadingRelay}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg disabled:opacity-50"
              >
                {downloadingRelay ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                Download Tailscale Relay Kit (.zip)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
