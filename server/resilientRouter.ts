import crypto from 'crypto';
import { GoogleGenAI, GenerateContentResponse } from '@google/genai';

export const PRIMARY_GEMINI_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const ALLOWED_CHAT_MODELS = new Set([
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
]);

export type RoutingIntent =
  | 'maps_earth'
  | 'paid_service'
  | 'code_notebook'
  | 'docs_workspace'
  | 'media_3d'
  | 'help_search'
  | 'general';

export type SpecialistLane =
  | 'auto'
  | 'workspace'
  | 'enclave_ide'
  | 'geo_home'
  | 'voice_voip';

const SPECIALIST_DIRECTIVES: Record<SpecialistLane, string> = {
  auto: '',
  workspace:
    'Specialist Lane [Google Workspace & Multi-Cloud]: Focus strictly on Google Drive, Docs, Sheets, Slides, Gmail, Calendar, Tasks, People, Forms, Meet, Chat, and read-only multi-cloud organization (OneDrive, Box, WebDAV/S3). Always confirm before suggesting mutations and never print OAuth tokens.',
  enclave_ide:
    'Specialist Lane [Cloud Enclave & IDE]: Focus strictly on Drive-backed scripts, Python/Pyodide Colab execution, Crostini/Jetson virtual shell workflows, Tailscale companion relay configs, DoH DNS rules, and GitHub/xjterm plugin automation. Never recommend unsafe host shell escapes.',
  geo_home:
    'Specialist Lane [Geolocation, Maps & Smart Home]: Focus strictly on Google Maps grounding, browser geolocation, Web Bluetooth (BLE) device discovery, Wireless ADB UUID pairing, and Google Home / Smart Device HTTPS webhook automations.',
  voice_voip:
    'Specialist Lane [WebRTC P2P & Live Voice]: Focus strictly on WebRTC STUN/TURN peer streaming, remote screen sharing, VoIP audio routing, IRC-style channel coordination, and Gemini Live real-time voice sessions.',
};

export interface GroundingLink {
  title: string;
  uri: string;
  sourceType: 'web' | 'maps';
}

export interface OpenSourceRepoHit {
  fullName: string;
  description: string;
  htmlUrl: string;
  archiveZipUrl: string;
  defaultBranch: string;
  stars: number;
  language: string;
}

export interface ResilientCallMeta {
  seed: number;
  modelUsed: string;
  routeTier:
    | 'gemini-primary'
    | 'gemini-maps-grounding'
    | 'gemini-search-grounding'
    | 'gemini-search-opensource-fallback'
    | 'gemini-lite-fallback'
    | 'ollama-fallback'
    | 'openai-compat-fallback';
  intent: RoutingIntent;
  specialist?: SpecialistLane;
  retries: number;
  fallbackTriggered: boolean;
  notice?: string;
  groundingSources: GroundingLink[];
  openSourceRepos: OpenSourceRepoHit[];
}

export function deriveSeed(input: unknown, explicitSeed?: number | string): number {
  if (typeof explicitSeed === 'number' && Number.isFinite(explicitSeed)) {
    return Math.abs(Math.trunc(explicitSeed)) % 2147483647 || 1;
  }
  if (typeof explicitSeed === 'string' && explicitSeed.trim()) {
    const parsed = Number(explicitSeed);
    if (Number.isFinite(parsed)) {
      return Math.abs(Math.trunc(parsed)) % 2147483647 || 1;
    }
    const digest = crypto.createHash('sha256').update(explicitSeed.trim()).digest();
    return (digest.readUInt32BE(0) & 0x7fffffff) || 1;
  }
  const serialized =
    typeof input === 'string' ? input : JSON.stringify(input ?? 'nexus-seed');
  const digest = crypto.createHash('sha256').update(serialized).digest();
  return (digest.readUInt32BE(0) & 0x7fffffff) || 1;
}

export function isRateLimitOrTransientError(err: unknown): {
  retryable: boolean;
  isQuota429: boolean;
  retryAfterMs: number | null;
  message: string;
} {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : JSON.stringify(err ?? '');
  const status =
    (err as { status?: number; code?: number; error?: { code?: number } })?.status ??
    (err as { code?: number })?.code ??
    (err as { error?: { code?: number } })?.error?.code;

  const lower = message.toLowerCase();
  const isQuota429 =
    status === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests');

  const isTransient5xx =
    status === 503 ||
    status === 500 ||
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('deadline exceeded');

  let retryAfterMs: number | null = null;
  const retryMatch = message.match(/retry[- ]?after["':\s]+(\d+(?:\.\d+)?)\s*(s|ms)?/i);
  if (retryMatch) {
    const val = Number(retryMatch[1]);
    if (Number.isFinite(val)) {
      retryAfterMs = retryMatch[2]?.toLowerCase() === 'ms' ? val : val * 1000;
      retryAfterMs = Math.min(Math.max(retryAfterMs, 300), 6000);
    }
  }

  return {
    retryable: isQuota429 || isTransient5xx,
    isQuota429,
    retryAfterMs,
    message,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function extractGroundingSources(response: GenerateContentResponse): GroundingLink[] {
  const rawChunks =
    response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const links: GroundingLink[] = [];

  for (const chunk of rawChunks) {
    const web = (chunk as { web?: { uri?: string; title?: string } }).web;
    if (web?.uri && !seen.has(web.uri)) {
      seen.add(web.uri);
      links.push({
        title: web.title || web.uri,
        uri: web.uri,
        sourceType: 'web',
      });
    }
    const maps = (chunk as { maps?: { uri?: string; title?: string } }).maps;
    if (maps?.uri && !seen.has(maps.uri)) {
      seen.add(maps.uri);
      links.push({
        title: maps.title || maps.uri,
        uri: maps.uri,
        sourceType: 'maps',
      });
    }
  }
  return links;
}

export function detectRoutingIntent(
  text: string,
  hints?: { forceMapsCheck?: boolean; useGoogleSearch?: boolean }
): RoutingIntent {
  if (hints?.forceMapsCheck) return 'maps_earth';
  const q = text.toLowerCase();

  if (
    /\b(google earth|earth engine|google maps|satellite imagery|coordinates|lat\/?lng|latitude|longitude|geospatial|geojson|street view|nearby|directions|terrain map|topographic|gis)\b/.test(
      q
    )
  ) {
    return 'maps_earth';
  }

  if (
    /\b(paid api|paid tier|requires an api key|enterprise api|billing required|paid service|proprietary api|subscription api|jules|antigravity|gemini cli|open[- ]?source fork|github repo|source binary)\b/.test(
      q
    )
  ) {
    return 'paid_service';
  }

  if (
    /\b(colab|ipynb|jupyter|anaconda|conda|python|compile|notebook|code runner|script|repository|git)\b/.test(
      q
    )
  ) {
    return 'code_notebook';
  }

  if (
    /\b(google drive|google docs|workspace|irdatabase|provenance|forensic|audit|sovereign link|zenith|enclave)\b/.test(
      q
    )
  ) {
    return 'docs_workspace';
  }

  if (/\b(3d|webgl|three\.?js|hamiltonian|ff-ee|fourier|euler|canvas|audio|video)\b/.test(q)) {
    return 'media_3d';
  }

  if (
    hints?.useGoogleSearch ||
    /\b(google help|documentation|latest|current|search|news|how do i|what is the latest)\b/.test(q)
  ) {
    return 'help_search';
  }

  return 'general';
}

export async function searchOpenSourceGitHubRepos(
  rawQuery: string,
  maxResults = 4
): Promise<OpenSourceRepoHit[]> {
  // Build clean search keywords from user query
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'what',
    'where', 'when', 'how', 'can', 'you', 'please', 'find', 'show', 'give', 'need',
    'using', 'data', 'paid', 'service', 'api', 'key', 'requires', 'google',
  ]);
  const tokens = rawQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !stopWords.has(t))
    .slice(0, 6);

  const searchQuery =
    tokens.length > 0 ? tokens.join(' ') : 'geospatial open-source dataset tools';

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
      searchQuery
    )}&sort=stars&order=desc&per_page=${Math.min(Math.max(maxResults, 1), 6)}`;

    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'nexus-studio-open-source-router',
      },
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        full_name?: string;
        description?: string | null;
        html_url?: string;
        default_branch?: string;
        stargazers_count?: number;
        language?: string | null;
      }>;
    };

    return (json.items ?? [])
      .filter((item) => item.full_name && item.html_url)
      .map((item) => {
        const branch = item.default_branch || 'main';
        const fullName = item.full_name!;
        return {
          fullName,
          description: (item.description || 'Open-source repository').slice(0, 180),
          htmlUrl: item.html_url!,
          archiveZipUrl: `https://github.com/${fullName}/archive/refs/heads/${encodeURIComponent(branch)}.zip`,
          defaultBranch: branch,
          stars: item.stargazers_count ?? 0,
          language: item.language || 'Multi',
        };
      });
  } catch {
    return [];
  }
}

async function tryServerConfiguredExternalFallback(
  systemInstruction: string,
  userPrompt: string,
  seed: number
): Promise<{ text: string; routeTier: 'ollama-fallback' | 'openai-compat-fallback'; modelUsed: string } | null> {
  // 1. Optional server-side Ollama instance (configured strictly in server .env)
  const ollamaBase = process.env.OLLAMA_BASE_URL?.trim();
  if (ollamaBase) {
    try {
      const model = process.env.OLLAMA_MODEL?.trim() || 'llama3.2';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(`${ollamaBase.replace(/\/+$/, '')}/api/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          options: { seed },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { message?: { content?: string } };
        if (data.message?.content) {
          return {
            text: data.message.content,
            routeTier: 'ollama-fallback',
            modelUsed: `ollama:${model}`,
          };
        }
      }
    } catch {
      // Fall through to next fallback
    }
  }

  // 2. Optional server-side OpenAI-compatible free/local endpoint (configured strictly in server .env)
  const compatBase = process.env.OPENAI_COMPAT_BASE_URL?.trim();
  if (compatBase) {
    try {
      const model = process.env.OPENAI_COMPAT_MODEL?.trim() || 'gpt-4o-mini';
      const apiKey = process.env.OPENAI_COMPAT_API_KEY?.trim();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(`${compatBase.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          seed,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content;
        if (text) {
          return {
            text,
            routeTier: 'openai-compat-fallback',
            modelUsed: `compat:${model}`,
          };
        }
      }
    } catch {
      // No external fallback available
    }
  }

  return null;
}

export interface ResilientGenerateOptions {
  ai: GoogleGenAI;
  preferredModel?: string;
  contents: unknown;
  config?: Record<string, unknown>;
  seed?: number | string;
  intent?: RoutingIntent;
  allowExternalFallback?: boolean;
  externalFallbackPrompt?: string;
}

export async function callGeminiResilient(options: ResilientGenerateOptions): Promise<{
  response: GenerateContentResponse | null;
  text: string;
  meta: ResilientCallMeta;
}> {
  const {
    ai,
    preferredModel = PRIMARY_GEMINI_MODEL,
    contents,
    config = {},
    intent = 'general',
    allowExternalFallback = false,
    externalFallbackPrompt = '',
  } = options;

  const seed = deriveSeed(contents, options.seed);
  const startModel = ALLOWED_CHAT_MODELS.has(preferredModel)
    ? preferredModel
    : PRIMARY_GEMINI_MODEL;

  const modelChain =
    startModel === PRIMARY_GEMINI_MODEL
      ? [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL]
      : [FALLBACK_GEMINI_MODEL, PRIMARY_GEMINI_MODEL];

  let totalRetries = 0;
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelChain.length; mIdx++) {
    const candidateModel = modelChain[mIdx];
    const isFallbackModel = mIdx > 0;

    // Build safe per-model config (attach deterministic seed; strip googleMaps/googleSearch on lite fallback)
    const runConfig: Record<string, unknown> = {
      ...config,
      seed,
    };

    if (candidateModel === FALLBACK_GEMINI_MODEL && Array.isArray(runConfig.tools)) {
      const filteredTools = (runConfig.tools as Array<Record<string, unknown>>).filter(
        (t) => !('googleMaps' in t) && !('googleSearch' in t)
      );
      if (filteredTools.length > 0) {
        runConfig.tools = filteredTools;
      } else {
        delete runConfig.tools;
        delete runConfig.toolConfig;
      }
    }

    const maxAttempts = isFallbackModel ? 2 : 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidateModel,
          contents: contents as never,
          config: runConfig as never,
        });

        const groundingSources = extractGroundingSources(response);
        const hasMaps = groundingSources.some((g) => g.sourceType === 'maps');
        const hasWeb = groundingSources.some((g) => g.sourceType === 'web');

        const routeTier: ResilientCallMeta['routeTier'] = isFallbackModel
          ? 'gemini-lite-fallback'
          : hasMaps
            ? 'gemini-maps-grounding'
            : hasWeb
              ? 'gemini-search-grounding'
              : 'gemini-primary';

        return {
          response,
          text: response.text ?? '',
          meta: {
            seed,
            modelUsed: candidateModel,
            routeTier,
            intent,
            retries: totalRetries,
            fallbackTriggered: isFallbackModel,
            notice: isFallbackModel
              ? `Primary model reached rate limit; automatically recovered via free-tier ${candidateModel} (seed ${seed}).`
              : undefined,
            groundingSources,
            openSourceRepos: [],
          },
        };
      } catch (err) {
        lastError = err;
        const diag = isRateLimitOrTransientError(err);

        // If seed parameter was rejected by a specific backend variant, retry immediately without seed
        if (
          diag.message.toLowerCase().includes('seed') &&
          'seed' in runConfig &&
          attempt === 0
        ) {
          delete runConfig.seed;
          continue;
        }

        if (!diag.retryable) {
          // Non-rate-limit error on primary: if it was a tool issue, break to fallback model; otherwise rethrow
          if (
            !isFallbackModel &&
            (diag.message.toLowerCase().includes('tool') ||
              diag.message.toLowerCase().includes('grounding'))
          ) {
            break;
          }
          throw err;
        }

        totalRetries += 1;
        if (attempt < maxAttempts - 1) {
          const backoffMs =
            diag.retryAfterMs ?? Math.min(650 * Math.pow(2, attempt) + Math.floor(Math.random() * 250), 4200);
          await sleep(backoffMs);
        } else {
          // Move to next fallback model in chain
          break;
        }
      }
    }
  }

  // Optional server-env comparable fallback (Ollama / OpenAI-compatible) if allowed and configured
  if (allowExternalFallback) {
    const sysInst =
      typeof config.systemInstruction === 'string'
        ? config.systemInstruction
        : 'You are the Nexus Studio Assistant.';
    const ext = await tryServerConfiguredExternalFallback(
      sysInst,
      externalFallbackPrompt || JSON.stringify(contents).slice(0, 6000),
      seed
    );
    if (ext) {
      return {
        response: null,
        text: ext.text,
        meta: {
          seed,
          modelUsed: ext.modelUsed,
          routeTier: ext.routeTier,
          intent,
          retries: totalRetries,
          fallbackTriggered: true,
          notice: `Gemini free-tier quota temporarily exhausted; routed through configured server endpoint (${ext.modelUsed}).`,
          groundingSources: [],
          openSourceRepos: [],
        },
      };
    }
  }

  const finalDiag = isRateLimitOrTransientError(lastError);
  const friendlyErr = new Error(
    finalDiag.isQuota429
      ? `Rate limit (429 RESOURCE_EXHAUSTED) persisted across primary (${PRIMARY_GEMINI_MODEL}) and fallback (${FALLBACK_GEMINI_MODEL}) after ${totalRetries} retries (seed ${seed}). Wait a few seconds and retry, or configure an optional local OLLAMA_BASE_URL in server .env.`
      : finalDiag.message || 'Gemini request failed.'
  );
  (friendlyErr as Error & { statusCode?: number }).statusCode = finalDiag.isQuota429 ? 429 : 500;
  throw friendlyErr;
}

export interface ContextRoutedChatParams {
  ai: GoogleGenAI;
  messages: { role: 'user' | 'model'; text: string }[];
  preferredModel?: string;
  specialist?: SpecialistLane;
  useGoogleSearch?: boolean;
  forceMapsCheck?: boolean;
  discoverOpenSource?: boolean;
  workspaceSummary?: string;
  userLatLng?: { latitude: number; longitude: number } | null;
  seed?: number | string;
}

export async function routeContextTriggeredChat(params: ContextRoutedChatParams): Promise<{
  text: string;
  model: string;
  groundingSources: GroundingLink[];
  openSourceRepos: OpenSourceRepoHit[];
  routeMeta: ResilientCallMeta;
}> {
  const {
    ai,
    messages,
    preferredModel,
    specialist = 'auto',
    useGoogleSearch,
    forceMapsCheck,
    discoverOpenSource,
    workspaceSummary,
    userLatLng,
    seed: explicitSeed,
  } = params;

  const trimmedMessages = messages.slice(-24).map((m) => ({
    role: m.role === 'model' ? 'model' : 'user',
    parts: [{ text: String(m.text ?? '') }],
  }));

  const latestUserText =
    [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';

  const effectiveForceMaps = forceMapsCheck || specialist === 'geo_home';
  const intent = detectRoutingIntent(latestUserText, {
    forceMapsCheck: effectiveForceMaps,
    useGoogleSearch,
  });
  const seed = deriveSeed({ latestUserText, intent, specialist }, explicitSeed);

  const specialistDirective = SPECIALIST_DIRECTIVES[specialist] || '';
  const baseSystemInstruction = `You are the Nexus Studio & ZENITH Forensic Assistant. Help the operator inspect audited Google Drive documents, Google Workspace resources, IRDatabase telemetry, Sovereign Link lineage, Core Fusion verification (never certify Core Fusion unless independently verified by source artifacts), Colab/Anaconda notebooks, Cloud Enclave terminals, WebRTC gateways, and open-source geospatial or developer workflows. Keep evidence classes strict (VERIFIED, OBSERVED, REPORTED, INFERRED, PROPOSED) and never output secrets or unredacted PII.${specialistDirective ? `\n\n${specialistDirective}` : ''}\n\nCurrent Workspace Context:\n${workspaceSummary || 'Standard Nexus Studio session.'}`;

  // ── Path 1: Maps / Earth live frontend/backend check first (free-first) ──
  if (intent === 'maps_earth') {
    const mapsConfig: Record<string, unknown> = {
      systemInstruction: `${baseSystemInstruction}\n\nRouting Directive: Answer this Maps/Earth geospatial request using live Google Maps grounding first. Do not fabricate coordinates or places.`,
      tools: [{ googleMaps: {} }],
    };
    if (
      userLatLng &&
      Number.isFinite(userLatLng.latitude) &&
      Number.isFinite(userLatLng.longitude)
    ) {
      mapsConfig.toolConfig = {
        retrievalConfig: {
          latLng: {
            latitude: userLatLng.latitude,
            longitude: userLatLng.longitude,
          },
        },
      };
    }

    try {
      const mapsResult = await callGeminiResilient({
        ai,
        preferredModel: PRIMARY_GEMINI_MODEL,
        contents: trimmedMessages,
        config: mapsConfig,
        seed,
        intent,
      });

      const hasMapsLinks = mapsResult.meta.groundingSources.some(
        (g) => g.sourceType === 'maps'
      );

      // If Maps grounding succeeded AND produced live geospatial citations, return immediately
      if (hasMapsLinks && !mapsResult.meta.fallbackTriggered && !discoverOpenSource) {
        return {
          text: mapsResult.text,
          model: mapsResult.meta.modelUsed,
          groundingSources: mapsResult.meta.groundingSources,
          openSourceRepos: [],
          routeMeta: {
            ...mapsResult.meta,
            routeTier: 'gemini-maps-grounding',
            notice: `Live Google Maps grounding verified (seed ${seed}).`,
          },
        };
      }
      // Otherwise fall through to Grounded Search + Open-Source GitHub discovery!
    } catch {
      // Live Maps grounding unavailable or rate-limited — fall through cleanly to Search + Open-Source GitHub discovery
    }
  }

  // ── Path 2: Paid/External Service or Maps Fallback → Google Grounded Search + Public Open-Source GitHub Archive Discovery ──
  if (intent === 'maps_earth' || intent === 'paid_service' || discoverOpenSource) {
    const openSourceRepos = await searchOpenSourceGitHubRepos(latestUserText, 4);

    const repoSummaryBlock =
      openSourceRepos.length > 0
        ? openSourceRepos
            .map(
              (r, idx) =>
                `${idx + 1}. ${r.fullName} (${r.language}, ${r.stars} stars): ${r.description}\n   Repo: ${r.htmlUrl}\n   Direct ZIP Archive: ${r.archiveZipUrl}`
            )
            .join('\n')
        : 'No public GitHub repository matches were returned for this query.';

    const enrichedContents = [
      ...trimmedMessages.slice(0, -1),
      {
        role: 'user',
        parts: [
          {
            text: `${latestUserText}\n\n[Automated Free-First Router Context — Seed ${seed}]\nLive service / paid-API gate check completed. Before asking for any paid tier or external API key, Google Grounded Search and public GitHub open-source repository lookup were executed.\nDiscovered Public Open-Source Repositories (with direct downloadable ZIP source archives):\n${repoSummaryBlock}\n\nPlease:\n1. Answer the user's request directly using Google Search grounded facts.\n2. Clearly explain that while a full managed or enterprise service (e.g., Earth Engine / paid API) can require an additional service tier, equivalent open-source tooling and source archives were retrieved directly into this chat.\n3. Reference the relevant GitHub repositories above so the user can download the source archive or inspect/fork it directly, and note compatible Gemini CLI / Antigravity / local Ollama workflow commands where helpful.`,
          },
        ],
      },
    ];

    const searchRes = await callGeminiResilient({
      ai,
      preferredModel: PRIMARY_GEMINI_MODEL,
      contents: enrichedContents,
      config: {
        systemInstruction: baseSystemInstruction,
        tools: [{ googleSearch: {} }],
      },
      seed,
      intent,
      allowExternalFallback: true,
      externalFallbackPrompt: latestUserText,
    });

    const routeMeta: ResilientCallMeta = {
      ...searchRes.meta,
      routeTier: searchRes.meta.fallbackTriggered
        ? searchRes.meta.routeTier
        : 'gemini-search-opensource-fallback',
      openSourceRepos,
      notice:
        openSourceRepos.length > 0
          ? `Free-first router grounded via Google Search + ${openSourceRepos.length} open-source GitHub source archive(s) (seed ${seed}).`
          : `Free-first router grounded via Google Search (seed ${seed}).`,
    };

    return {
      text: searchRes.text,
      model: searchRes.meta.modelUsed,
      groundingSources: searchRes.meta.groundingSources,
      openSourceRepos,
      routeMeta,
    };
  }

  // ── Path 3: Standard Context-Triggered Route (Code/Notebook, Workspace, Help/Search, Media/3D, General) ──
  const selectedModel =
    preferredModel && ALLOWED_CHAT_MODELS.has(preferredModel)
      ? preferredModel
      : PRIMARY_GEMINI_MODEL;

  const config: Record<string, unknown> = {
    systemInstruction: `${baseSystemInstruction}\n\nDetected Context Intent: ${intent}. Seed: ${seed}.`,
  };

  if (
    (useGoogleSearch || intent === 'help_search') &&
    selectedModel === PRIMARY_GEMINI_MODEL
  ) {
    config.tools = [{ googleSearch: {} }];
  }

  const result = await callGeminiResilient({
    ai,
    preferredModel: selectedModel,
    contents: trimmedMessages,
    config,
    seed,
    intent,
    allowExternalFallback: true,
    externalFallbackPrompt: latestUserText,
  });

  return {
    text: result.text,
    model: result.meta.modelUsed,
    groundingSources: result.meta.groundingSources,
    openSourceRepos: [],
    routeMeta: {
      ...result.meta,
      specialist,
    },
  };
}
