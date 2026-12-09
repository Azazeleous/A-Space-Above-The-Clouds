// Reversed-input Seq2Seq LSTM semantic vector encoder + silent drift & BroadcastChannel("zenith") bridge
// Grounded in Sutskever, Vinyals & Le (2014) reversed source-sequence encoding for fixed-dimensional semantic representations.

export interface Seq2SeqEncodingResult {
  sourceTokens: string[];
  reversedTokens: string[];
  vector: number[];
  hiddenNorm: number;
  cellNorm: number;
  beamScoreEstimate: number;
}

export interface ZenithSilentDriftResult {
  type: 'ZENITH_SILENT_DRIFT';
  source: string;
  drift: number;
  cumulativeDrift: number;
  cosineSimilarity: number;
  reversedPreview: string[];
  vectorPreview: number[];
  digestHex: string;
  timestamp: string;
}

export const ZENITH_CHANNEL_NAME = 'zenith';

export const SEQ2SEQ_DEFAULT_CORPUS = [
  'sequence of words representing the answer domain-independent method mapping sequences to sequences',
  'long short-term memory encoder reads input sequence in reverse order into fixed-dimensional vector representation',
  'second lstm recurrent language model extracts output sequence conditioned on semantic thought vector via beam search',
  'reversing source sentence words introduces short term dependencies simplifying optimization on long sentences',
  'sentences with similar meanings cluster closely inside fixed-dimensional semantic vector space',
];

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function deterministicHash(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function tokenEmbedding(token: string, dims: number): number[] {
  const vec = new Array<number>(dims);
  let normSq = 0;
  for (let d = 0; d < dims; d++) {
    const h = deterministicHash(`${token}#${d}`, 2166136261 + d * 2654435761);
    const val = ((h % 20001) / 10000) - 1;
    vec[d] = val;
    normSq += val * val;
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
  for (let d = 0; d < dims; d++) {
    vec[d] *= invNorm;
  }
  return vec;
}

/**
 * Encodes a variable-length input sequence in REVERSE order through a deterministic
 * LSTM gated recurrent cell (input, forget, output, candidate gates) into a
 * unit-normalized fixed-dimensional semantic vector.
 */
export function encodeReversedSeq2SeqVector(
  inputText: string,
  dims = 16
): Seq2SeqEncodingResult {
  const sourceTokens = inputText
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 128);

  const effectiveTokens = sourceTokens.length > 0 ? sourceTokens : ['<eos>'];
  // Key Sutskever et al. (2014) optimization: reverse source tokens before encoding
  const reversedTokens = [...effectiveTokens].reverse();

  const h = new Array<number>(dims).fill(0);
  const c = new Array<number>(dims).fill(0);

  for (let t = 0; t < reversedTokens.length; t++) {
    const x = tokenEmbedding(reversedTokens[t], dims);
    const posBias = (t + 1) / reversedTokens.length;
    for (let d = 0; d < dims; d++) {
      const prevH = h[d];
      const neighborH = h[(d + 1) % dims];
      const xVal = x[d];

      const iGate = sigmoid(1.35 * xVal + 0.65 * prevH - 0.25 * neighborH + 0.1 * posBias);
      const fGate = sigmoid(0.85 * xVal + 1.15 * prevH + 0.25);
      const oGate = sigmoid(1.1 * xVal + 0.75 * prevH + 0.15 * neighborH);
      const gCand = Math.tanh(1.4 * xVal + 0.6 * prevH - 0.3 * neighborH);

      c[d] = fGate * c[d] + iGate * gCand;
      h[d] = oGate * Math.tanh(c[d]);
    }
  }

  let hNormSq = 0;
  let cNormSq = 0;
  for (let d = 0; d < dims; d++) {
    hNormSq += h[d] * h[d];
    cNormSq += c[d] * c[d];
  }
  const hiddenNorm = Math.sqrt(hNormSq);
  const cellNorm = Math.sqrt(cNormSq);
  const normalized = hiddenNorm > 0 ? h.map((v) => Number((v / hiddenNorm).toFixed(5))) : h;

  // Deterministic beam alignment coherence metric (0..1)
  const beamScoreEstimate = Number(
    Math.min(0.99, Math.max(0.35, 0.55 + Math.tanh(hiddenNorm * 0.45) * 0.4)).toFixed(4)
  );

  return {
    sourceTokens: effectiveTokens,
    reversedTokens,
    vector: normalized,
    hiddenNorm: Number(hiddenNorm.toFixed(4)),
    cellNorm: Number(cellNorm.toFixed(4)),
    beamScoreEstimate,
  };
}

export function cosineSimilarityVectors(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

async function sha256HexShort(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf))
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return deterministicHash(text).toString(16).padStart(8, '0');
}

export class ZenithSilentDriftEngine {
  private prevVector: number[] | null = null;
  private cumulativeDrift = 0;
  private tickCount = 0;

  async runSilent(
    sequenceText?: string,
    source = 'nexus-three-arena'
  ): Promise<ZenithSilentDriftResult> {
    const corpusIdx = this.tickCount % SEQ2SEQ_DEFAULT_CORPUS.length;
    this.tickCount += 1;
    const text =
      sequenceText && sequenceText.trim().length > 0
        ? sequenceText.trim()
        : SEQ2SEQ_DEFAULT_CORPUS[corpusIdx];

    const encoded = encodeReversedSeq2SeqVector(text, 16);
    const similarity = this.prevVector
      ? cosineSimilarityVectors(this.prevVector, encoded.vector)
      : 0.92;
    this.prevVector = encoded.vector;

    // Angular semantic drift (radians) bounded cleanly for smooth 3D mesh.rotation.z accumulation
    const rawDelta = Math.max(0.015, Math.min(0.42, (1 - similarity) * 0.45 + 0.035));
    const signedDrift = Number(
      ((this.tickCount % 2 === 0 ? 1 : -0.65) * rawDelta).toFixed(4)
    );
    this.cumulativeDrift = Number((this.cumulativeDrift + signedDrift).toFixed(4));

    const digestHex = await sha256HexShort(
      `${text}|${encoded.vector.slice(0, 6).join(',')}|${this.tickCount}`
    );

    return {
      type: 'ZENITH_SILENT_DRIFT',
      source,
      drift: signedDrift,
      cumulativeDrift: this.cumulativeDrift,
      cosineSimilarity: Number(similarity.toFixed(4)),
      reversedPreview: encoded.reversedTokens.slice(0, 8),
      vectorPreview: encoded.vector.slice(0, 6),
      digestHex,
      timestamp: new Date().toISOString(),
    };
  }
}

export function openZenithBroadcastChannel(
  onMessage?: (msg: ZenithSilentDriftResult) => void
): {
  postResult: (result: ZenithSilentDriftResult) => void;
  close: () => void;
} {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return {
      postResult: () => undefined,
      close: () => undefined,
    };
  }

  const bc = new BroadcastChannel(ZENITH_CHANNEL_NAME);
  if (onMessage) {
    bc.onmessage = (event: MessageEvent) => {
      const payload = event.data as Partial<ZenithSilentDriftResult> | null;
      if (
        payload &&
        payload.type === 'ZENITH_SILENT_DRIFT' &&
        typeof payload.drift === 'number' &&
        Number.isFinite(payload.drift)
      ) {
        onMessage(payload as ZenithSilentDriftResult);
      }
    };
  }

  return {
    postResult: (result: ZenithSilentDriftResult) => {
      try {
        bc.postMessage(result);
      } catch {
        // Ignore closed channel errors during teardown
      }
    },
    close: () => {
      try {
        bc.close();
      } catch {
        // Ignore double-close
      }
    },
  };
}
