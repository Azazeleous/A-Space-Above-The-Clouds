import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';

export type KeyCycleStrategy = 'failover_sticky' | 'round_robin' | 'least_used';

interface InternalKeySlot {
  slotId: string;
  envSource: string;
  keyValue: string;
  fingerprint: string;
  requests: number;
  rateLimitHits: number;
  lastUsedAt: string | null;
  cooldownUntilMs: number;
  lastError: string | null;
  clients: Map<string, GoogleGenAI>;
}

export interface KeySlotPublicStatus {
  slotId: string;
  envSource: string;
  fingerprint: string;
  status: 'active' | 'ready' | 'cooldown';
  cooldownSecondsRemaining: number;
  requests: number;
  rateLimitHits: number;
  lastUsedAt: string | null;
  lastError: string | null;
}

export interface KeyRotationEvent {
  timestamp: string;
  fromSlotId: string | null;
  toSlotId: string;
  reason: string;
}

export interface KeyPoolStatusSnapshot {
  configuredSlots: number;
  healthySlots: number;
  activeSlotId: string | null;
  strategy: KeyCycleStrategy;
  totalRotations: number;
  slots: KeySlotPublicStatus[];
  recentRotations: KeyRotationEvent[];
  storageNotice: string;
}

export interface KeySlotSelection {
  slotId: string;
  envSource: string;
  fingerprint: string;
  rotatedDuringCall: boolean;
}

const DEFAULT_HEADERS = {
  'User-Agent': 'aistudio-build',
};

const COOLDOWN_MS = 60_000;

export function sanitizeSecretError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  return raw
    .replace(/AIza[0-9A-Za-z\-_]{12,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z\-_]{12,}/g, '[REDACTED_KEY]')
    .replace(/ya29\.[0-9A-Za-z\-_.]{12,}/g, '[REDACTED_TOKEN]');
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = sanitizeSecretError(err).toLowerCase();
  const status =
    (err as { status?: number; statusCode?: number; code?: number })?.status ??
    (err as { statusCode?: number })?.statusCode ??
    (err as { code?: number })?.code;
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  );
}

class ServerGeminiKeyPool {
  private slots: InternalKeySlot[] = [];
  private activeIndex = 0;
  private strategy: KeyCycleStrategy = 'failover_sticky';
  private totalRotations = 0;
  private recentRotations: KeyRotationEvent[] = [];
  private lastEnvHash = '';

  private loadSlotsFromEnv(): void {
    const candidates: Array<{ envSource: string; keyValue: string }> = [];

    const primary = process.env.GEMINI_API_KEY?.trim();
    if (primary && primary !== 'MY_GEMINI_API_KEY') {
      candidates.push({ envSource: 'GEMINI_API_KEY', keyValue: primary });
    }

    const poolRaw = process.env.GEMINI_API_KEY_POOL?.trim();
    if (poolRaw) {
      const parts = poolRaw
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 12 && s !== 'MY_GEMINI_API_KEY');
      parts.forEach((keyValue, idx) => {
        candidates.push({ envSource: `GEMINI_API_KEY_POOL[${idx + 1}]`, keyValue });
      });
    }

    for (let i = 2; i <= 8; i += 1) {
      const envName = `GEMINI_API_KEY_${i}`;
      const val = process.env[envName]?.trim();
      if (val && val !== 'MY_GEMINI_API_KEY') {
        candidates.push({ envSource: envName, keyValue: val });
      }
    }

    // Deduplicate by key value
    const unique: Array<{ envSource: string; keyValue: string }> = [];
    const seen = new Set<string>();
    for (const c of candidates) {
      if (!seen.has(c.keyValue)) {
        seen.add(c.keyValue);
        unique.push(c);
      }
    }

    const envHash = crypto
      .createHash('sha256')
      .update(unique.map((u) => `${u.envSource}:${u.keyValue}`).join('|'))
      .digest('hex');

    if (envHash === this.lastEnvHash && this.slots.length === unique.length) {
      return;
    }

    this.lastEnvHash = envHash;
    const prevByFingerprint = new Map(this.slots.map((s) => [s.fingerprint, s]));

    this.slots = unique.map((item, idx) => {
      const fingerprint = `sha256:${crypto
        .createHash('sha256')
        .update(item.keyValue)
        .digest('hex')
        .slice(0, 10)}`;
      const existing = prevByFingerprint.get(fingerprint);
      return {
        slotId: `slot-${idx + 1}`,
        envSource: item.envSource,
        keyValue: item.keyValue,
        fingerprint,
        requests: existing?.requests ?? 0,
        rateLimitHits: existing?.rateLimitHits ?? 0,
        lastUsedAt: existing?.lastUsedAt ?? null,
        cooldownUntilMs: existing?.cooldownUntilMs ?? 0,
        lastError: existing?.lastError ?? null,
        clients: existing?.clients ?? new Map<string, GoogleGenAI>(),
      };
    });

    if (this.activeIndex >= this.slots.length) {
      this.activeIndex = 0;
    }
  }

  private getClientForSlot(slot: InternalKeySlot, apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
    const cacheKey = apiVersion || 'default';
    let client = slot.clients.get(cacheKey);
    if (!client) {
      client = new GoogleGenAI({
        apiKey: slot.keyValue,
        ...(apiVersion ? { apiVersion } : {}),
        httpOptions: { headers: DEFAULT_HEADERS },
      });
      slot.clients.set(cacheKey, client);
    }
    return client;
  }

  private recordRotation(fromSlotId: string | null, toSlotId: string, reason: string): void {
    this.totalRotations += 1;
    this.recentRotations.unshift({
      timestamp: new Date().toISOString(),
      fromSlotId,
      toSlotId,
      reason: reason.slice(0, 160),
    });
    if (this.recentRotations.length > 25) {
      this.recentRotations.length = 25;
    }
  }

  private selectCandidateOrder(forceRotate = false): InternalKeySlot[] {
    this.loadSlotsFromEnv();
    if (this.slots.length === 0) {
      throw new Error(
        'No Gemini API key is configured on the server. Configure GEMINI_API_KEY (and optional GEMINI_API_KEY_2 / GEMINI_API_KEY_POOL) in Settings -> Secrets.'
      );
    }

    const now = Date.now();
    const prevSlot = this.slots[this.activeIndex] ?? null;

    if (this.slots.length > 1) {
      if (forceRotate || this.strategy === 'round_robin') {
        const nextIdx = (this.activeIndex + 1) % this.slots.length;
        if (nextIdx !== this.activeIndex) {
          this.activeIndex = nextIdx;
          this.recordRotation(
            prevSlot?.slotId ?? null,
            this.slots[nextIdx].slotId,
            forceRotate ? 'Internal model / operator slot rotation' : 'Round-robin cycle'
          );
        }
      } else if (this.strategy === 'least_used') {
        let bestIdx = this.activeIndex;
        let minReqs = Number.POSITIVE_INFINITY;
        this.slots.forEach((slot, idx) => {
          if (slot.cooldownUntilMs <= now && slot.requests < minReqs) {
            minReqs = slot.requests;
            bestIdx = idx;
          }
        });
        if (bestIdx !== this.activeIndex) {
          this.activeIndex = bestIdx;
          this.recordRotation(
            prevSlot?.slotId ?? null,
            this.slots[bestIdx].slotId,
            'Least-used slot selection'
          );
        }
      }
    }

    const ordered: InternalKeySlot[] = [];
    for (let offset = 0; offset < this.slots.length; offset += 1) {
      ordered.push(this.slots[(this.activeIndex + offset) % this.slots.length]);
    }

    const healthy = ordered.filter((s) => s.cooldownUntilMs <= now);
    const cooling = ordered
      .filter((s) => s.cooldownUntilMs > now)
      .sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);

    return [...healthy, ...cooling];
  }

  public setStrategy(strategy: KeyCycleStrategy): KeyPoolStatusSnapshot {
    this.loadSlotsFromEnv();
    this.strategy = strategy;
    return this.getStatusSnapshot();
  }

  public rotateSlot(reason: string): KeyPoolStatusSnapshot {
    this.loadSlotsFromEnv();
    if (this.slots.length === 0) {
      return this.getStatusSnapshot();
    }
    const prevSlot = this.slots[this.activeIndex];
    const nextIdx = (this.activeIndex + 1) % this.slots.length;
    this.activeIndex = nextIdx;
    this.recordRotation(prevSlot?.slotId ?? null, this.slots[nextIdx].slotId, reason);
    return this.getStatusSnapshot();
  }

  public getStatusSnapshot(): KeyPoolStatusSnapshot {
    this.loadSlotsFromEnv();
    const now = Date.now();
    const activeSlot = this.slots[this.activeIndex] ?? null;

    const slots: KeySlotPublicStatus[] = this.slots.map((s, idx) => {
      const remaining = Math.max(0, Math.ceil((s.cooldownUntilMs - now) / 1000));
      const status: KeySlotPublicStatus['status'] =
        remaining > 0 ? 'cooldown' : idx === this.activeIndex ? 'active' : 'ready';
      return {
        slotId: s.slotId,
        envSource: s.envSource,
        fingerprint: s.fingerprint,
        status,
        cooldownSecondsRemaining: remaining,
        requests: s.requests,
        rateLimitHits: s.rateLimitHits,
        lastUsedAt: s.lastUsedAt,
        lastError: s.lastError,
      };
    });

    return {
      configuredSlots: slots.length,
      healthySlots: slots.filter((s) => s.status !== 'cooldown').length,
      activeSlotId: activeSlot?.slotId ?? null,
      strategy: this.strategy,
      totalRotations: this.totalRotations,
      slots,
      recentRotations: this.recentRotations.slice(0, 12),
      storageNotice:
        'All API keys remain strictly inside server-side environment secrets (GEMINI_API_KEY, GEMINI_API_KEY_2..8, GEMINI_API_KEY_POOL) and are never sent to the browser.',
    };
  }

  public async executeWithKeyPool<T>(
    operation: (client: GoogleGenAI, slotMeta: KeySlotSelection) => Promise<T>,
    options?: { apiVersion?: 'v1' | 'v1beta'; forceRotate?: boolean }
  ): Promise<{ result: T; slot: KeySlotSelection }> {
    const candidates = this.selectCandidateOrder(Boolean(options?.forceRotate));
    let lastError: unknown = null;
    let rotatedDuringCall = Boolean(options?.forceRotate);

    for (let i = 0; i < candidates.length; i += 1) {
      const slot = candidates[i];
      const client = this.getClientForSlot(slot, options?.apiVersion);
      slot.requests += 1;
      slot.lastUsedAt = new Date().toISOString();

      try {
        const result = await operation(client, {
          slotId: slot.slotId,
          envSource: slot.envSource,
          fingerprint: slot.fingerprint,
          rotatedDuringCall,
        });
        slot.lastError = null;
        slot.cooldownUntilMs = 0;
        const resolvedIdx = this.slots.findIndex((s) => s.slotId === slot.slotId);
        if (resolvedIdx >= 0) {
          this.activeIndex = resolvedIdx;
        }
        return {
          result,
          slot: {
            slotId: slot.slotId,
            envSource: slot.envSource,
            fingerprint: slot.fingerprint,
            rotatedDuringCall,
          },
        };
      } catch (err) {
        lastError = err;
        const cleanMsg = sanitizeSecretError(err);
        slot.lastError = cleanMsg.slice(0, 180);

        if (isQuotaOrRateLimitError(err)) {
          slot.rateLimitHits += 1;
          slot.cooldownUntilMs = Date.now() + COOLDOWN_MS;
          const nextCandidate = candidates[i + 1];
          if (nextCandidate) {
            rotatedDuringCall = true;
            this.recordRotation(
              slot.slotId,
              nextCandidate.slotId,
              'Auto-failover on 429 rate limit / quota exhaustion'
            );
            continue;
          }
        }
        // For non-rate-limit errors, do not cycle unnecessarily; rethrow cleanly
        const sanitizedErr = new Error(cleanMsg);
        (sanitizedErr as Error & { statusCode?: number }).statusCode =
          (err as { statusCode?: number; status?: number })?.statusCode ??
          (err as { status?: number })?.status ??
          500;
        throw sanitizedErr;
      }
    }

    const finalMsg = sanitizeSecretError(lastError);
    const errOut = new Error(finalMsg || 'All server key pool slots exhausted.');
    (errOut as Error & { statusCode?: number }).statusCode = isQuotaOrRateLimitError(lastError)
      ? 429
      : 500;
    throw errOut;
  }
}

export const geminiKeyPool = new ServerGeminiKeyPool();
