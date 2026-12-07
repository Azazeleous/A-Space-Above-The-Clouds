import { getFirebaseIdToken } from './googleAuth';

export interface GroundingSourceItem {
  title: string;
  uri: string;
  sourceType?: 'web' | 'maps';
}

export interface OpenSourceRepoItem {
  fullName: string;
  description: string;
  htmlUrl: string;
  archiveZipUrl: string;
  defaultBranch: string;
  stars: number;
  language: string;
}

export interface SeededRouteMeta {
  seed: number;
  modelUsed: string;
  routeTier: string;
  intent: string;
  retries: number;
  fallbackTriggered: boolean;
  notice?: string;
  groundingSources?: GroundingSourceItem[];
  openSourceRepos?: OpenSourceRepoItem[];
}

/**
 * Deterministic 31-bit FNV-1a seed derivation so every AI fetch carries a stable seed
 * across retries and deduplicated single-flight requests.
 */
export function deriveRequestSeed(input: unknown): number {
  const str = typeof input === 'string' ? input : JSON.stringify(input ?? 'nexus');
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483647 || 1;
}

const inFlightRequests = new Map<string, Promise<unknown>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface SeededPostOptions {
  seed?: number;
  maxRetries?: number;
  requireFirebaseAuth?: boolean;
  dedupe?: boolean;
}

/**
 * Unified frontend seeded fetch wrapper:
 * - Derives deterministic `seed` and forwards it in both `X-Nexus-Seed` header and JSON body
 * - Coalesces identical concurrent requests (single-flight) to prevent burst 429s
 * - Retries 429 / 503 with exponential backoff honoring `Retry-After`
 */
export async function seededPostJson<T = Record<string, unknown>>(
  url: string,
  payload: Record<string, unknown>,
  options: SeededPostOptions = {}
): Promise<T> {
  const seed = options.seed ?? deriveRequestSeed({ url, payload });
  const maxRetries = options.maxRetries ?? 2;
  const dedupeKey = `${url}:${seed}`;

  if (options.dedupe !== false && inFlightRequests.has(dedupeKey)) {
    return inFlightRequests.get(dedupeKey) as Promise<T>;
  }

  const execute = async (): Promise<T> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Nexus-Seed': String(seed),
    };

    if (options.requireFirebaseAuth) {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        throw new Error('Sign in with Google first to access this authenticated bridge endpoint.');
      }
      headers.Authorization = `Bearer ${idToken}`;
    }

    const bodyJson = JSON.stringify({ ...payload, seed });

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: bodyJson,
      });

      const data = (await res.json().catch(() => ({}))) as T & { error?: string };

      if (res.ok) {
        return data;
      }

      const isRetryable = res.status === 429 || res.status === 503;
      if (!isRetryable || attempt === maxRetries) {
        throw new Error(
          data.error ||
            (res.status === 429
              ? `Rate limit (429) reached for seed ${seed}. Please wait a moment and try again.`
              : `Request failed with HTTP ${res.status}.`)
        );
      }

      const retryAfterHeader = res.headers.get('Retry-After');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs = Number.isFinite(retryAfterSec)
        ? Math.min(Math.max(retryAfterSec * 1000, 400), 5000)
        : Math.min(800 * Math.pow(2, attempt) + Math.floor(Math.random() * 250), 4000);

      await sleep(delayMs);
    }

    throw new Error('Request failed after retries.');
  };

  const promise = execute().finally(() => {
    inFlightRequests.delete(dedupeKey);
  });

  if (options.dedupe !== false) {
    inFlightRequests.set(dedupeKey, promise);
  }
  return promise;
}

export async function authFetchJson<T = Record<string, unknown>>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const idToken = await getFirebaseIdToken();
  if (!idToken) {
    throw new Error('Sign in with Google first to access this feature.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}.`);
  }
  return data;
}
