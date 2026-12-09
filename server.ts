import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';
import {
  ALLOWED_CHAT_MODELS,
  callGeminiResilient,
  PRIMARY_GEMINI_MODEL,
  routeContextTriggeredChat,
  SpecialistLane,
} from './server/resilientRouter.js';
import { registerBridgeRoutes } from './server/bridgeRoutes.js';
import {
  createGatewayWebSocketServer,
  registerCloudAndGatewayRoutes,
} from './server/cloudGatewayRoutes.js';
import { registerGaiaRoutes } from './server/gaiaRoutes.js';
import { registerEnclaveDriveRoutes } from './server/enclaveDriveRoutes.js';
import { registerBitcoinMinerRoutes } from './server/bitcoinMinerRoutes.js';
import {
  registerGeminiSingularityRoutes,
  verifyFirebaseOperator,
} from './server/geminiSingularityRoutes.js';
import { geminiKeyPool } from './server/keyPoolManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = PRIMARY_GEMINI_MODEL;

function getRequestSeed(req: Request): string | number | undefined {
  const bodySeed = (req.body as { seed?: string | number } | undefined)?.seed;
  if (bodySeed !== undefined && bodySeed !== null && bodySeed !== '') return bodySeed;
  const headerSeed = req.header('x-nexus-seed');
  return headerSeed || undefined;
}

function getErrorStatus(err: unknown): number {
  const code = (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { status?: number })?.status;
  if (code === 429 || code === 400 || code === 401 || code === 403 || code === 404) {
    return code;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('429') || msg.includes('resource_exhausted') ? 429 : 500;
}

const DEFAULT_HEADERS = {
  'User-Agent': 'aistudio-build',
};

// Shared module-scope Gemini clients (server-only)
let sharedAi: GoogleGenAI | null = null;
let sharedDecisionsAi: GoogleGenAI | null = null;
let sharedLiveAi: GoogleGenAI | null = null;
let sharedTtsAi: GoogleGenAI | null = null;

function requireGeminiApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings -> Secrets.'
    );
  }
  return apiKey;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return sharedAi;
}

// Decisions API (`gemini-decision-1`) requires v1beta on @google/genai >= 3.2.0
function getDecisionsClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!sharedDecisionsAi) {
    sharedDecisionsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return sharedDecisionsAi;
}

// Live API (`gemini-4-live`, `gemini-4-live-translate`, `gemini-3.5-transcribe-live`) requires v1beta
function getLiveClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!sharedLiveAi) {
    sharedLiveAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return sharedLiveAi;
}

// Speech / TTS API (`gemini-3.8-flash-lite-tts`) requires v1beta
function getTtsClient(): GoogleGenAI {
  const apiKey = requireGeminiApiKey();
  if (!sharedTtsAi) {
    sharedTtsAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: DEFAULT_HEADERS },
    });
  }
  return sharedTtsAi;
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

// In-memory GitHub OAuth state + opaque session token store (never exposed to browser storage)
interface GitHubSession {
  accessToken: string;
  user: {
    login: string;
    name: string | null;
    avatar_url: string;
    html_url: string;
  };
  createdAt: number;
}

interface OAuthPendingEntry {
  createdAt: number;
  redirectUri: string;
}

interface OAuthCompletedEntry {
  status: 'completed' | 'error';
  sessionToken?: string;
  user?: GitHubSession['user'];
  error?: string;
  completedAt: number;
}

interface OAuthDeviceFlowEntry {
  deviceCode: string;
  clientId: string;
  interval: number;
  expiresAt: number;
  lastPollAt: number;
}

const oauthPendingStates = new Map<string, OAuthPendingEntry>();
const oauthCompletedByState = new Map<string, OAuthCompletedEntry>();
const oauthDeviceFlows = new Map<string, OAuthDeviceFlowEntry>();
const githubSessions = new Map<string, GitHubSession>();

function pruneExpiredAuthEntries() {
  const now = Date.now();
  for (const [state, entry] of oauthPendingStates.entries()) {
    if (now - entry.createdAt > 10 * 60 * 1000) {
      oauthPendingStates.delete(state);
    }
  }
  for (const [state, entry] of oauthCompletedByState.entries()) {
    if (now - entry.completedAt > 5 * 60 * 1000) {
      oauthCompletedByState.delete(state);
    }
  }
  for (const [flowId, entry] of oauthDeviceFlows.entries()) {
    if (now > entry.expiresAt) {
      oauthDeviceFlows.delete(flowId);
    }
  }
  for (const [token, session] of githubSessions.entries()) {
    if (now - session.createdAt > 12 * 60 * 60 * 1000) {
      githubSessions.delete(token);
    }
  }
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAppBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    return configured.replace(/\/+$/, '');
  }
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`.replace(/\/+$/, '');
}

function extractBearerSession(req: Request): GitHubSession | null {
  const auth = req.header('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const sessionToken = auth.slice(7).trim();
  if (!sessionToken) return null;
  return githubSessions.get(sessionToken) ?? null;
}

const STAGEHAND_TOOLS: FunctionDeclaration[] = [
  {
    name: 'query_irdatabase',
    description:
      'Focus and inspect a specific entity or cluster in the IRDatabase ERD schema (nodes, devices, identities, routing_policies, memory_segments, sync_sessions, events, artifacts, snapshots, rollback_points, provenance_records).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tableName: {
          type: Type.STRING,
          description: 'Exact IRDatabase table name to inspect.',
        },
        reason: {
          type: Type.STRING,
          description: 'Short explanation of what telemetry link is being inspected.',
        },
      },
      required: ['tableName', 'reason'],
    },
  },
  {
    name: 'organize_pipeline',
    description:
      'Filter or highlight a project group or enclave documents inside the Document Dependency Pipeline view.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filterMode: {
          type: Type.STRING,
          description: 'Filter mode: all, enclave, hidden, critical, or missing_deps.',
        },
        projectFocus: {
          type: Type.STRING,
          description: 'Optional project name to highlight.',
        },
      },
      required: ['filterMode'],
    },
  },
  {
    name: 'create_mindmap_node',
    description:
      'Add a new visual node with a sprite icon onto the Nexus Mind Map canvas and optionally connect it to an existing node label.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        label: {
          type: Type.STRING,
          description: 'Concise label for the new mind map node.',
        },
        spriteKey: {
          type: Type.STRING,
          description:
            'Sprite icon key: enclave, core, bridge, database, script, media, agent, artifact, or warning.',
        },
        parentLabel: {
          type: Type.STRING,
          description: 'Optional existing node label to connect this node from.',
        },
        notes: {
          type: Type.STRING,
          description: 'Short description attached to the node.',
        },
      },
      required: ['label', 'spriteKey'],
    },
  },
  {
    name: 'draft_publication_chapter',
    description:
      'Append a new structured documentation chapter into the Nexus Sphinx / EPUB Publisher.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Chapter title.',
        },
        markdownBody: {
          type: Type.STRING,
          description: 'Clean technical Markdown content for the chapter.',
        },
      },
      required: ['title', 'markdownBody'],
    },
  },
  {
    name: 'record_provenance_event',
    description:
      'Record an audited forensic event or serialized AI session entry into the IRDatabase lineage ledger.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        component: {
          type: Type.STRING,
          description: 'Affected subsystem or AI source (e.g. IRDatabase, Enclave, ChatGPT Session).',
        },
        stage: {
          type: Type.STRING,
          description:
            'Lineage stage: ORIGIN, RECORD, DESIGN, IMPLEMENTATION, INTEGRATION, OPERATION, REVISION, VALIDATION, or ARCHIVAL.',
        },
        finding: {
          type: Type.STRING,
          description: 'Redacted, factual summary of the event.',
        },
      },
      required: ['component', 'stage', 'finding'],
    },
  },
];

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '25mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // ── Health check ──
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      githubConfigured: Boolean(
        process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
      ),
      ollamaConfigured: Boolean(process.env.OLLAMA_BASE_URL),
      openaiCompatConfigured: Boolean(process.env.OPENAI_COMPAT_BASE_URL),
      primaryModel: PRIMARY_GEMINI_MODEL,
      fallbackModel: 'gemini-3.1-flash-lite',
      keyPoolSlots: geminiKeyPool.getStatusSnapshot().configuredSlots,
    });
  });

  // ── Sandboxed HTTPFS Virtual Mount + Consent-Gated UUID Device Bridge ──
  registerBridgeRoutes(app, __dirname, getAppBaseUrl);

  // ── Multi-Cloud OAuth (OneDrive/Box), WebDAV/S3 Mounts, Plugins, DoH DNS & Smart Home Bridge ──
  registerCloudAndGatewayRoutes(app, __dirname, getAppBaseUrl);

  // ── GaiaSSoul Studio (AICard Chains, √-Scale Inverse FF-EE, Adaptive Avatar, Gemini TTS & relayd Webhooks) ──
  registerGaiaRoutes(app, getGeminiClient, getDecisionsClient, getTtsClient, __dirname);

  // ── Enclave Network Drive (RBAC, DLP, USB/Wireless ADB Optimization & Automated Cache Cleanup) ──
  registerEnclaveDriveRoutes(app, __dirname, getAppBaseUrl);

  // ── Authenticated Bitcoin Core miner-node control plane (audit-only first milestone) ──
  registerBitcoinMinerRoutes(app, __dirname);

  // ── Unified Gemini Singularity (Key-Pool Rotation, Sparks, Canvas, Media, Deep Research & AI Studio Sandbox) ──
  registerGeminiSingularityRoutes(app, __dirname);

  // ── 1. Multi-Turn Context-Triggered Gemini Router (Free-First, Seeded, 429 Recovery, Maps/Search/GitHub Open-Source Fallback) ──
  const handleContextRoutedChat = async (req: Request, res: Response) => {
    try {
      const {
        messages,
        model,
        specialist,
        useGoogleSearch,
        forceMapsCheck,
        discoverOpenSource,
        workspaceSummary,
        userLatLng,
      } = req.body as {
        messages?: { role: 'user' | 'model'; text: string }[];
        model?: string;
        specialist?: SpecialistLane;
        useGoogleSearch?: boolean;
        forceMapsCheck?: boolean;
        discoverOpenSource?: boolean;
        workspaceSummary?: string;
        userLatLng?: { latitude: number; longitude: number } | null;
      };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'At least one chat message is required.' });
        return;
      }

      const validSpecialists = new Set<SpecialistLane>([
        'auto',
        'workspace',
        'enclave_ide',
        'geo_home',
        'voice_voip',
      ]);

      const ai = getGeminiClient();
      const routed = await routeContextTriggeredChat({
        ai,
        messages,
        preferredModel:
          model && ALLOWED_CHAT_MODELS.has(model) ? model : GEMINI_MODEL,
        specialist:
          specialist && validSpecialists.has(specialist) ? specialist : 'auto',
        useGoogleSearch,
        forceMapsCheck,
        discoverOpenSource,
        workspaceSummary,
        userLatLng,
        seed: getRequestSeed(req),
      });

      res.json({
        text: routed.text,
        model: routed.model,
        groundingSources: routed.groundingSources,
        openSourceRepos: routed.openSourceRepos,
        routeMeta: routed.routeMeta,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini chat request failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  };

  app.post('/api/gemini/chat', handleContextRoutedChat);
  app.post('/api/gemini/route', handleContextRoutedChat);

  // ── 1b. Gemini Document & Code Runner Lab Co-Modifier ──
  app.post('/api/gemini/lab-modify', async (req: Request, res: Response) => {
    try {
      const { mode, filename, content, instruction, consoleOutput } = req.body as {
        mode?: 'html' | 'javascript' | 'markdown';
        filename?: string;
        content?: string;
        instruction?: string;
        consoleOutput?: string;
      };

      if (!instruction?.trim()) {
        res.status(400).json({ error: 'Modification or verification instruction is required.' });
        return;
      }

      const ai = getGeminiClient();
      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'code_notebook',
        contents: `Lab Mode: ${mode || 'html'}\nFile: ${filename || 'sandbox'}\n\nCurrent Content:\n${String(content ?? '').slice(0, 20000)}\n\nLatest Sandbox Console Output:\n${String(consoleOutput ?? 'None').slice(0, 4000)}\n\nOperator Request:\n${instruction.trim()}`,
        config: {
          systemInstruction:
            'You are the Nexus Document & Code Runner Lab AI partner. Modify, fix, or enhance the provided HTML, JavaScript, or Markdown document so it runs cleanly inside a sandboxed preview/runner. Include concise verification steps or assertions. Never embed API keys, secrets, or external network beacons.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              updatedContent: {
                type: Type.STRING,
                description: 'The complete updated HTML, JavaScript, or Markdown content.',
              },
              explanation: {
                type: Type.STRING,
                description: 'Concise summary of the changes made and why.',
              },
              verificationChecks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Checklist of functional checks to verify in the sandbox.',
              },
            },
            required: ['updatedContent', 'explanation', 'verificationChecks'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({ ...parsed, routeMeta: meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Lab AI modification failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 1c. Context-Aware Gemini Notebook Compiler (.ipynb / Python / Anaconda) ──
  app.post('/api/gemini/notebook', async (req: Request, res: Response) => {
    try {
      const {
        prompt,
        mode,
        condaEnvName,
        pythonVersion,
        workspaceContext,
        existingCells,
        targetCellIndex,
        errorTrace,
      } = req.body as {
        prompt?: string;
        mode?: 'compile_new' | 'refine_notebook' | 'fix_cell';
        condaEnvName?: string;
        pythonVersion?: string;
        workspaceContext?: string;
        existingCells?: { cell_type: 'markdown' | 'code'; source: string }[];
        targetCellIndex?: number;
        errorTrace?: string;
      };

      if (!prompt?.trim() && !errorTrace?.trim()) {
        res.status(400).json({ error: 'A notebook prompt or error trace is required.' });
        return;
      }

      const ai = getGeminiClient();

      const serializedCells = Array.isArray(existingCells)
        ? existingCells
            .slice(0, 24)
            .map(
              (c, idx) =>
                `--- Cell [${idx}] (${c.cell_type}) ---\n${String(c.source ?? '').slice(0, 3000)}`
            )
            .join('\n\n')
        : 'None';

      const userBrief = [
        `Mode: ${mode || 'compile_new'}`,
        `Preferred Anaconda Env: ${condaEnvName || 'nexus-studio-env'} (Python ${pythonVersion || '3.11'})`,
        typeof targetCellIndex === 'number'
          ? `Target Cell Index to Repair/Enhance: ${targetCellIndex}`
          : '',
        errorTrace?.trim() ? `Execution Traceback:\n${errorTrace.trim().slice(0, 4000)}` : '',
        workspaceContext?.trim()
          ? `Active Nexus Workspace Context:\n${workspaceContext.trim().slice(0, 14000)}`
          : '',
        existingCells && existingCells.length > 0
          ? `Current Notebook Cells:\n${serializedCells}`
          : '',
        `Operator Request:\n${(prompt || 'Fix the error trace and verify notebook execution.').trim()}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'code_notebook',
        contents: userBrief,
        config: {
          systemInstruction: `You are the Nexus Studio Notebook Compiler (operating like Gemini Notebook for Jupyter .ipynb, Python .py, and Anaconda/Conda environments).
Compile clean, self-contained, executable notebooks grounded strictly in the provided workspace context.
Rules:
1. Return structured notebook cells (mix of clear explanatory 'markdown' cells and runnable 'code' cells).
2. Python code must run cleanly both in local Anaconda/JupyterLab AND in-browser Pyodide CPython WASM. Notice that a read-only dict named \`nexus_context\` is automatically injected into globals with keys: \`workspace_summary\`, \`zenith_anchor\`, \`artifacts\` (list of dicts with path, sha256, evidenceClass, byteSize, isEnclave), and \`irdatabase_tables\` (list of table names/column counts). Guard access with \`globals().get('nexus_context', {})\` so the notebook also runs standalone in Anaconda!
3. When plotting with matplotlib, create clean figures with \`plt.tight_layout()\` and \`plt.show()\` (do not require GUI backends).
4. List realistic Anaconda/Conda dependencies (from conda-forge / defaults) and any pip-only dependencies needed for environment.yml.
5. Never embed secrets, credentials, API keys, or unauthorized network calls. Keep forensic evidence classes accurate (VERIFIED, OBSERVED, REPORTED, INFERRED, PROPOSED) and never certify Core Fusion unless independently verified.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Human-readable notebook title.' },
              filename: {
                type: Type.STRING,
                description: 'Suggested snake_case filename ending in .ipynb.',
              },
              summary: {
                type: Type.STRING,
                description: 'Concise summary of what was compiled or repaired.',
              },
              condaEnvName: {
                type: Type.STRING,
                description: 'Anaconda environment name (lowercase slug).',
              },
              pythonVersion: {
                type: Type.STRING,
                description: 'Recommended Python version, e.g. 3.11 or 3.12.',
              },
              condaChannels: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              condaDependencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              pipDependencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              cells: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    cell_type: {
                      type: Type.STRING,
                      description: "Either 'markdown' or 'code'.",
                    },
                    source: {
                      type: Type.STRING,
                      description: 'Full markdown or Python source content for the cell.',
                    },
                  },
                  required: ['cell_type', 'source'],
                },
              },
            },
            required: [
              'title',
              'filename',
              'summary',
              'condaEnvName',
              'pythonVersion',
              'condaChannels',
              'condaDependencies',
              'pipDependencies',
              'cells',
            ],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({ ...parsed, routeMeta: meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Notebook compilation failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 1d. Gemini FF-EE Universal Hamiltonian Mesh Synthesizer (Enclave Arena + Doc Lab + Notebook) ──
  app.post('/api/gemini/ffee-synthesize', async (req: Request, res: Response) => {
    try {
      const { files, focusPrompt } = req.body as {
        files?: Array<{ name: string; medium?: string; content: string }>;
        focusPrompt?: string;
      };

      if (!Array.isArray(files) || files.length === 0) {
        res.status(400).json({ error: 'Provide at least one file from the Document & Code Lab or reference corpus.' });
        return;
      }

      const ai = getGeminiClient();

      // Safely bound prompt size while preserving meaningful code excerpts from each selected file
      const sanitizedFiles = files.slice(0, 10).map((f, idx) => ({
        idx: idx + 1,
        name: String(f.name || `file_${idx + 1}`).slice(0, 120),
        medium: String(f.medium || 'code').slice(0, 40),
        excerpt: String(f.content || '').slice(0, 3200),
      }));

      const filesBlock = sanitizedFiles
        .map(
          (f) =>
            `--- FILE ${f.idx}: ${f.name} [${f.medium}] ---\n${f.excerpt}`
        )
        .join('\n\n');

      const userPrompt = [
        focusPrompt?.trim()
          ? `User objective: ${focusPrompt.trim()}`
          : 'Organize the supplied files by architectural genus/role and synthesize an executable, visually presentable FF-EE (Fast Fourier Euler-Enhanced) Universal Hamiltonian Binary Ledger Mesh procedure that proves structural translatability across Python, Jupyter/Anaconda, HTML/JS, Universal Binary (HDY2/2YDH), LaTeX, and 3D WebGL.',
        '',
        'Supplied workspace & reference files:',
        filesBlock,
      ].join('\n');

      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'media_3d',
        contents: userPrompt,
        config: {
          systemInstruction: `You are Gemini inside Nexus Studio's 3D Enclave Arena & AI Lab.
Your mission is to:
1. Organize the provided source files into clean functional genera/groups.
2. Construct an ordered 6-to-8-stage executable computational procedure grounded in the real algorithms present in the files (e.g. HDY2/2YDH binary envelopes, SHA-256 chained ledgers, SO(2) Wilson bookends, Radix-2 FFT harmonics, Euler e^(i*omega*t) phase rotation, H(q,p)=T(p)+V(q) Hamiltonian matrices, Merkle trees, Rubik Solvant matrices).
3. Write EVERY stage's plainExplanation in crystal-clear, accessible everyday language so non-technical viewers can watch the 3D running program and immediately understand what is happening and why.
4. Provide genuine, clean Python and JavaScript snippets for each stage (no secrets, no destructive I/O, no external network calls), valid LaTeX equations, distinct dominantFreq integers (1..15), eulerPhaseRad floats (0..6.28), hamiltonianEnergy floats (0.7..2.3), concise binaryOp tags (e.g. "HDY2-2YDH", "FFEE-FFT", "SHA256-CHAIN"), and vibrant hex colors (e.g. "#38bdf8", "#14b8a6", "#f59e0b", "#a855f7", "#ec4899", "#10b981", "#22d3ee").
5. Ground every claim honestly in the supplied files and keep Core Fusion uncertified unless verified.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              subtitle: { type: Type.STRING },
              plainLanguageStory: {
                type: Type.STRING,
                description:
                  '2-3 clear sentences explaining the entire running program visually to someone with zero coding background.',
              },
              condaDependencies: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              organizedGroups: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    genus: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                    files: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['genus', 'purpose', 'files'],
                },
              },
              stages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    role: { type: Type.STRING },
                    genus: { type: Type.STRING },
                    sourceFile: { type: Type.STRING },
                    plainExplanation: { type: Type.STRING },
                    technicalDetail: { type: Type.STRING },
                    mathEquation: { type: Type.STRING },
                    pythonSnippet: { type: Type.STRING },
                    jsSnippet: { type: Type.STRING },
                    inputFromIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                    dominantFreq: { type: Type.INTEGER },
                    eulerPhaseRad: { type: Type.NUMBER },
                    hamiltonianEnergy: { type: Type.NUMBER },
                    binaryOp: { type: Type.STRING },
                    colorHex: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'label',
                    'role',
                    'genus',
                    'sourceFile',
                    'plainExplanation',
                    'technicalDetail',
                    'mathEquation',
                    'pythonSnippet',
                    'jsSnippet',
                    'inputFromIds',
                    'dominantFreq',
                    'eulerPhaseRad',
                    'hamiltonianEnergy',
                    'binaryOp',
                    'colorHex',
                  ],
                },
              },
            },
            required: [
              'title',
              'subtitle',
              'plainLanguageStory',
              'condaDependencies',
              'organizedGroups',
              'stages',
            ],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({
        model: meta.modelUsed,
        routeMeta: meta,
        ...parsed,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'FF-EE synthesis failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 2. Gemini Decisions API (`gemini-decision-1`, v1beta, zero output tokens) ──
  app.post('/api/gemini/decide', async (req: Request, res: Response) => {
    try {
      const { inputText, imageBase64, imageMimeType, preset, customQuestion } = req.body as {
        inputText?: string;
        imageBase64?: string;
        imageMimeType?: string;
        preset?: 'forensic_triage' | 'enclave_policy' | 'custom';
        customQuestion?: string;
      };

      if (!inputText?.trim() && !imageBase64) {
        res.status(400).json({ error: 'Input text or image is required for decision scoring.' });
        return;
      }

      const decisionsAi = getDecisionsClient();

      const inputBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; data: string; mime_type: string; resolution: 'low' | 'medium' }
      > = [];

      if (inputText?.trim()) {
        inputBlocks.push({ type: 'text', text: `${inputText.trim()}\n` });
      }
      if (imageBase64 && imageMimeType) {
        inputBlocks.push({
          type: 'image',
          data: imageBase64.replace(/^data:[^;]+;base64,/, ''),
          mime_type: imageMimeType,
          resolution: 'low',
        });
      }

      const rubricCriteria = [
        'Unverified claim or UI label only: no executable code or log proof.',
        'Configuration or static schema reference: describes structure without runtime proof.',
        'Partial artifact evidence: cites paths, hashes, or code snippets requiring cross-check.',
        'Direct implementation evidence: executable code, SQL DDL, or SHA-256 verified ledger.',
      ];

      const questions: Record<string, unknown> =
        preset === 'enclave_policy'
          ? {
              contains_enclave_boundary: {
                type: 'noul',
                instructions:
                  'Does this artifact reference an enclave boundary, SecureFS vault, cryptographic manifest, or restricted synchronization target?',
                criteria: {
                  true_description: 'Explicitly mentions enclave controls, vaults, cryptographic verification, or restricted boundaries.',
                  false_description: 'General notes, UI layout, or non-enclave utility text.',
                },
              },
              contains_sensitive_material: {
                type: 'noul',
                instructions:
                  'Does this content appear to reference credentials, tokens, private keys, or personal identifiers that require redaction?',
              },
              subsystem_route: {
                type: 'choice',
                instructions: 'Which Nexus / GAIA architectural subsystem is the primary owner of this artifact?',
                criteria: {
                  core_fusion: 'Core Fusion orchestration, Nexus Core, OmniKernel, or Synapse runtime.',
                  enclave_securefs: 'Enclave vaults, SecureFS, snapshots, or rollback integrity.',
                  irdatabase_ledger: 'IRDatabase SQLite schemas, provenance ledgers, or event journals.',
                  sovereign_link: 'Sovereign Link device sync (Termux, HPAIO, ADB, SSH, rsync, rclone).',
                  zenith_recovery: 'ZENITH recovery archive, sparsebundles, Memory Bridge, ADAM/EVE/Golden Wrapper.',
                  other: 'General documentation outside these subsystems.',
                },
              },
              evidence_rigor: {
                type: 'score',
                instructions: 'Rate the evidentiary rigor of this artifact for forensic certification.',
                criteria: rubricCriteria,
              },
            }
          : {
              proves_execution: {
                type: 'noul',
                instructions:
                  'Does this artifact provide direct evidence of actual runtime execution rather than documentation, proposal, or UI labels?',
                criteria: {
                  true_description: 'Shows concrete logs, verified hashes, commit history, or executable code paths.',
                  false_description: 'Describes planned design, README documentation, comments, or UI labels.',
                },
              },
              evidence_classification: {
                type: 'choice',
                instructions: 'Which forensic evidence classification best matches this artifact?',
                criteria: {
                  verified: 'Cryptographically or independently verified runtime or repository artifact.',
                  observed: 'Directly observed file, schema, or script content without full execution proof.',
                  reported: 'External claim, Memory Bridge report, or documentation statement.',
                  inferred: 'Indirectly implied from naming conventions or partial references.',
                  proposed: 'Reference design, draft plan, or unimplemented specification.',
                },
              },
              evidence_rigor: {
                type: 'score',
                instructions: 'Score the strength of this artifact on the forensic verification rubric.',
                criteria: rubricCriteria,
              },
              ...(customQuestion?.trim()
                ? {
                    custom_check: {
                      type: 'noul',
                      instructions: customQuestion.trim(),
                    },
                  }
                : {}),
            };

      const result = await decisionsAi.decisions.create({
        model: 'gemini-decision-1',
        input: inputBlocks as never,
        questions: questions as never,
      });

      if (!result.answers) {
        res.status(400).json({
          error: 'Decision evaluation returned no answers (content may have been blocked by safety filters).',
          promptFeedback: result.prompt_feedback ?? null,
        });
        return;
      }

      res.json({
        model: 'gemini-decision-1',
        answers: result.answers,
        usage: result.usage ?? null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Decisions API evaluation failed.';
      res.status(500).json({ error: message });
    }
  });

  // ── 3. Analyze Docs & Files (`gemini-4-hydrogen` with inlineData for PDF/DOCX/XLSX/PPTX) ──
  app.post('/api/gemini/analyze-doc', async (req: Request, res: Response) => {
    try {
      const { filename, mimeType, base64Data, question } = req.body as {
        filename?: string;
        mimeType?: string;
        base64Data?: string;
        question?: string;
      };

      if (!base64Data || !mimeType) {
        res.status(400).json({ error: 'Uploaded file base64Data and mimeType are required.' });
        return;
      }

      const ai = getGeminiClient();
      const cleanData = base64Data.replace(/^data:[^;]+;base64,/, '');

      const prompt = question?.trim()
        ? `Analyze the uploaded file "${filename || 'document'}" and answer this question grounded strictly in its contents: ${question.trim()}`
        : `Analyze the uploaded file "${filename || 'document'}". Provide: (1) concise executive summary, (2) structured key points & extracted metrics/tables, (3) any Nexus/GAIA/ZENITH/IRDatabase/enclave entities or dependencies referenced, and (4) redacted forensic classification.`;

      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'docs_workspace',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanData,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction:
            'You are a forensic document analyst. Ground every answer strictly in the uploaded file, distinguish factual contents from speculation, and redact any secrets, tokens, or personal identifiers.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
              extractedEntities: { type: Type.ARRAY, items: { type: Type.STRING } },
              answer: { type: Type.STRING },
              evidenceNotes: { type: Type.STRING },
            },
            required: ['summary', 'keyPoints', 'extractedEntities', 'answer', 'evidenceNotes'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({
        model: meta.modelUsed,
        routeMeta: meta,
        filename: filename || 'document',
        mimeType,
        ...parsed,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Document analysis failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 4. Smart Search & Match (`gemini-embedding-2` multimodal cosine ranking) ──
  app.post('/api/gemini/embed-search', async (req: Request, res: Response) => {
    try {
      const { queryText, queryMediaBase64, queryMediaMimeType, candidates } = req.body as {
        queryText?: string;
        queryMediaBase64?: string;
        queryMediaMimeType?: string;
        candidates?: { id: string; title: string; subtitle?: string; text: string }[];
      };

      if (!queryText?.trim() && !queryMediaBase64) {
        res.status(400).json({ error: 'Provide a text query, image, or audio clip to search.' });
        return;
      }
      if (!Array.isArray(candidates) || candidates.length === 0) {
        res.status(400).json({ error: 'At least one corpus candidate is required for semantic matching.' });
        return;
      }

      const ai = getGeminiClient();
      const queryContent =
        queryMediaBase64 && queryMediaMimeType
          ? {
              inlineData: {
                data: queryMediaBase64.replace(/^data:[^;]+;base64,/, ''),
                mimeType: queryMediaMimeType,
              },
            }
          : queryText!.trim();

      const sliced = candidates.slice(0, 40);
      const contents = [
        queryContent,
        ...sliced.map((c) => `${c.title}\n${c.subtitle || ''}\n${c.text.slice(0, 1200)}`),
      ];

      const result = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: contents as never,
      });

      const embeddings = result.embeddings ?? [];
      const queryVec = embeddings[0]?.values ?? [];
      if (queryVec.length === 0) {
        res.status(500).json({ error: 'Embedding model returned an empty query vector.' });
        return;
      }

      const ranked = sliced
        .map((c, idx) => {
          const vec = embeddings[idx + 1]?.values ?? [];
          const score = cosineSimilarity(queryVec, vec);
          return {
            id: c.id,
            title: c.title,
            subtitle: c.subtitle || '',
            snippet: c.text.slice(0, 220),
            similarity: Number(score.toFixed(4)),
          };
        })
        .sort((a, b) => b.similarity - a.similarity);

      res.json({
        model: 'gemini-embedding-2',
        dimensions: queryVec.length,
        results: ranked,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Semantic embedding search failed.';
      res.status(500).json({ error: message });
    }
  });

  // ── 5. Pre-Recorded Audio File Transcription (`gemini-3.5-transcribe`) ──
  app.post('/api/gemini/transcribe', async (req: Request, res: Response) => {
    try {
      const { filename, mimeType, base64Data, instruction } = req.body as {
        filename?: string;
        mimeType?: string;
        base64Data?: string;
        instruction?: string;
      };

      if (!base64Data || !mimeType) {
        res.status(400).json({ error: 'Audio base64Data and mimeType are required.' });
        return;
      }

      const ai = getGeminiClient();
      const cleanData = base64Data.replace(/^data:[^;]+;base64,/, '');

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanData,
              },
            },
            {
              text:
                instruction?.trim() ||
                'Transcribe this audio accurately with clear punctuation and speaker turns if multiple speakers are present.',
            },
          ],
        },
      });

      res.json({
        model: 'gemini-3.5-transcribe',
        filename: filename || 'audio',
        transcript: response.text ?? '',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Audio transcription failed.';
      res.status(500).json({ error: message });
    }
  });

  // ── 6. Gemini xjterm Snippet-to-Project Synthesizer ──
  app.post('/api/gemini/terminal', async (req: Request, res: Response) => {
    try {
      const { prompt, snippets, driveContext } = req.body as {
        prompt?: string;
        snippets?: string[];
        driveContext?: { path: string; terms: string[]; enclave: boolean }[];
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        res.status(400).json({ error: 'Prompt is required.' });
        return;
      }

      const ai = getGeminiClient();
      const contextSummary = Array.isArray(driveContext)
        ? driveContext
            .slice(0, 25)
            .map(
              (d) =>
                `- ${d.path}${d.enclave ? ' [ENCLAVE]' : ''} (terms: ${d.terms.slice(0, 6).join(', ')})`
            )
            .join('\n')
        : 'No Drive artifacts loaded yet.';

      const snippetBlock =
        Array.isArray(snippets) && snippets.length > 0
          ? snippets.slice(0, 10).join('\n---\n')
          : 'None supplied.';

      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'code_notebook',
        contents: `User terminal request:\n${prompt.trim()}\n\nSparse feature snippets:\n${snippetBlock}\n\nAudited Google Drive artifacts:\n${contextSummary}`,
        config: {
          systemInstruction:
            'You are the Nexus xjterm build engine (Gemini / Jules / Ollama-style project synthesizer). Turn sparse user snippets, architecture ideas, and Drive context into concrete, well-structured, runnable code files and concise shell steps. Never output secrets or API keys. Keep file paths clean relative paths (no leading slashes or "..").',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Concise terminal summary of what was synthesized.',
              },
              projectName: {
                type: Type.STRING,
                description: 'Suggested repository/project slug (lowercase letters, digits, hyphens).',
              },
              commands: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Suggested follow-up terminal commands.',
              },
              files: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    language: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                  required: ['path', 'language', 'summary', 'content'],
                },
              },
            },
            required: ['summary', 'projectName', 'commands', 'files'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({ ...parsed, routeMeta: meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini terminal synthesis failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 7. Gemini Dependency Pipeline & Enclave Synthesizer ──
  app.post('/api/gemini/deps', async (req: Request, res: Response) => {
    try {
      const { documents } = req.body as {
        documents?: {
          path: string;
          isEnclave: boolean;
          isHidden: boolean;
          isCritical: boolean;
          refs: string[];
          keywords: string[];
        }[];
      };

      if (!Array.isArray(documents) || documents.length === 0) {
        res.status(400).json({ error: 'At least one audited document is required.' });
        return;
      }

      const ai = getGeminiClient();
      const docListing = documents
        .slice(0, 60)
        .map(
          (d) =>
            `${d.path} | enclave=${d.isEnclave} | hidden=${d.isHidden} | critical=${d.isCritical} | refs=[${d.refs.slice(0, 8).join(', ')}] | keywords=[${d.keywords.slice(0, 8).join(', ')}]`
        )
        .join('\n');

      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'docs_workspace',
        contents: `Analyze these audited Drive documents and organize them into functional project workstreams with workflow pipeline stages and dependency gaps:\n\n${docListing}`,
        config: {
          systemInstruction:
            'You are a forensic documentation architect. Group only the supplied paths into coherent functional projects, identify why enclave/hidden documents matter, and highlight concrete missing source dependencies. Never invent files not present in the input list.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveOverview: { type: Type.STRING },
              enclaveAssessment: { type: Type.STRING },
              projectStreams: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    projectName: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                    workflowOrder: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    missingDependencies: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['projectName', 'purpose', 'workflowOrder', 'missingDependencies'],
                },
              },
            },
            required: ['executiveOverview', 'enclaveAssessment', 'projectStreams'],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({ ...parsed, routeMeta: meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Dependency analysis failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 8. Gemini OffscreenCanvas Stagehand Agent (Function Calling) ──
  app.post('/api/gemini/stagehand', async (req: Request, res: Response) => {
    try {
      const { instruction, workspaceSummary, screenshotBase64 } = req.body as {
        instruction?: string;
        workspaceSummary?: string;
        screenshotBase64?: string;
      };

      if (!instruction || typeof instruction !== 'string' || !instruction.trim()) {
        res.status(400).json({ error: 'Stagehand instruction is required.' });
        return;
      }

      const ai = getGeminiClient();
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (
        screenshotBase64 &&
        typeof screenshotBase64 === 'string' &&
        screenshotBase64.length < 3_500_000
      ) {
        const cleanBase64 = screenshotBase64.replace(/^data:image\/\w+;base64,/, '');
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: cleanBase64,
          },
        });
      }

      parts.push({
        text: `Active Workspace Telemetry State:\n${workspaceSummary || 'Standard Nexus workspace'}\n\nOperator Stagehand Directive:\n${instruction.trim()}`,
      });

      const { response, text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'media_3d',
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction:
            'You are the Nexus Stagehand & Computer-Use Canvas Controller. The user has explicitly granted you interactive control over the workspace OffscreenCanvas. Use the provided function declarations to inspect the IRDatabase, organize document pipelines, add sprite nodes to the Mind Map, draft Sphinx/EPUB chapters, or record provenance lineage events. Always keep actions factual, safe, and redacted.',
          tools: [{ functionDeclarations: STAGEHAND_TOOLS }],
        },
      });

      const toolCalls = (response?.functionCalls ?? []).map((fc, idx) => ({
        id: fc.id || `call-${idx}`,
        name: fc.name || 'unknown',
        args: fc.args ?? {},
      }));

      res.json({
        replyText:
          text ||
          (toolCalls.length > 0
            ? `Executed ${toolCalls.length} Stagehand tool action(s) on the workspace canvas.`
            : 'Stagehand completed inspection with no mutations required.'),
        toolCalls,
        routeMeta: meta,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Stagehand controller request failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 9. Gemini Nexus Sphinx / EPUB Chapter Drafter ──
  app.post('/api/gemini/publish', async (req: Request, res: Response) => {
    try {
      const { bookTitle, topic, sourceContext } = req.body as {
        bookTitle?: string;
        topic?: string;
        sourceContext?: string;
      };

      if (!topic || typeof topic !== 'string' || !topic.trim()) {
        res.status(400).json({ error: 'Chapter topic is required.' });
        return;
      }

      const ai = getGeminiClient();
      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'docs_workspace',
        contents: `Publication Title: ${bookTitle || 'Nexus Technical Reference'}\nChapter Topic: ${topic.trim()}\n\nGrounded Workspace Artifacts & Context:\n${sourceContext || 'Use current Nexus architecture context without fabricating unverified claims.'}`,
        config: {
          systemInstruction:
            'You are a technical book author preparing a Nexus Sphinx & EPUB 3.0 chapter. Write crisp, well-structured Markdown with headings, architecture tables, and clear forensic provenance notes. Distinguish VERIFIED/OBSERVED artifacts from PROPOSED designs. Redact any PII or secrets.',
        },
        allowExternalFallback: true,
        externalFallbackPrompt: `Draft a technical Markdown chapter on: ${topic.trim()}`,
      });

      res.json({
        markdown: text,
        routeMeta: meta,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Chapter drafting failed.';
      res.status(getErrorStatus(err)).json({ error: message });
    }
  });

  // ── 10. GitHub 3P OAuth & Direct Repo Publishing ──
  app.get('/api/github/status', (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const callbackUrl = `${getAppBaseUrl(req)}/auth/github/callback`;
    const clientId = process.env.GITHUB_CLIENT_ID?.trim() || '';
    const configured = Boolean(clientId && process.env.GITHUB_CLIENT_SECRET?.trim());
    const serverTokenConfigured = Boolean(process.env.GITHUB_TOKEN?.trim());
    const session = extractBearerSession(req);
    res.json({
      configured,
      deviceFlowConfigured: Boolean(clientId),
      serverTokenConfigured,
      isGitHubApp: clientId.startsWith('Iv'),
      clientId: clientId || null,
      callbackUrl,
      authenticated: Boolean(session),
      user: session?.user ?? null,
    });
  });

  app.get('/api/github/auth-url', (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(400).json({
        error:
          'GitHub OAuth is not configured yet. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings -> Secrets.',
      });
      return;
    }

    const state = crypto.randomBytes(24).toString('hex');
    const redirectUri = `${getAppBaseUrl(req)}/auth/github/callback`;
    oauthPendingStates.set(state, { createdAt: Date.now(), redirectUri });

    // GitHub Apps (Client ID starting with "Iv") govern permissions via App settings rather than classic OAuth scopes.
    const isGitHubApp = clientId.startsWith('Iv');
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
    });
    if (!isGitHubApp) {
      params.set('scope', 'repo read:user');
    }

    res.json({
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      redirectUri,
      state,
      isGitHubApp,
      clientId,
    });
  });

  app.get('/api/github/oauth-poll', (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (!/^[0-9a-f]{48}$/.test(state)) {
      res.status(400).json({ status: 'invalid', error: 'Invalid OAuth state parameter.' });
      return;
    }

    const completed = oauthCompletedByState.get(state);
    if (completed) {
      // Single-use retrieval: immediately remove completed state after returning it.
      oauthCompletedByState.delete(state);
      if (completed.status === 'completed' && completed.sessionToken && completed.user) {
        res.json({
          status: 'completed',
          sessionToken: completed.sessionToken,
          user: completed.user,
        });
      } else {
        res.json({
          status: 'error',
          error: completed.error || 'GitHub authorization failed.',
        });
      }
      return;
    }

    if (oauthPendingStates.has(state)) {
      res.json({ status: 'pending' });
      return;
    }

    res.json({ status: 'expired', error: 'GitHub authorization session expired. Please retry.' });
  });

  // ── GitHub CLI-style Device Authorization Flow (`gh auth login`) — Zero Callback URL Required ──
  app.post('/api/github/device/start', async (_req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const clientId = process.env.GITHUB_CLIENT_ID?.trim();
    if (!clientId) {
      res.status(400).json({
        error:
          'GITHUB_CLIENT_ID is not configured yet. Add GITHUB_CLIENT_ID in Settings -> Secrets to run gh auth login.',
      });
      return;
    }

    const isGitHubApp = clientId.startsWith('Iv');
    try {
      const payload: Record<string, string> = { client_id: clientId };
      if (!isGitHubApp) {
        payload.scope = 'repo read:user';
      }

      const ghRes = await fetch('https://github.com/login/device/code', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'nexus-studio-cli-device',
        },
        body: JSON.stringify(payload),
      });

      const data = (await ghRes.json().catch(() => ({}))) as {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        expires_in?: number;
        interval?: number;
        error?: string;
        error_description?: string;
      };

      if (!ghRes.ok || !data.device_code || !data.user_code || !data.verification_uri) {
        const rawErr = data.error_description || data.error || `GitHub returned HTTP ${ghRes.status}`;
        const deviceDisabled =
          /device flow/i.test(rawErr) ||
          data.error === 'device_flow_disabled' ||
          data.error === 'unauthorized_client';
        res.status(400).json({
          error: deviceDisabled
            ? `Device Flow is not enabled yet on GitHub App (${clientId}). Check "Enable Device Flow" under GitHub App Settings -> General, then run "gh auth login" again.`
            : rawErr,
          deviceFlowDisabled: deviceDisabled,
          clientId,
        });
        return;
      }

      if (!data.verification_uri.startsWith('https://github.com/')) {
        res.status(502).json({ error: 'Unexpected GitHub device verification URL.' });
        return;
      }

      const flowId = crypto.randomBytes(24).toString('hex');
      const interval = Math.max(5, Math.min(30, Number(data.interval) || 5));
      const expiresIn = Math.max(60, Math.min(1800, Number(data.expires_in) || 900));

      oauthDeviceFlows.set(flowId, {
        deviceCode: data.device_code,
        clientId,
        interval,
        expiresAt: Date.now() + expiresIn * 1000,
        lastPollAt: 0,
      });

      res.json({
        flowId,
        userCode: data.user_code,
        verificationUri: data.verification_uri,
        expiresIn,
        interval,
        clientId,
        isGitHubApp,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to start GitHub Device Flow.',
      });
    }
  });

  app.post('/api/github/device/poll', async (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
    if (!/^[0-9a-f]{48}$/.test(flowId)) {
      res.status(400).json({ status: 'invalid', error: 'Invalid device login flow identifier.' });
      return;
    }

    const entry = oauthDeviceFlows.get(flowId);
    if (!entry || Date.now() > entry.expiresAt) {
      oauthDeviceFlows.delete(flowId);
      res.json({
        status: 'expired',
        error: 'One-time GitHub code expired. Run "gh auth login" again.',
      });
      return;
    }

    // Respect GitHub's polling interval strictly to prevent slow_down penalties
    const elapsedMs = Date.now() - entry.lastPollAt;
    if (entry.lastPollAt > 0 && elapsedMs < (entry.interval - 0.5) * 1000) {
      res.json({ status: 'pending', interval: entry.interval });
      return;
    }
    entry.lastPollAt = Date.now();

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'nexus-studio-cli-device',
        },
        body: JSON.stringify({
          client_id: entry.clientId,
          device_code: entry.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });

      const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        token_type?: string;
        scope?: string;
        error?: string;
        error_description?: string;
        interval?: number;
      };

      if (tokenJson.error === 'authorization_pending') {
        res.json({ status: 'pending', interval: entry.interval });
        return;
      }

      if (tokenJson.error === 'slow_down') {
        entry.interval = Math.min(30, Number(tokenJson.interval) || entry.interval + 5);
        res.json({ status: 'pending', interval: entry.interval });
        return;
      }

      if (!tokenJson.access_token) {
        oauthDeviceFlows.delete(flowId);
        res.json({
          status: 'error',
          error:
            tokenJson.error_description ||
            tokenJson.error ||
            'GitHub device authorization failed.',
        });
        return;
      }

      // Single-use: consume device flow immediately after obtaining token
      oauthDeviceFlows.delete(flowId);

      const userRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'nexus-studio-cli-device',
        },
      });

      if (!userRes.ok) {
        res.status(502).json({
          status: 'error',
          error: 'GitHub authorized the device, but fetching the user profile failed.',
        });
        return;
      }

      const userJson = (await userRes.json()) as GitHubSession['user'];
      const userProfile: GitHubSession['user'] = {
        login: userJson.login,
        name: userJson.name,
        avatar_url: userJson.avatar_url,
        html_url: userJson.html_url,
      };
      const sessionToken = crypto.randomBytes(32).toString('hex');
      githubSessions.set(sessionToken, {
        accessToken: tokenJson.access_token,
        user: userProfile,
        createdAt: Date.now(),
      });

      res.json({
        status: 'completed',
        sessionToken,
        user: userProfile,
        scope: tokenJson.scope || '',
      });
    } catch (err) {
      res.status(500).json({
        status: 'error',
        error: err instanceof Error ? err.message : 'GitHub device polling error.',
      });
    }
  });

  app.post('/api/github/connect-server-token', async (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const operator = await verifyFirebaseOperator(req, __dirname);
    if (!operator) {
      res.status(401).json({
        error: 'Verified Google sign-in is required to connect with the server GITHUB_TOKEN.',
      });
      return;
    }

    const serverToken = process.env.GITHUB_TOKEN?.trim();
    if (!serverToken) {
      res.status(400).json({
        error: 'GITHUB_TOKEN is not configured in Settings -> Secrets.',
      });
      return;
    }

    try {
      const userRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${serverToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'nexus-studio-oauth',
        },
      });
      if (!userRes.ok) {
        res.status(401).json({
          error: `Server GITHUB_TOKEN was rejected by GitHub (HTTP ${userRes.status}). Check token validity in Settings -> Secrets.`,
        });
        return;
      }

      const userJson = (await userRes.json()) as GitHubSession['user'];
      const sessionToken = crypto.randomBytes(32).toString('hex');
      const userProfile: GitHubSession['user'] = {
        login: userJson.login,
        name: userJson.name,
        avatar_url: userJson.avatar_url,
        html_url: userJson.html_url,
      };
      githubSessions.set(sessionToken, {
        accessToken: serverToken,
        user: userProfile,
        createdAt: Date.now(),
      });

      res.json({
        sessionToken,
        user: userProfile,
        mode: 'server_token',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to verify server GITHUB_TOKEN.',
      });
    }
  });

  const handleGitHubCallback = async (req: Request, res: Response) => {
    pruneExpiredAuthEntries();
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
    const oauthErrorDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';

    const pending = state ? oauthPendingStates.get(state) : undefined;
    if (state) {
      oauthPendingStates.delete(state);
    }

    if (oauthError) {
      const friendlyErr = oauthErrorDesc || oauthError;
      if (pending && state) {
        oauthCompletedByState.set(state, {
          status: 'error',
          error: friendlyErr,
          completedAt: Date.now(),
        });
      }
      const safeErrHtml = escapeHtmlText(friendlyErr);
      res.status(400).send(`<!doctype html>
<html>
  <head><title>GitHub Authorization Error</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <h3 style="margin: 0 0 8px;">GitHub Authorization Declined or Failed</h3>
    <p style="margin: 0 0 12px; color: #b91c1c;">${safeErrHtml}</p>
    <p style="font-size: 13px; color: #475569;">You can close this tab and return to Nexus Studio.</p>
  </body>
</html>`);
      return;
    }

    if (!code || !state || !pending) {
      res.status(400).send(
        '<!doctype html><html><body style="font-family: system-ui, sans-serif; padding: 24px;"><p>Invalid or expired GitHub OAuth state. Please close this tab and click Connect GitHub again in Nexus Studio.</p></body></html>'
      );
      return;
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: process.env.GITHUB_CLIENT_ID?.trim(),
          client_secret: process.env.GITHUB_CLIENT_SECRET?.trim(),
          code,
          redirect_uri: pending.redirectUri,
        }),
      });

      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };

      if (!tokenJson.access_token) {
        throw new Error(
          tokenJson.error_description || tokenJson.error || 'GitHub token exchange failed.'
        );
      }

      const userRes = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'nexus-studio-oauth',
        },
      });

      if (!userRes.ok) {
        throw new Error('Failed to fetch GitHub user profile.');
      }

      const userJson = (await userRes.json()) as GitHubSession['user'];
      const userProfile: GitHubSession['user'] = {
        login: userJson.login,
        name: userJson.name,
        avatar_url: userJson.avatar_url,
        html_url: userJson.html_url,
      };
      const sessionToken = crypto.randomBytes(32).toString('hex');
      githubSessions.set(sessionToken, {
        accessToken: tokenJson.access_token,
        user: userProfile,
        createdAt: Date.now(),
      });

      // Store for single-use state polling in case COOP or new-tab flow severed window.opener.
      oauthCompletedByState.set(state, {
        status: 'completed',
        sessionToken,
        user: userProfile,
        completedAt: Date.now(),
      });

      const safePayload = JSON.stringify({
        type: 'GITHUB_OAUTH_SUCCESS',
        sessionToken,
        user: userProfile,
      })
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');

      const safeLogin = escapeHtmlText(userProfile.login);
      res.send(`<!doctype html>
<html>
  <head><title>GitHub Connected</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 28px; color: #0f172a; background: #f8fafc;">
    <div style="max-width: 440px; margin: 24px auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px;">
      <h2 style="margin: 0 0 8px; font-size: 16px;">GitHub Connected as @${safeLogin}</h2>
      <p style="margin: 0; font-size: 13px; color: #475569;">
        Authentication succeeded and Nexus Studio is syncing your session automatically. You may close this tab and return to the app.
      </p>
    </div>
    <script>
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(${safePayload}, '*');
          window.close();
        }
      } catch (e) {}
    </script>
  </body>
</html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication error';
      oauthCompletedByState.set(state, {
        status: 'error',
        error: msg,
        completedAt: Date.now(),
      });
      res
        .status(500)
        .send(
          `<!doctype html><html><body style="font-family: system-ui, sans-serif; padding: 24px;"><p>GitHub OAuth failed: ${escapeHtmlText(msg)}</p><p style="font-size: 13px; color: #475569;">Close this tab and return to Nexus Studio.</p></body></html>`
        );
    }
  };

  app.get(['/auth/github/callback', '/auth/github/callback/'], handleGitHubCallback);

  app.get('/api/github/repos', async (req: Request, res: Response) => {
    const session = extractBearerSession(req);
    if (!session) {
      res.status(401).json({ error: 'GitHub sign-in required.' });
      return;
    }

    try {
      const ghRes = await fetch(
        'https://api.github.com/user/repos?sort=updated&per_page=50&affiliation=owner,collaborator',
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'nexus-studio-oauth',
          },
        }
      );

      if (!ghRes.ok) {
        res.status(ghRes.status).json({ error: 'Unable to fetch GitHub repositories.' });
        return;
      }

      const repos = (await ghRes.json()) as Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
      }>;

      res.json({
        repos: repos.map((r) => ({
          id: r.id,
          name: r.name,
          full_name: r.full_name,
          private: r.private,
          default_branch: r.default_branch,
          html_url: r.html_url,
        })),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list GitHub repos.',
      });
    }
  });

  app.post('/api/github/publish', async (req: Request, res: Response) => {
    const session = extractBearerSession(req);
    if (!session) {
      res.status(401).json({ error: 'GitHub sign-in required.' });
      return;
    }

    const {
      repoFullName,
      createNewRepo,
      newRepoName,
      isPrivate,
      commitMessage,
      files,
    } = req.body as {
      repoFullName?: string;
      createNewRepo?: boolean;
      newRepoName?: string;
      isPrivate?: boolean;
      commitMessage?: string;
      files?: { path: string; content: string }[];
    };

    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ error: 'At least one project file is required to publish.' });
      return;
    }

    const ghHeaders = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'nexus-studio-oauth',
    };

    try {
      let targetFullName = repoFullName?.trim() || '';
      let repoHtmlUrl = '';

      if (createNewRepo) {
        const cleanName = (newRepoName || '').trim().replace(/[^A-Za-z0-9._-]/g, '-');
        if (!cleanName) {
          res.status(400).json({ error: 'Valid new repository name is required.' });
          return;
        }
        const createRes = await fetch('https://api.github.com/user/repos', {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({
            name: cleanName,
            private: Boolean(isPrivate),
            auto_init: true,
            description: 'Synthesized via Nexus Studio xjterm',
          }),
        });
        if (!createRes.ok) {
          const errJson = (await createRes.json().catch(() => ({}))) as { message?: string };
          res.status(createRes.status).json({
            error: errJson.message || 'Failed to create GitHub repository.',
          });
          return;
        }
        const created = (await createRes.json()) as { full_name: string; html_url: string };
        targetFullName = created.full_name;
        repoHtmlUrl = created.html_url;
      }

      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(targetFullName)) {
        res.status(400).json({ error: 'Invalid target GitHub repository identifier.' });
        return;
      }

      const [owner, repo] = targetFullName.split('/');
      const committed: { path: string; sha: string; htmlUrl: string }[] = [];

      for (const file of files.slice(0, 30)) {
        const cleanPath = file.path
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .replace(/\.\.\//g, '');
        if (!cleanPath || cleanPath.includes('..')) continue;

        const encodedPath = cleanPath
          .split('/')
          .map((seg) => encodeURIComponent(seg))
          .join('/');

        const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;

        let existingSha: string | undefined;
        const headRes = await fetch(apiUrl, { headers: ghHeaders });
        if (headRes.ok) {
          const existing = (await headRes.json()) as { sha?: string };
          existingSha = existing.sha;
        }

        const putRes = await fetch(apiUrl, {
          method: 'PUT',
          headers: ghHeaders,
          body: JSON.stringify({
            message: commitMessage?.trim() || `Add ${cleanPath} via Nexus xjterm`,
            content: Buffer.from(file.content ?? '', 'utf-8').toString('base64'),
            ...(existingSha ? { sha: existingSha } : {}),
          }),
        });

        if (!putRes.ok) {
          const errJson = (await putRes.json().catch(() => ({}))) as { message?: string };
          throw new Error(
            `Commit failed for ${cleanPath}: ${errJson.message || putRes.statusText}`
          );
        }

        const putJson = (await putRes.json()) as {
          commit?: { sha?: string; html_url?: string };
          content?: { html_url?: string };
        };

        committed.push({
          path: cleanPath,
          sha: putJson.commit?.sha || '',
          htmlUrl: putJson.content?.html_url || putJson.commit?.html_url || '',
        });
      }

      res.json({
        repoFullName: targetFullName,
        repoHtmlUrl: repoHtmlUrl || `https://github.com/${targetFullName}`,
        committed,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'GitHub publish failed.',
      });
    }
  });

  app.post('/api/github/logout', (req: Request, res: Response) => {
    const auth = req.header('authorization') || '';
    if (auth.startsWith('Bearer ')) {
      githubSessions.delete(auth.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // ── GitHub App / OAuth Integration URLs & HMAC-SHA256 Verified Webhook Receiver ──
  const githubWebhookEvents: Array<{
    deliveryId: string;
    event: string;
    repository: string;
    sender: string;
    summary: string;
    receivedAt: string;
  }> = [];

  app.get('/api/github/integration-info', (req: Request, res: Response) => {
    const baseUrl = getAppBaseUrl(req);
    res.json({
      homepageUrl: baseUrl,
      callbackUrl: `${baseUrl}/auth/github/callback`,
      webhookUrl: `${baseUrl}/api/github/webhook`,
      appIdConfigured: Boolean(process.env.GITHUB_APP_ID?.trim()),
      oauthConfigured: Boolean(
        process.env.GITHUB_CLIENT_ID?.trim() && process.env.GITHUB_CLIENT_SECRET?.trim()
      ),
      webhookSecretConfigured: Boolean(process.env.GITHUB_WEBHOOK_SECRET?.trim()),
      serverTokenConfigured: Boolean(process.env.GITHUB_TOKEN?.trim()),
      requiredEnvSecrets: [
        'GITHUB_APP_ID',
        'GITHUB_CLIENT_ID',
        'GITHUB_CLIENT_SECRET',
        'GITHUB_WEBHOOK_SECRET',
        'GITHUB_TOKEN',
      ],
      recentWebhookEvents: githubWebhookEvents.slice(0, 15),
    });
  });

  app.post('/api/github/webhook', (req: Request, res: Response) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({
        error:
          'GITHUB_WEBHOOK_SECRET is not configured in Settings -> Secrets. Add the webhook secret before sending GitHub webhook deliveries.',
      });
      return;
    }

    const sigHeader = req.header('x-hub-signature-256') || '';
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody || !sigHeader.startsWith('sha256=')) {
      res.status(401).json({ error: 'Missing X-Hub-Signature-256 header.' });
      return;
    }

    const expected = `sha256=${crypto
      .createHmac('sha256', secret)
      .update(rawBody)
      .digest('hex')}`;
    const sigBuf = Buffer.from(sigHeader, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).json({ error: 'Invalid GitHub webhook signature.' });
      return;
    }

    const event = String(req.header('x-github-event') || 'unknown').slice(0, 64);
    const deliveryId = String(
      req.header('x-github-delivery') || `del-${Date.now().toString(36)}`
    ).slice(0, 96);
    const body = (req.body ?? {}) as {
      action?: string;
      ref?: string;
      repository?: { full_name?: string };
      sender?: { login?: string };
      head_commit?: { message?: string };
    };

    const repository = String(body.repository?.full_name || 'unknown/repo').slice(0, 140);
    const sender = String(body.sender?.login || 'github').slice(0, 80);
    const summary =
      body.head_commit?.message?.split('\n')[0]?.slice(0, 140) ||
      `${event}${body.action ? ` (${body.action})` : ''}${body.ref ? ` on ${body.ref}` : ''}`;

    githubWebhookEvents.unshift({
      deliveryId,
      event,
      repository,
      sender,
      summary,
      receivedAt: new Date().toISOString(),
    });
    if (githubWebhookEvents.length > 25) {
      githubWebhookEvents.length = 25;
    }

    res.json({ ok: true, deliveryId, event, repository });
  });

  // ── Vite Dev Middleware or Static Production Build ──
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // ── HTTP Server + Unified WebSocket Upgrade Router (/ws/live & /ws/gateway) ──
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const gatewayWss = createGatewayWebSocketServer(__dirname);

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(
      request.url || '/',
      `http://${request.headers.host || 'localhost'}`
    ).pathname;

    if (pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }

    if (pathname === '/ws/gateway') {
      gatewayWss.handleUpgrade(request, socket, head, (ws) => {
        gatewayWss.emit('connection', ws, request);
      });
      return;
    }

    socket.destroy();
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const urlObj = new URL(req.url || '/ws/live', `http://${req.headers.host || 'localhost'}`);
    const mode = urlObj.searchParams.get('mode') || 'voice';
    const voiceName = urlObj.searchParams.get('voice') || 'Zephyr';
    const targetLang = urlObj.searchParams.get('targetLang') || 'es';

    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const liveAi = getLiveClient();

      if (mode === 'translate') {
        liveSession = await liveAi.live.connect({
          model: 'gemini-4-live-translate',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode: targetLang,
              echoTargetLanguage: false,
            },
          },
          callbacks: {
            onopen: () => sendSafe({ status: 'connected', mode: 'translate', model: 'gemini-4-live-translate' }),
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                sendSafe({ inputTranscript: content.inputTranscription.text });
              }
              if (content?.outputTranscription?.text) {
                sendSafe({ outputTranscript: content.outputTranscription.text });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendSafe({ audio: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                sendSafe({ interrupted: true });
              }
            },
            onerror: (err: unknown) => {
              sendSafe({ error: err instanceof Error ? err.message : 'Live translation session error.' });
            },
            onclose: () => {
              sendSafe({ status: 'closed' });
            },
          },
        });
      } else if (mode === 'transcribe') {
        liveSession = await liveAi.live.connect({
          model: 'gemini-3.5-transcribe-live',
          config: {
            responseModalities: [Modality.TEXT],
            inputAudioTranscription: {
              languageCodes: [],
            },
          },
          callbacks: {
            onopen: () => sendSafe({ status: 'connected', mode: 'transcribe', model: 'gemini-3.5-transcribe-live' }),
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.interimInputTranscription?.text) {
                sendSafe({ interimTranscript: content.interimInputTranscription.text });
              }
              if (content?.inputTranscription?.text) {
                sendSafe({ transcript: content.inputTranscription.text });
              }
            },
            onerror: (err: unknown) => {
              sendSafe({ error: err instanceof Error ? err.message : 'Live transcription session error.' });
            },
            onclose: () => {
              sendSafe({ status: 'closed' });
            },
          },
        });
      } else {
        // Default: Real-time voice conversation (`gemini-4-live`)
        liveSession = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            systemInstruction:
              'You are the Nexus Studio live voice forensic and architecture assistant. Keep responses concise, factual, and grounded in read-only provenance discipline.',
          },
          callbacks: {
            onopen: () => sendSafe({ status: 'connected', mode: 'voice', model: 'gemini-4-live' }),
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                sendSafe({ inputTranscript: content.inputTranscription.text });
              }
              if (content?.outputTranscription?.text) {
                sendSafe({ outputTranscript: content.outputTranscription.text });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendSafe({ audio: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                sendSafe({ interrupted: true });
              }
            },
            onerror: (err: unknown) => {
              sendSafe({ error: err instanceof Error ? err.message : 'Live voice session error.' });
            },
            onclose: () => {
              sendSafe({ status: 'closed' });
            },
          },
        });
      }
    } catch (err) {
      sendSafe({
        error: err instanceof Error ? err.message : 'Failed to connect to Gemini Live API.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!liveSession) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          audio?: string;
          text?: string;
        };
        if (msg.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text && mode === 'voice') {
          liveSession.sendRealtimeInput({
            text: msg.text,
          });
        }
      } catch {
        // Ignore malformed client frame
      }
    });

    clientWs.on('close', () => {
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexus Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
