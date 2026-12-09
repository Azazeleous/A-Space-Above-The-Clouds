import JSZip from 'jszip';
import { redactSensitiveText } from './forensicScanner';

export type SnapshotCaptureMethod =
  | 'bfcache_auto'
  | 'mhtml_capture'
  | 'live_tab_vision'
  | 'cross_tab_broadcast';

export interface TabMemorySnapshot {
  id: string;
  tabId: string;
  title: string;
  sourceUrl: string;
  captureMethod: SnapshotCaptureMethod;
  bfcachePersisted: boolean;
  navigationType: string;
  textIndex: string;
  htmlSnapshot: string;
  mhtmlContent: string;
  sha256: string;
  byteSize: number;
  capturedAt: string;
  memoryPersisted: boolean;
}

export interface CapsuleSnapshotRef {
  id: string;
  tabId: string;
  title: string;
  sourceUrl: string;
  sha256: string;
  capturedAt: string;
  excerpt: string;
}

export interface DynamicQrFrame {
  index: number;
  total: number;
  frameHash: string;
  payload: string;
}

export interface EmDashTimeCapsule {
  capsuleId: string;
  label: string;
  createdAt: string;
  snapshotRefs: CapsuleSnapshotRef[];
  attestationSha256: string;
  emDashDataUrl: string;
  qrFrames: DynamicQrFrame[];
  totalBytes: number;
}

export interface AttestationVerificationResult {
  valid: boolean;
  capsuleId: string;
  label: string;
  createdAt: string;
  declaredSha256: string;
  computedSha256: string;
  snapshots: CapsuleSnapshotRef[];
  frameCountVerified: number;
  error?: string;
}

export const BFCACHE_ARCHIVE_CHANNEL = 'gaia_bfcache_archive';
export const EM_DASH = '—';
const STORAGE_KEY = 'gaia_memory_mhtml_archive_v1';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64u: string): string {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic 64-char hex for non-secure test contexts
  let h1 = 2166136261 >>> 0;
  let h2 = 3735928559 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (bytes[i] + i), 2654435761) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.repeat(4);
}

export function getNavigationType(): string {
  try {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navEntries && navEntries[0]?.type) {
      return navEntries[0].type;
    }
  } catch {
    // Ignore unsupported environments
  }
  return 'navigate';
}

/**
 * Serializes a captured DOM / text snapshot into an RFC 2557 multipart/related MHTML document.
 */
export function serializeSnapshotToMhtml(params: {
  title: string;
  sourceUrl: string;
  htmlBody: string;
  textIndex: string;
  sha256: string;
  bfcachePersisted: boolean;
  navigationType: string;
  capturedAt: string;
}): string {
  const boundary = `----=_NextPart_GAIA_${params.sha256.slice(0, 16)}`;
  const safeTitle = params.title.replace(/[\r\n]+/g, ' ').slice(0, 160);
  const safeLocation = params.sourceUrl.replace(/[\r\n]+/g, '').slice(0, 300);

  const htmlDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(safeTitle)}</title>
<meta name="gaia:sha256" content="${escapeHtml(params.sha256)}">
<meta name="gaia:bfcache-persisted" content="${params.bfcachePersisted ? 'true' : 'false'}">
<meta name="gaia:captured-at" content="${escapeHtml(params.capturedAt)}">
</head>
<body>
${params.htmlBody}
</body>
</html>`;

  const indexJson = JSON.stringify(
    {
      title: safeTitle,
      sourceUrl: safeLocation,
      sha256: params.sha256,
      bfcachePersisted: params.bfcachePersisted,
      navigationType: params.navigationType,
      capturedAt: params.capturedAt,
      textIndex: params.textIndex.slice(0, 6000),
    },
    null,
    2
  );

  return [
    'From: <Saved by Gaia Nexus Studio BFCache Archiver>',
    `Snapshot-Content-Location: ${safeLocation}`,
    `Subject: ${safeTitle}`,
    `Date: ${new Date(params.capturedAt).toUTCString()}`,
    'MIME-Version: 1.0',
    `X-Gaia-BFCache-Persisted: ${params.bfcachePersisted ? 'true' : 'false'}`,
    `X-Gaia-Navigation-Type: ${params.navigationType}`,
    `X-Gaia-SHA256: ${params.sha256}`,
    `Content-Type: multipart/related; type="text/html"; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    `Content-Location: ${safeLocation}`,
    '',
    htmlDoc,
    '',
    `--${boundary}`,
    'Content-Type: application/json; charset="utf-8"',
    'Content-Transfer-Encoding: 8bit',
    `Content-Location: ${safeLocation}#gaia-index`,
    '',
    indexJson,
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/**
 * Captures a sanitized, indexable snapshot from a live DOM root (e.g. Nexus Studio's active tab `<main>`)
 * and serializes it into RFC 2557 MHTML with a SHA-256 attestation digest.
 */
export async function captureElementToMhtmlSnapshot(params: {
  element: HTMLElement;
  tabId: string;
  title: string;
  sourceUrl: string;
  bfcachePersisted: boolean;
  captureMethod?: SnapshotCaptureMethod;
}): Promise<TabMemorySnapshot> {
  const capturedAt = new Date().toISOString();
  const navigationType = getNavigationType();

  // Clone and strip scripts / sensitive inputs before serializing
  const clone = params.element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script, iframe, canvas, video, audio').forEach((el) => el.remove());
  clone.querySelectorAll('input[type="password"]').forEach((el) => el.remove());

  const rawText = redactSensitiveText(
    (clone.innerText || clone.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 6000)
  ).text;

  const htmlSnapshot = redactSensitiveText(clone.innerHTML.slice(0, 48000)).text;
  const sha256 = await sha256Hex(`${params.tabId}|${params.title}|${rawText}`);
  const mhtmlContent = serializeSnapshotToMhtml({
    title: params.title,
    sourceUrl: params.sourceUrl,
    htmlBody: htmlSnapshot,
    textIndex: rawText,
    sha256,
    bfcachePersisted: params.bfcachePersisted,
    navigationType,
    capturedAt,
  });

  return {
    id: `snap-${params.tabId.replace(/[^a-zA-Z0-9_-]/g, '')}-${sha256.slice(0, 10)}`,
    tabId: params.tabId,
    title: params.title,
    sourceUrl: params.sourceUrl,
    captureMethod: params.captureMethod ?? 'bfcache_auto',
    bfcachePersisted: params.bfcachePersisted,
    navigationType,
    textIndex: rawText || `Captured snapshot of ${params.title}`,
    htmlSnapshot,
    mhtmlContent,
    sha256,
    byteSize: new TextEncoder().encode(mhtmlContent).length,
    capturedAt,
    memoryPersisted: false,
  };
}

/**
 * Creates a snapshot from an external shared tab (via getDisplayMedia + Gemini multimodal reading).
 */
export async function createVisionMhtmlSnapshot(params: {
  tabLabel: string;
  title: string;
  summary: string;
  extractedText: string;
  keyEntities: string[];
}): Promise<TabMemorySnapshot> {
  const capturedAt = new Date().toISOString();
  const navigationType = getNavigationType();
  const cleanTitle = params.title.trim() || params.tabLabel || 'Shared Browser Tab';
  const safeSummary = redactSensitiveText(params.summary).text;
  const safeExtractedText = redactSensitiveText(params.extractedText).text;
  const safeEntities = params.keyEntities.map((entity) => redactSensitiveText(entity).text);

  const combinedText = [
    safeSummary,
    safeEntities.length > 0 ? `Entities: ${safeEntities.join(', ')}` : '',
    safeExtractedText,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 6000);

  const htmlBody = `<article>
<h1>${escapeHtml(cleanTitle)}</h1>
<p><strong>Source:</strong> Shared External Browser Tab (${escapeHtml(params.tabLabel)})</p>
<p>${escapeHtml(safeSummary)}</p>
${safeEntities.length > 0 ? `<p><strong>Entities:</strong> ${escapeHtml(safeEntities.join(', '))}</p>` : ''}
<pre style="white-space:pre-wrap;font-family:monospace;">${escapeHtml(safeExtractedText.slice(0, 12000))}</pre>
</article>`;

  const sha256 = await sha256Hex(`vision|${cleanTitle}|${combinedText}`);
  const sourceUrl = `tab://shared-display/${sha256.slice(0, 12)}`;
  const mhtmlContent = serializeSnapshotToMhtml({
    title: cleanTitle,
    sourceUrl,
    htmlBody,
    textIndex: combinedText,
    sha256,
    bfcachePersisted: false,
    navigationType,
    capturedAt,
  });

  return {
    id: `snap-tab-${sha256.slice(0, 12)}`,
    tabId: 'shared-tab',
    title: cleanTitle,
    sourceUrl,
    captureMethod: 'live_tab_vision',
    bfcachePersisted: false,
    navigationType,
    textIndex: combinedText,
    htmlSnapshot: htmlBody,
    mhtmlContent,
    sha256,
    byteSize: new TextEncoder().encode(mhtmlContent).length,
    capturedAt,
    memoryPersisted: false,
  };
}

/**
 * Builds a single self-contained offline HTML Page Archive containing all indexed snapshots,
 * SHA-256 attestations, and embedded downloadable `.mhtml` blobs.
 */
export function buildOfflineHtmlArchive(
  snapshots: TabMemorySnapshot[],
  archiveTitle = 'Gaia Nexus — Offline BFCache / MHTML Memory Archive'
): string {
  const generatedAt = new Date().toISOString();
  const cardsHtml = snapshots
    .map((snap) => {
      const mhtmlB64 = btoa(
        unescape(encodeURIComponent(snap.mhtmlContent))
      );
      return `<section class="card" data-search="${escapeHtml(`${snap.title} ${snap.tabId} ${snap.sha256} ${snap.textIndex}`).toLowerCase()}">
  <div class="meta">
    <h2>${escapeHtml(snap.title)}</h2>
    <span class="badge">${escapeHtml(snap.captureMethod)} · BFCache: ${snap.bfcachePersisted ? 'persisted' : 'live'}</span>
  </div>
  <div class="sub">
    <span><strong>URL:</strong> ${escapeHtml(snap.sourceUrl)}</span>
    <span><strong>SHA-256:</strong> <code>${escapeHtml(snap.sha256)}</code></span>
    <span><strong>Captured:</strong> ${escapeHtml(snap.capturedAt)}</span>
    <span><strong>Size:</strong> ${(snap.byteSize / 1024).toFixed(1)} KB</span>
  </div>
  <p class="excerpt">${escapeHtml(snap.textIndex.slice(0, 1400))}</p>
  <div class="actions">
    <a download="${escapeHtml(snap.id)}.mhtml" href="data:message/rfc822;base64,${mhtmlB64}">Download .mhtml</a>
  </div>
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(archiveTitle)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 28px; }
  .wrap { max-width: 980px; margin: 0 auto; }
  header { border-bottom: 1px solid #cbd5e1; padding-bottom: 16px; margin-bottom: 20px; }
  h1 { margin: 0 0 6px; font-size: 22px; }
  .lead { font-size: 13px; color: #475569; margin: 0; }
  input[type="search"] { width: 100%; margin: 14px 0 20px; padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 13px; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 14px; }
  .meta { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; flex-wrap: wrap; }
  .meta h2 { margin: 0; font-size: 16px; }
  .badge { font-family: monospace; font-size: 11px; color: #0f766e; background: #f0fdfa; border: 1px solid #99f6e4; padding: 2px 8px; border-radius: 4px; }
  .sub { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: #475569; margin: 8px 0 10px; }
  .excerpt { font-size: 13px; line-height: 1.55; color: #334155; white-space: pre-wrap; margin: 0 0 12px; }
  .actions a { display: inline-block; font-size: 12px; font-weight: 600; color: #fff; background: #0f172a; padding: 6px 12px; border-radius: 5px; text-decoration: none; }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <h1>${escapeHtml(archiveTitle)}</h1>
      <p class="lead">Generated ${escapeHtml(generatedAt)} · ${snapshots.length} serialized BFCache / MHTML snapshot(s) · Offline HTML Archive</p>
    </header>
    <input type="search" id="q" placeholder="Filter archived snapshots by title, content, or SHA-256..." />
    <div id="list">${cardsHtml}</div>
  </div>
  <script>
    const q = document.getElementById('q');
    q.addEventListener('input', () => {
      const term = q.value.trim().toLowerCase();
      document.querySelectorAll('.card').forEach((el) => {
        el.style.display = !term || el.dataset.search.includes(term) ? '' : 'none';
      });
    });
  </script>
</body>
</html>`;
}

/**
 * Seals selected archived snapshots into an offline-verifiable Em-Dash (—) Data URL Time Capsule
 * and slices it into a Dynamic Multi-Frame QR Code sequence for offline memory attestation.
 */
export async function buildEmDashTimeCapsule(
  snapshots: TabMemorySnapshot[],
  label = 'Gaia Memory Attestation Capsule'
): Promise<EmDashTimeCapsule> {
  const createdAt = new Date().toISOString();
  const snapshotRefs: CapsuleSnapshotRef[] = snapshots.slice(0, 16).map((s) => ({
    id: s.id,
    tabId: s.tabId,
    title: s.title.slice(0, 100),
    sourceUrl: s.sourceUrl.slice(0, 180),
    sha256: s.sha256,
    capturedAt: s.capturedAt,
    excerpt: s.textIndex.slice(0, 260),
  }));

  const manifestObject = {
    v: 1,
    label: label.slice(0, 100),
    createdAt,
    refs: snapshotRefs,
  };
  const manifestJson = JSON.stringify(manifestObject);
  const attestationSha256 = await sha256Hex(manifestJson);
  const capsuleId = `cap-${attestationSha256.slice(0, 10)}`;
  const encodedPayload = toBase64Url(manifestJson);

  // Referenced compact URIs joined with em-dashes (—) for human & machine offline inspection
  const refChain = snapshotRefs
    .map((r) => `${encodeURIComponent(r.tabId)}:${r.sha256.slice(0, 12)}`)
    .join(EM_DASH);

  const emDashDataUrl = [
    'data:application/vnd.gaia-capsule;utf8',
    `${capsuleId}${EM_DASH}${createdAt}${EM_DASH}${attestationSha256}${EM_DASH}${refChain || 'empty'}${EM_DASH}${encodedPayload}`,
  ].join(',');

  // Split the em-dash data URL into crisp, scannable QR frames (~220 char payload chunks)
  const chunkSize = 220;
  const rawChunks: string[] = [];
  for (let i = 0; i < emDashDataUrl.length; i += chunkSize) {
    rawChunks.push(emDashDataUrl.slice(i, i + chunkSize));
  }
  const total = Math.max(1, rawChunks.length);
  const qrFrames: DynamicQrFrame[] = [];
  for (let idx = 0; idx < total; idx++) {
    const chunk = rawChunks[idx] || '';
    const frameHash = (await sha256Hex(`${capsuleId}|${idx + 1}/${total}|${chunk}`)).slice(0, 10);
    const payload = [
      'GAIA',
      capsuleId,
      `${idx + 1}/${total}`,
      frameHash,
      chunk,
    ].join(EM_DASH);
    qrFrames.push({
      index: idx + 1,
      total,
      frameHash,
      payload,
    });
  }

  return {
    capsuleId,
    label,
    createdAt,
    snapshotRefs,
    attestationSha256,
    emDashDataUrl,
    qrFrames,
    totalBytes: new TextEncoder().encode(emDashDataUrl).length,
  };
}

/**
 * Verifies an offline Em-Dash (—) Time Capsule Data URL or multi-line scanned QR frames
 * completely offline using Web Crypto SHA-256 attestation.
 */
export async function verifyEmDashTimeCapsule(
  rawInput: string
): Promise<AttestationVerificationResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      capsuleId: '',
      label: '',
      createdAt: '',
      declaredSha256: '',
      computedSha256: '',
      snapshots: [],
      frameCountVerified: 0,
      error: 'Paste an em-dash capsule Data URL or scanned GAIA— QR frames to verify.',
    };
  }

  let dataUrl = trimmed;
  let frameCountVerified = 0;

  // Reassemble if input contains GAIA— dynamic QR frame lines
  if (trimmed.startsWith(`GAIA${EM_DASH}`)) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith(`GAIA${EM_DASH}`));
    const parsedFrames = new Map<number, { total: number; chunk: string }>();
    let expectedTotal = 0;
    let capsuleId = '';

    for (const line of lines) {
      const parts = line.split(EM_DASH);
      if (parts.length < 5) {
        return {
          valid: false,
          capsuleId: '',
          label: '',
          createdAt: '',
          declaredSha256: '',
          computedSha256: '',
          snapshots: [],
          frameCountVerified: 0,
          error: 'Malformed GAIA— QR frame format.',
        };
      }
      const [, fCapsuleId, frac, declaredFrameHash, ...chunkRest] = parts;
      const chunk = chunkRest.join(EM_DASH);
      const [idxStr, totalStr] = frac.split('/');
      const idx = Number(idxStr);
      const total = Number(totalStr);
      if (!idx || !total) continue;
      if (!capsuleId) capsuleId = fCapsuleId;
      expectedTotal = total;

      const computedFrameHash = (
        await sha256Hex(`${fCapsuleId}|${idx}/${total}|${chunk}`)
      ).slice(0, 10);
      if (computedFrameHash !== declaredFrameHash) {
        return {
          valid: false,
          capsuleId: fCapsuleId,
          label: '',
          createdAt: '',
          declaredSha256: '',
          computedSha256: '',
          snapshots: [],
          frameCountVerified,
          error: `Frame ${idx}/${total} failed hash integrity check (expected ${declaredFrameHash}, got ${computedFrameHash}).`,
        };
      }
      parsedFrames.set(idx, { total, chunk });
      frameCountVerified += 1;
    }

    if (expectedTotal === 0 || parsedFrames.size < expectedTotal) {
      return {
        valid: false,
        capsuleId,
        label: '',
        createdAt: '',
        declaredSha256: '',
        computedSha256: '',
        snapshots: [],
        frameCountVerified,
        error: `Incomplete QR frame sequence: received ${parsedFrames.size} of ${expectedTotal || '?'} frames.`,
      };
    }

    let assembled = '';
    for (let i = 1; i <= expectedTotal; i++) {
      assembled += parsedFrames.get(i)?.chunk || '';
    }
    dataUrl = assembled;
  }

  const prefix = 'data:application/vnd.gaia-capsule;utf8,';
  if (!dataUrl.startsWith(prefix)) {
    return {
      valid: false,
      capsuleId: '',
      label: '',
      createdAt: '',
      declaredSha256: '',
      computedSha256: '',
      snapshots: [],
      frameCountVerified,
      error: 'Input does not start with data:application/vnd.gaia-capsule;utf8, or GAIA— QR frames.',
    };
  }

  const body = dataUrl.slice(prefix.length);
  const segments = body.split(EM_DASH);
  if (segments.length < 5) {
    return {
      valid: false,
      capsuleId: '',
      label: '',
      createdAt: '',
      declaredSha256: '',
      computedSha256: '',
      snapshots: [],
      frameCountVerified,
      error: 'Em-dash capsule is missing required attestation segments.',
    };
  }

  const capsuleId = segments[0];
  const createdAt = segments[1];
  const declaredSha256 = segments[2];
  const encodedPayload = segments[segments.length - 1];

  try {
    const manifestJson = fromBase64Url(encodedPayload);
    const computedSha256 = await sha256Hex(manifestJson);
    const parsed = JSON.parse(manifestJson) as {
      label?: string;
      createdAt?: string;
      refs?: CapsuleSnapshotRef[];
    };
    const valid = computedSha256 === declaredSha256;
    return {
      valid,
      capsuleId,
      label: parsed.label || 'Time Capsule',
      createdAt: parsed.createdAt || createdAt,
      declaredSha256,
      computedSha256,
      snapshots: Array.isArray(parsed.refs) ? parsed.refs : [],
      frameCountVerified: frameCountVerified || 1,
      ...(valid
        ? {}
        : {
            error:
              'SHA-256 attestation mismatch — capsule payload was altered or corrupted.',
          }),
    };
  } catch (err) {
    return {
      valid: false,
      capsuleId,
      label: '',
      createdAt,
      declaredSha256,
      computedSha256: '',
      snapshots: [],
      frameCountVerified,
      error: err instanceof Error ? err.message : 'Failed to decode base64url time capsule payload.',
    };
  }
}

export function loadLocalArchiveCache(): TabMemorySnapshot[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TabMemorySnapshot[];
    return Array.isArray(parsed) ? parsed.slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function saveLocalArchiveCache(snapshots: TabMemorySnapshot[]): void {
  try {
    // Keep cache compact (max 16 snapshots, trimmed HTML) so localStorage stays well under quota
    const compact = snapshots.slice(0, 16).map((s) => ({
      ...s,
      htmlSnapshot: s.htmlSnapshot.slice(0, 12000),
      mhtmlContent: s.mhtmlContent.slice(0, 18000),
    }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors
  }
}

export function openBfcacheArchiveChannel(
  onSnapshot?: (snapshot: TabMemorySnapshot) => void
): {
  broadcastSnapshot: (snapshot: TabMemorySnapshot) => void;
  close: () => void;
} {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return {
      broadcastSnapshot: () => undefined,
      close: () => undefined,
    };
  }
  const bc = new BroadcastChannel(BFCACHE_ARCHIVE_CHANNEL);
  if (onSnapshot) {
    bc.onmessage = (event: MessageEvent) => {
      const msg = event.data as { type?: string; snapshot?: TabMemorySnapshot } | null;
      if (msg?.type === 'GAIA_BFCACHE_SNAPSHOT' && msg.snapshot?.id && msg.snapshot?.sha256) {
        onSnapshot({
          ...msg.snapshot,
          captureMethod: 'cross_tab_broadcast',
        });
      }
    };
  }
  return {
    broadcastSnapshot: (snapshot: TabMemorySnapshot) => {
      try {
        bc.postMessage({ type: 'GAIA_BFCACHE_SNAPSHOT', snapshot });
      } catch {
        // Ignore teardown errors
      }
    },
    close: () => {
      try {
        bc.close();
      } catch {
        // Ignore
      }
    },
  };
}

/**
 * Generates an installable Chrome Manifest V3 Companion Extension ZIP using official
 * `chrome.pageCapture.saveAsMHTML` so Chrome can serialize any external website tab to MHTML.
 */
export async function buildChromeMhtmlExtensionZip(appOrigin: string): Promise<Blob> {
  const zip = new JSZip();
  const cleanOrigin = appOrigin.replace(/\/+$/, '');

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        manifest_version: 3,
        name: 'Gaia Nexus MHTML Tab Bridge',
        version: '1.0.0',
        description:
          'Captures the active Chrome tab via chrome.pageCapture.saveAsMHTML and downloads or copies an MHTML snapshot for Gaia Nexus Studio.',
        permissions: ['activeTab', 'pageCapture', 'downloads'],
        action: {
          default_title: 'Capture Tab as MHTML for Gaia Nexus',
        },
        background: {
          service_worker: 'background.js',
        },
      },
      null,
      2
    )
  );

  zip.file(
    'background.js',
    `chrome.action.onClicked.addListener((tab) => {
  if (!tab || !tab.id) return;
  chrome.pageCapture.saveAsMHTML({ tabId: tab.id }, async (blob) => {
    if (chrome.runtime.lastError || !blob) {
      console.error('MHTML capture failed:', chrome.runtime.lastError);
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      const slug = (tab.title || 'tab').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
      chrome.downloads.download({
        url: reader.result,
        filename: 'gaia-mhtml/' + slug + '-' + Date.now() + '.mhtml',
        saveAs: false
      });
    };
    reader.readAsDataURL(blob);
  });
});
`
  );

  zip.file(
    'README.md',
    `# Gaia Nexus MHTML Tab Bridge (Chrome MV3 Extension)\n\n1. Unzip this folder.\n2. Open \`chrome://extensions\` and enable **Developer mode**.\n3. Click **Load unpacked** and select this folder.\n4. Click the extension icon on any Chrome tab to capture true RFC 2557 MHTML via \`chrome.pageCapture.saveAsMHTML\`, then import the \`.mhtml\` file into ${cleanOrigin}.\n`
  );

  return zip.generateAsync({ type: 'blob' });
}
