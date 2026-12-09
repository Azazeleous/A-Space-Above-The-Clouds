import React, { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  Archive,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileCode2,
  Monitor,
  Pause,
  Play,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { saveGaiaMemory } from '../utils/gaiaFirestore';
import {
  AttestationVerificationResult,
  buildChromeMhtmlExtensionZip,
  buildEmDashTimeCapsule,
  buildOfflineHtmlArchive,
  createVisionMhtmlSnapshot,
  EmDashTimeCapsule,
  serializeSnapshotToMhtml,
  sha256Hex,
  TabMemorySnapshot,
  verifyEmDashTimeCapsule,
} from '../utils/memoryCapsuleArchive';

interface MemoryCapsuleArchiveViewProps {
  authUser: User | null;
  snapshots: TabMemorySnapshot[];
  autoCaptureEnabled: boolean;
  bfcacheRestoreCount: number;
  onToggleAutoCapture: (enabled: boolean) => void;
  onAddSnapshot: (snapshot: TabMemorySnapshot) => void;
  onMarkSnapshotPersisted: (id: string) => void;
  onRemoveSnapshot: (id: string) => void;
  onCaptureCurrentNow: () => void;
  onSignIn: () => void;
}

export const MemoryCapsuleArchiveView: React.FC<MemoryCapsuleArchiveViewProps> = ({
  authUser,
  snapshots,
  autoCaptureEnabled,
  bfcacheRestoreCount,
  onToggleAutoCapture,
  onAddSnapshot,
  onMarkSnapshotPersisted,
  onRemoveSnapshot,
  onCaptureCurrentNow,
  onSignIn,
}) => {
  // Selection for Time Capsule sealing
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [capsuleLabel, setCapsuleLabel] = useState('Gaia Memory Attestation Capsule');
  const [activeCapsule, setActiveCapsule] = useState<EmDashTimeCapsule | null>(null);
  const [qrFrameIdx, setQrFrameIdx] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [isPlayingQr, setIsPlayingQr] = useState(true);
  const [qrCycleMs, setQrCycleMs] = useState(1400);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Offline Attestation Verifier state
  const [verifyInput, setVerifyInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<AttestationVerificationResult | null>(null);

  // External Live Tab Share (getDisplayMedia + Gemini multimodal vision)
  const [isSharingTab, setIsSharingTab] = useState(false);
  const [sharedTabLabel, setSharedTabLabel] = useState('Shared Browser Tab');
  const [autoVisionCapture, setAutoVisionCapture] = useState(false);
  const [isIndexingFrame, setIsIndexingFrame] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [persistingId, setPersistingId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Keep selectedIds defaulted to all captured snapshots when first populated
  useEffect(() => {
    setSelectedIds((prev) => {
      const existingSet = new Set(snapshots.map((s) => s.id));
      const kept = prev.filter((id) => existingSet.has(id));
      if (kept.length === 0 && snapshots.length > 0) {
        return snapshots.slice(0, 12).map((s) => s.id);
      }
      return kept;
    });
  }, [snapshots]);

  // Render active dynamic QR frame image via qrcode library
  useEffect(() => {
    if (!activeCapsule || activeCapsule.qrFrames.length === 0) {
      setQrDataUrl('');
      return;
    }
    const frame = activeCapsule.qrFrames[qrFrameIdx % activeCapsule.qrFrames.length];
    let cancelled = false;
    void QRCode.toDataURL(frame.payload, {
      width: 248,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeCapsule, qrFrameIdx]);

  // Dynamic QR frame auto-cycling
  useEffect(() => {
    if (!activeCapsule || activeCapsule.qrFrames.length <= 1 || !isPlayingQr) return;
    const timer = window.setInterval(() => {
      setQrFrameIdx((prev) => (prev + 1) % activeCapsule.qrFrames.length);
    }, qrCycleMs);
    return () => window.clearInterval(timer);
  }, [activeCapsule, isPlayingQr, qrCycleMs]);

  const stopTabShare = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsSharingTab(false);
    setAutoVisionCapture(false);
  }, []);

  useEffect(() => {
    return () => {
      stopTabShare();
    };
  }, [stopTabShare]);

  const captureSharedTabFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !streamRef.current || video.readyState < 2 || isIndexingFrame) return;

    setIsIndexingFrame(true);
    setShareError(null);
    try {
      const maxW = 1280;
      const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(320, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(180, Math.round(video.videoHeight * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to capture frame buffer.');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const base64 = dataUrl.split(',')[1] || '';

      const res = await fetch('/api/gemini/singularity/tab-vision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: 'image/jpeg',
          tabLabel: sharedTabLabel,
        }),
      });
      const data = (await res.json()) as {
        title?: string;
        summary?: string;
        extractedText?: string;
        keyEntities?: string[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Gemini tab vision indexing failed.');
      }

      const snap = await createVisionMhtmlSnapshot({
        tabLabel: sharedTabLabel,
        title: data.title || sharedTabLabel,
        summary: data.summary || '',
        extractedText: data.extractedText || '',
        keyEntities: data.keyEntities || [],
      });
      onAddSnapshot(snap);
      setStatusNotice(`Captured & serialized "${snap.title}" into MHTML archive (${snap.sha256.slice(0, 10)}).`);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Unable to capture shared tab frame.');
    } finally {
      setIsIndexingFrame(false);
    }
  }, [isIndexingFrame, onAddSnapshot, sharedTabLabel]);

  // Optional periodic auto-capture while a tab is actively shared
  useEffect(() => {
    if (!isSharingTab || !autoVisionCapture) return;
    const timer = window.setInterval(() => {
      void captureSharedTabFrame();
    }, 20000);
    return () => window.clearInterval(timer);
  }, [autoVisionCapture, captureSharedTabFrame, isSharingTab]);

  const handleStartTabShare = async () => {
    setShareError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      setShareError(
        'Screen/Tab capture is unavailable in this browser context. Open the app URL directly in its own tab or use the Companion Chrome MHTML Extension.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 5, max: 15 } },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      setSharedTabLabel(track?.label || 'Shared Browser Tab');
      track?.addEventListener('ended', () => {
        stopTabShare();
      });
      setIsSharingTab(true);
      window.setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tab share permission was declined.';
      setShareError(
        /permissions policy|disallowed/i.test(msg)
          ? 'Embedded preview blocks display-capture. Open Nexus Studio in its own full browser tab (or install the Chrome MHTML Bridge extension) to capture external tabs.'
          : msg
      );
    }
  };

  const handleImportMhtmlOrHtml = async (file: File) => {
    try {
      const rawText = await file.text();
      const capturedAt = new Date().toISOString();
      const isMhtml = file.name.toLowerCase().endsWith('.mhtml') || file.name.toLowerCase().endsWith('.mht');
      const strippedText = rawText
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 6000);
      const sha256 = await sha256Hex(`${file.name}|${strippedText}`);
      const sourceUrl = `file://imported/${encodeURIComponent(file.name)}`;
      const mhtmlContent = isMhtml
        ? rawText
        : serializeSnapshotToMhtml({
            title: file.name,
            sourceUrl,
            htmlBody: rawText.slice(0, 48000),
            textIndex: strippedText,
            sha256,
            bfcachePersisted: false,
            navigationType: 'import',
            capturedAt,
          });

      onAddSnapshot({
        id: `snap-imp-${sha256.slice(0, 12)}`,
        tabId: 'imported-mhtml',
        title: file.name,
        sourceUrl,
        captureMethod: 'mhtml_capture',
        bfcachePersisted: false,
        navigationType: 'import',
        textIndex: strippedText || `Imported archive ${file.name}`,
        htmlSnapshot: rawText.slice(0, 24000),
        mhtmlContent,
        sha256,
        byteSize: new TextEncoder().encode(mhtmlContent).length,
        capturedAt,
        memoryPersisted: false,
      });
      setStatusNotice(`Imported "${file.name}" into MHTML Memory Archive.`);
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to import archive file.');
    }
  };

  const handleDownloadMhtml = (snap: TabMemorySnapshot) => {
    const blob = new Blob([snap.mhtmlContent], { type: 'message/rfc822;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${snap.id}.mhtml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadOfflineArchive = () => {
    if (snapshots.length === 0) return;
    const html = buildOfflineHtmlArchive(snapshots);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gaia-bfcache-mhtml-archive-${Date.now()}.html`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice(`Exported offline HTML archive containing ${snapshots.length} MHTML snapshot(s).`);
  };

  const handleDownloadChromeExtension = async () => {
    const blob = await buildChromeMhtmlExtensionZip(window.location.origin);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gaia-mhtml-tab-bridge-chrome-ext.zip';
    a.click();
    URL.revokeObjectURL(url);
    setStatusNotice('Downloaded Chrome MV3 MHTML Extension ZIP (load unpacked at chrome://extensions).');
  };

  const handlePersistToFirestore = async (snap: TabMemorySnapshot) => {
    if (!authUser) {
      onSignIn();
      return;
    }
    setPersistingId(snap.id);
    try {
      await saveGaiaMemory(authUser.uid, {
        id: snap.id,
        title: `[MHTML] ${snap.title}`.slice(0, 180),
        sourcePath: snap.sourceUrl.slice(0, 300),
        summary: `SHA-256: ${snap.sha256}\nBFCache: ${snap.bfcachePersisted ? 'persisted' : 'live'} · Method: ${snap.captureMethod}\nCaptured: ${snap.capturedAt}\n\n${snap.textIndex}`.slice(
          0,
          7800
        ),
        scaleLevel: 4,
        readmePriority: true,
        tags: ['mhtml-archive', 'bfcache', snap.tabId.slice(0, 40)],
      });
      onMarkSnapshotPersisted(snap.id);
      setStatusNotice(`Persisted "${snap.title}" into Firestore Gaia Memory engrams.`);
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Unable to save snapshot to Firestore memory.'
      );
    } finally {
      setPersistingId(null);
    }
  };

  const handleSealTimeCapsule = async () => {
    const chosen = snapshots.filter((s) => selectedIds.includes(s.id));
    const sourceList = chosen.length > 0 ? chosen : snapshots.slice(0, 8);
    if (sourceList.length === 0) {
      setShareError('Capture at least one tab snapshot before sealing a Time Capsule.');
      return;
    }
    const capsule = await buildEmDashTimeCapsule(sourceList, capsuleLabel || 'Gaia Memory Capsule');
    setActiveCapsule(capsule);
    setQrFrameIdx(0);
    setIsPlayingQr(true);
    setStatusNotice(
      `Sealed Time Capsule ${capsule.capsuleId} (${capsule.snapshotRefs.length} memory refs · ${capsule.qrFrames.length} dynamic QR frame(s)).`
    );
  };

  const handleVerifyOffline = async () => {
    const res = await verifyEmDashTimeCapsule(verifyInput);
    setVerifyResult(res);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const activeFrame =
    activeCapsule && activeCapsule.qrFrames.length > 0
      ? activeCapsule.qrFrames[qrFrameIdx % activeCapsule.qrFrames.length]
      : null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Always-On BFCache / MHTML Tab Archive & Em-Dash QR Time Capsule
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="font-mono tabular-nums">{snapshots.length} archived tab snapshot(s)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">BFCache restores: {bfcacheRestoreCount}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">BroadcastChannel: gaia_bfcache_archive</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleAutoCapture(!autoCaptureEnabled)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border cursor-pointer ${
              autoCaptureEnabled
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : 'bg-white border-slate-300 text-slate-700'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Always-On Auto-Capture: {autoCaptureEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <button
            type="button"
            onClick={onCaptureCurrentNow}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Snapshot Now</span>
          </button>

          {isSharingTab ? (
            <button
              type="button"
              onClick={stopTabShare}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-rose-700 text-white rounded-md hover:bg-rose-800 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop Shared Tab</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleStartTabShare()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Share External Tab</span>
            </button>
          )}
        </div>
      </div>

      {/* Notices / Errors */}
      {statusNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 text-xs text-emerald-950 flex items-center justify-between gap-3">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
      {shareError && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-900 flex items-center justify-between gap-3">
          <span>{shareError}</span>
          <button
            type="button"
            onClick={() => setShareError(null)}
            className="underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Live Shared External Tab Vision Panel */}
      {isSharingTab && (
        <div className="bg-slate-950 text-slate-100 border border-slate-800 rounded-md p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-mono text-emerald-400">
              LIVE TAB STREAM · {sharedTabLabel}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoVisionCapture}
                  onChange={(e) => setAutoVisionCapture(e.target.checked)}
                />
                <span>Auto-index every 20s</span>
              </label>
              <button
                type="button"
                disabled={isIndexingFrame}
                onClick={() => void captureSharedTabFrame()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{isIndexingFrame ? 'Indexing with Gemini...' : 'Capture & Save MHTML'}</span>
              </button>
            </div>
          </div>
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="w-full max-h-64 rounded border border-slate-800 bg-black object-contain"
          />
        </div>
      )}

      {/* Action Utility Strip */}
      <div className="bg-white border border-slate-200 rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="text-slate-600 leading-relaxed max-w-2xl">
          Every Nexus Studio tab you visit is automatically serialized into RFC 2557 <span className="font-mono text-slate-900">.mhtml</span> and synced across open Nexus tabs via <span className="font-mono text-slate-900">BroadcastChannel</span>. Gemini automatically indexes these snapshots as active memory references.
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mhtml,.mht,.html,.htm"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportMhtmlOrHtml(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import .mhtml / .html</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadChromeExtension()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-50 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>Chrome MHTML Extension (.zip)</span>
          </button>
          <button
            type="button"
            disabled={snapshots.length === 0}
            onClick={handleDownloadOfflineArchive}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Offline HTML Archive</span>
          </button>
        </div>
      </div>

      {/* Main 12-Col Layout: Left 7 MHTML Archive List, Right 5 Dynamic Em-Dash QR Time Capsule & Verifier */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Serialized Tab Archive */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Serialized BFCache / MHTML Memory Archive
            </h2>
            <span className="text-xs font-mono text-slate-500">
              {selectedIds.length} selected for Time Capsule
            </span>
          </div>

          {snapshots.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-md p-8 text-center text-xs text-slate-500">
              Switch between tabs or click <strong>Snapshot Now</strong> / <strong>Share External Tab</strong> to start serializing MHTML memory references.
            </div>
          ) : (
            <div className="space-y-2.5">
              {snapshots.map((snap) => {
                const isSelected = selectedIds.includes(snap.id);
                return (
                  <div
                    key={snap.id}
                    className={`bg-white border rounded-md p-4 space-y-2.5 transition-colors ${
                      isSelected ? 'border-slate-400' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(snap.id)}
                          className="mt-0.5 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {snap.title}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500">
                            <span>{snap.captureMethod}</span>
                            <span>·</span>
                            <span>BFCache:{snap.bfcachePersisted ? 'persisted' : 'live'}</span>
                            <span>·</span>
                            <span>{(snap.byteSize / 1024).toFixed(1)} KB</span>
                            <span>·</span>
                            <span>sha256:{snap.sha256.slice(0, 12)}</span>
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDownloadMhtml(snap)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>.mhtml</span>
                        </button>
                        <button
                          type="button"
                          disabled={persistingId === snap.id}
                          onClick={() => void handlePersistToFirestore(snap)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border rounded cursor-pointer ${
                            snap.memoryPersisted
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {snap.memoryPersisted ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" />
                              <span>In Firestore</span>
                            </>
                          ) : (
                            <>
                              <Database className="w-3 h-3" />
                              <span>{persistingId === snap.id ? 'Saving...' : 'Save Engram'}</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveSnapshot(snap.id)}
                          aria-label="Remove snapshot"
                          className="p-1 text-slate-400 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                      {snap.textIndex}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 5 cols: Em-Dash (—) Dynamic QR Time Capsule & Offline Attestation Verifier */}
        <div className="lg:col-span-5 space-y-5">
          {/* Seal Time Capsule Card */}
          <div className="bg-white border border-slate-200 rounded-md p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-slate-900" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Em-Dash (—) Dynamic QR Time Capsule
                </h2>
              </div>
              {activeCapsule && (
                <span className="text-[11px] font-mono text-teal-800">
                  {activeCapsule.capsuleId}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={capsuleLabel}
                onChange={(e) => setCapsuleLabel(e.target.value)}
                placeholder="Capsule label..."
                className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
              />
              <button
                type="button"
                disabled={snapshots.length === 0}
                onClick={() => void handleSealTimeCapsule()}
                className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-40 cursor-pointer shrink-0"
              >
                Seal Time Capsule
              </button>
            </div>

            {activeCapsule && activeFrame ? (
              <div className="space-y-3.5 pt-2 border-t border-slate-200">
                {/* Dynamic Multi-Frame QR Display */}
                <div className="flex flex-col items-center bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`Time capsule QR frame ${activeFrame.index} of ${activeFrame.total}`}
                      className="w-56 h-56 rounded border border-slate-200 bg-white"
                    />
                  ) : (
                    <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-400">
                      Encoding QR frame...
                    </div>
                  )}

                  <div className="w-full flex items-center justify-between gap-2 text-xs font-mono">
                    <span className="text-slate-700 font-semibold">
                      Frame {activeFrame.index} / {activeFrame.total}
                    </span>
                    <span className="text-slate-500">hash:{activeFrame.frameHash}</span>
                  </div>

                  <div className="w-full flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlayingQr(false);
                          setQrFrameIdx(
                            (prev) =>
                              (prev - 1 + activeCapsule.qrFrames.length) %
                              activeCapsule.qrFrames.length
                          );
                        }}
                        className="p-1.5 border border-slate-300 bg-white rounded hover:bg-slate-50 cursor-pointer"
                        aria-label="Previous QR frame"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsPlayingQr((p) => !p)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 bg-white rounded hover:bg-slate-50 cursor-pointer"
                      >
                        {isPlayingQr ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>Cycle</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlayingQr(false);
                          setQrFrameIdx((prev) => (prev + 1) % activeCapsule.qrFrames.length);
                        }}
                        className="p-1.5 border border-slate-300 bg-white rounded hover:bg-slate-50 cursor-pointer"
                        aria-label="Next QR frame"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <select
                      value={qrCycleMs}
                      onChange={(e) => setQrCycleMs(Number(e.target.value))}
                      className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                      aria-label="QR cycle speed"
                    >
                      <option value={900}>Fast (0.9s)</option>
                      <option value={1400}>Balanced (1.4s)</option>
                      <option value={2500}>Slow (2.5s)</option>
                    </select>
                  </div>
                </div>

                {/* Em-Dash (—) Data URL & Attestation Hash */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Em-Dash (—) Offline Data URL ({activeCapsule.totalBytes} bytes)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy('dataurl', activeCapsule.emDashDataUrl)}
                        className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 underline cursor-pointer"
                      >
                        {copiedField === 'dataurl' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy Data URL</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            'frames',
                            activeCapsule.qrFrames.map((f) => f.payload).join('\n')
                          )
                        }
                        className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-950 underline cursor-pointer"
                      >
                        {copiedField === 'frames' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy QR Frames</span>
                      </button>
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-950 text-emerald-300 font-mono text-[11px] rounded border border-slate-800 max-h-24 overflow-y-auto break-all">
                    {activeCapsule.emDashDataUrl}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 break-all">
                    Attestation SHA-256: <span className="text-slate-900">{activeCapsule.attestationSha256}</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 leading-relaxed">
                Select archived memories on the left and click <strong>Seal Time Capsule</strong> to pack their references and SHA-256 attestation digest into an em-dash (<span className="font-mono">—</span>) Data URL and dynamic multi-frame QR sequence.
              </p>
            )}
          </div>

          {/* Offline Memory Attestation Verifier */}
          <div className="bg-white border border-slate-200 rounded-md p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Offline Memory Attestation Verifier
                </h2>
              </div>
              {activeCapsule && (
                <button
                  type="button"
                  onClick={() =>
                    setVerifyInput(activeCapsule.qrFrames.map((f) => f.payload).join('\n'))
                  }
                  className="text-[11px] text-teal-800 hover:underline cursor-pointer"
                >
                  Load Active QR Frames
                </button>
              )}
            </div>

            <textarea
              value={verifyInput}
              onChange={(e) => setVerifyInput(e.target.value)}
              rows={4}
              placeholder="Paste data:application/vnd.gaia-capsule;utf8,... or multi-line GAIA— QR frames to decode & verify offline..."
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />

            <button
              type="button"
              onClick={() => void handleVerifyOffline()}
              className="w-full py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              Verify Offline Attestation (SHA-256)
            </button>

            {verifyResult && (
              <div
                className={`rounded-md border p-3 text-xs space-y-2 ${
                  verifyResult.valid
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-rose-50 border-rose-300 text-rose-950'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  {verifyResult.valid ? (
                    <>
                      <ShieldCheck className="w-4 h-4 text-emerald-700" />
                      <span>
                        ATTESTATION VERIFIED ({verifyResult.frameCountVerified} frame(s) ·{' '}
                        {verifyResult.snapshots.length} memory ref(s))
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="w-4 h-4 text-rose-700" />
                      <span>ATTESTATION FAILED</span>
                    </>
                  )}
                </div>

                {verifyResult.error && <p>{verifyResult.error}</p>}

                {verifyResult.valid && (
                  <div className="space-y-1.5 pt-1 border-t border-emerald-200">
                    <div className="font-mono text-[11px] break-all">
                      SHA-256: {verifyResult.computedSha256}
                    </div>
                    <div className="space-y-1">
                      {verifyResult.snapshots.map((ref) => (
                        <div
                          key={`${ref.id}-${ref.sha256}`}
                          className="bg-white/80 border border-emerald-200 rounded px-2.5 py-1.5"
                        >
                          <div className="font-medium text-slate-900">{ref.title}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {ref.tabId} · sha256:{ref.sha256.slice(0, 16)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
