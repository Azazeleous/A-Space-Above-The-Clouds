import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';
import { FunctionDeclaration, Type } from '@google/genai';
import {
  ALLOWED_CHAT_MODELS,
  callGeminiResilient,
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
} from './resilientRouter.js';
import {
  geminiKeyPool,
  KeyCycleStrategy,
  sanitizeSecretError,
} from './keyPoolManager.js';

interface FirebaseWebConfig {
  apiKey?: string;
  projectId?: string;
}

interface VerifiedOperator {
  uid: string;
  email: string;
}

const VALID_STRATEGIES = new Set<KeyCycleStrategy>([
  'failover_sticky',
  'round_robin',
  'least_used',
]);

const SINGULARITY_TOOLS: FunctionDeclaration[] = [
  {
    name: 'create_canvas_artifact',
    description:
      'Create or update an interactive live Canvas artifact (HTML/CSS/JS app, SVG illustration, Markdown document, or Python script) rendered inside the Gemini workspace split-pane.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Concise title for the Canvas artifact.',
        },
        language: {
          type: Type.STRING,
          description: 'One of: html, javascript, markdown, python, svg.',
        },
        code: {
          type: Type.STRING,
          description:
            'Complete, self-contained runnable HTML, SVG, JavaScript, Markdown, or Python content (no external secrets or unsafe network beacons).',
        },
        summary: {
          type: Type.STRING,
          description: 'Short explanation of what the Canvas builds.',
        },
      },
      required: ['title', 'language', 'code'],
    },
  },
  {
    name: 'mutate_app_workspace',
    description:
      'Dynamically adapt and customize the live Gaia / Nexus Studio application shell (title, subtitle, accent theme, density, default tab, pinned/hidden tabs, updated thought profile, or a safe sandboxed live HTML widget).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appTitle: {
          type: Type.STRING,
          description: 'Optional new application title (max 80 chars).',
        },
        appSubtitle: {
          type: Type.STRING,
          description: 'Optional subtitle or series tagline shown in the header.',
        },
        accentTheme: {
          type: Type.STRING,
          description: 'Optional accent theme: slate, teal, indigo, emerald, or amber.',
        },
        density: {
          type: Type.STRING,
          description: 'Optional layout density: comfortable or compact.',
        },
        navigateToTab: {
          type: Type.STRING,
          description:
            'Optional tab ID to switch the workspace to immediately (e.g. gaiassoul, workspace-hub, cloud-discovery, enclave-drive, notebook-compiler, doc-lab, three-arena).',
        },
        thoughtProfileAppend: {
          type: Type.STRING,
          description:
            'Optional concise insight or preference to append to the user persistent Gemini thought profile.',
        },
        customWidgetTitle: {
          type: Type.STRING,
          description: 'Optional title for a sandboxed live widget injected into the workspace banner slot.',
        },
        customWidgetHtml: {
          type: Type.STRING,
          description:
            'Optional self-contained HTML/CSS/SVG snippet rendered inside a sandboxed iframe slot in the app.',
        },
        mutationNote: {
          type: Type.STRING,
          description: 'Plain-language summary of why this live app adaptation was applied.',
        },
      },
      required: ['mutationNote'],
    },
  },
  {
    name: 'create_notebook_cells',
    description:
      'Generate structured Jupyter / Google Colab (.ipynb) notebook cells that can be run in-app or exported directly to Colab.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Notebook title.',
        },
        filename: {
          type: Type.STRING,
          description: 'Suggested snake_case filename ending in .ipynb.',
        },
        cells: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              cell_type: {
                type: Type.STRING,
                description: 'Either markdown or code.',
              },
              source: {
                type: Type.STRING,
                description: 'Full markdown or Python source.',
              },
            },
            required: ['cell_type', 'source'],
          },
        },
      },
      required: ['title', 'filename', 'cells'],
    },
  },
  {
    name: 'save_memory_engram',
    description:
      'Persist a distilled non-temporary memory engram into GemGem Firestore Memory so future Gemini sessions remember key facts, architecture decisions, or series canon.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Concise memory engram title.',
        },
        summary: {
          type: Type.STRING,
          description: 'Structured summary to persist across sessions.',
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Up to 6 short topic tags.',
        },
      },
      required: ['title', 'summary'],
    },
  },
  {
    name: 'cycle_api_key_slot',
    description:
      'Internally rotate the server-side Gemini API key pool to the next healthy configured environment slot (never exposes raw keys).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: {
          type: Type.STRING,
          description: 'Short reason for rotating the server key slot.',
        },
        strategy: {
          type: Type.STRING,
          description: 'Optional cycling strategy: failover_sticky, round_robin, or least_used.',
        },
      },
      required: ['reason'],
    },
  },
];

function loadFirebaseWebConfig(rootDir: string): FirebaseWebConfig {
  try {
    const cfgPath = path.join(rootDir, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseWebConfig;
    }
  } catch {
    // Fallback empty config
  }
  return {};
}

export async function verifyFirebaseOperator(
  req: Request,
  rootDir: string
): Promise<VerifiedOperator | null> {
  const authHeader = req.header('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192) return null;

  const cfg = loadFirebaseWebConfig(rootDir);
  if (!cfg.apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.email || !user.emailVerified) return null;
    return { uid: user.localId, email: user.email };
  } catch {
    return null;
  }
}

export function registerGeminiSingularityRoutes(app: Express, rootDir: string): void {
  // ── 1. Zero-Secret Server Key Pool Status & Internal Rotation Controls ──
  app.get('/api/gemini/key-pool/status', (_req: Request, res: Response) => {
    res.json(geminiKeyPool.getStatusSnapshot());
  });

  app.post('/api/gemini/key-pool/cycle', async (req: Request, res: Response) => {
    const operator = await verifyFirebaseOperator(req, rootDir);
    if (!operator) {
      res.status(401).json({ error: 'Verified Google sign-in required to rotate or configure the server key pool.' });
      return;
    }

    const { reason, strategy } = req.body as {
      reason?: string;
      strategy?: KeyCycleStrategy;
    };

    if (strategy && VALID_STRATEGIES.has(strategy)) {
      geminiKeyPool.setStrategy(strategy);
    }

    const snapshot = geminiKeyPool.rotateSlot(
      String(reason || `Manual rotation by ${operator.email}`).slice(0, 140)
    );
    res.json(snapshot);
  });

  // ── 2. Unified Gemini Singularity Multi-Turn Chat (Sparks, Multi-Account Context, Canvas, Live App Mutations & Internal Key Cycling) ──
  app.post('/api/gemini/singularity/chat', async (req: Request, res: Response) => {
    try {
      const {
        messages,
        model,
        sparkName,
        sparkPrompt,
        thoughtProfile,
        connectedContext,
        activeCanvas,
        enableAppTools,
        useGoogleSearch,
        forceRotateKey,
      } = req.body as {
        messages?: Array<{ role: 'user' | 'model'; text: string }>;
        model?: string;
        sparkName?: string;
        sparkPrompt?: string;
        thoughtProfile?: string;
        connectedContext?: string;
        activeCanvas?: { title?: string; language?: string; code?: string } | null;
        enableAppTools?: boolean;
        useGoogleSearch?: boolean;
        forceRotateKey?: boolean;
      };

      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'At least one message is required.' });
        return;
      }

      const selectedModel =
        model && ALLOWED_CHAT_MODELS.has(model) ? model : PRIMARY_GEMINI_MODEL;

      const systemSections = [
        'You are Gemini inside Nexus Studio (Gaia: The Nexus Generation Unified Singularity Workspace).',
        'Operate with the clarity, warmth, and structured helpfulness of the Google Gemini application while remaining grounded in the operator\'s connected multi-account Google Workspace data, GemGem persistent memory engrams, and active workspace.',
        'Never fabricate file contents, never output raw API keys or OAuth tokens, and keep forensic evidence distinctions honest.',
      ];

      if (sparkName || sparkPrompt) {
        systemSections.push(
          `\n[Active Spark Persona: ${String(sparkName || 'Custom Spark').slice(0, 120)}]\n${String(sparkPrompt || '').slice(0, 4000)}`
        );
      }

      if (thoughtProfile?.trim()) {
        systemSections.push(
          `\n[Persistent User Thought Profile & Series Identity]\n${thoughtProfile.trim().slice(0, 4000)}`
        );
      }

      if (connectedContext?.trim()) {
        systemSections.push(
          `\n[Aggregated Multi-Account Drive, Workspace & Memory Engram Singularity Context]\n${connectedContext.trim().slice(0, 16000)}`
        );
      }

      if (activeCanvas?.code?.trim()) {
        systemSections.push(
          `\n[Currently Open Canvas Artifact: "${String(activeCanvas.title || 'Untitled').slice(0, 120)}" (${String(activeCanvas.language || 'html')})]\n${activeCanvas.code.slice(0, 8000)}`
        );
      }

      if (enableAppTools !== false && !useGoogleSearch) {
        systemSections.push(
          '\n[Live Workspace Capabilities]\nYou have structured tools available:\n- Call `create_canvas_artifact` whenever the user asks to build, visualize, draft, or iterate on an interactive HTML app, SVG diagram, Markdown doc, or Python script.\n- Call `mutate_app_workspace` when the user asks you to adapt, customize, restyle, rename, navigate, or inject a live sandboxed dashboard widget into this application.\n- Call `create_notebook_cells` when the user asks for a Jupyter or Google Colab notebook.\n- Call `save_memory_engram` when the user shares an important decision, project memory, or series lore to remember permanently.\n- Call `cycle_api_key_slot` when asked to rotate the server API key pool or adjust its cycling strategy.\nAlways accompany any tool call with a concise, helpful response.'
        );
      }

      const contents = messages.slice(-24).map((m) => ({
        role: m.role === 'model' ? 'model' : 'user',
        parts: [{ text: String(m.text ?? '').slice(0, 16000) }],
      }));

      const config: Record<string, unknown> = {
        systemInstruction: systemSections.join('\n'),
      };

      // Note: Do not mix custom functionDeclarations with googleSearch in the same single call
      if (useGoogleSearch && selectedModel === PRIMARY_GEMINI_MODEL) {
        config.tools = [{ googleSearch: {} }];
      } else if (enableAppTools !== false) {
        config.tools = [{ functionDeclarations: SINGULARITY_TOOLS }];
      }

      const { result, slot } = await geminiKeyPool.executeWithKeyPool(
        async (ai) => {
          return callGeminiResilient({
            ai,
            preferredModel: selectedModel,
            contents,
            config,
            intent: useGoogleSearch ? 'help_search' : 'general',
          });
        },
        { forceRotate: Boolean(forceRotateKey) }
      );

      const rawCalls = result.response?.functionCalls ?? [];
      const actions: Array<{ name: string; args: Record<string, unknown> }> = [];
      let keyPoolUpdated: ReturnType<typeof geminiKeyPool.getStatusSnapshot> | null = null;

      for (const call of rawCalls) {
        if (!call?.name) continue;
        const args = (call.args ?? {}) as Record<string, unknown>;
        if (call.name === 'cycle_api_key_slot') {
          const strat = String(args.strategy || '') as KeyCycleStrategy;
          if (VALID_STRATEGIES.has(strat)) {
            geminiKeyPool.setStrategy(strat);
          }
          keyPoolUpdated = geminiKeyPool.rotateSlot(
            String(args.reason || 'Rotated by Gemini assistant tool call')
          );
        }
        actions.push({ name: call.name, args });
      }

      let finalText = result.text?.trim() || '';
      if (!finalText && actions.length > 0) {
        const summaries = actions.map((a) => {
          if (a.name === 'create_canvas_artifact') {
            return `Opened Canvas "${String(a.args.title || 'Artifact')}" (${String(a.args.language || 'html')}).`;
          }
          if (a.name === 'mutate_app_workspace') {
            return `Applied live workspace update: ${String(a.args.mutationNote || 'Workspace customized')}.`;
          }
          if (a.name === 'create_notebook_cells') {
            return `Compiled Colab/Jupyter notebook "${String(a.args.title || 'Notebook')}" ready to run or export.`;
          }
          if (a.name === 'save_memory_engram') {
            return `Saved persistent memory engram "${String(a.args.title || 'Memory')}".`;
          }
          if (a.name === 'cycle_api_key_slot') {
            return `Rotated server key pool to ${keyPoolUpdated?.activeSlotId || 'next healthy slot'}.`;
          }
          return `Executed ${a.name}.`;
        });
        finalText = summaries.join(' ');
      }

      res.json({
        text: finalText,
        model: result.meta.modelUsed,
        groundingSources: result.meta.groundingSources,
        actions,
        keyPoolSlot: slot,
        keyPoolStatus: keyPoolUpdated || geminiKeyPool.getStatusSnapshot(),
      });
    } catch (err) {
      const msg = sanitizeSecretError(err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: msg });
    }
  });

  // ── 3. Free-Tier Generative Canvas Artwork (SVG) & Programmable Animated Video Storyboard (HTML5 Canvas + WebM Capture) ──
  app.post('/api/gemini/singularity/media', async (req: Request, res: Response) => {
    try {
      const { prompt, kind, aspectRatio, durationSeconds, stylePreset } = req.body as {
        prompt?: string;
        kind?: 'image_svg' | 'video_canvas';
        aspectRatio?: '16:9' | '1:1' | '9:16';
        durationSeconds?: number;
        stylePreset?: string;
      };

      if (!prompt?.trim()) {
        res.status(400).json({ error: 'A creative prompt is required.' });
        return;
      }

      const mode = kind === 'video_canvas' ? 'video_canvas' : 'image_svg';
      const ar = aspectRatio || '16:9';
      const dur = Math.max(4, Math.min(20, Math.round(Number(durationSeconds || 8))));
      const style = String(stylePreset || 'Cinematic Gaia Architectural').slice(0, 80);

      const { result, slot } = await geminiKeyPool.executeWithKeyPool(async (ai) => {
        if (mode === 'image_svg') {
          return callGeminiResilient({
            ai,
            preferredModel: PRIMARY_GEMINI_MODEL,
            intent: 'media_3d',
            contents: `Create a rich, high-craft vector visual composition as standalone SVG for:\nPrompt: ${prompt.trim().slice(0, 2000)}\nStyle: ${style}\nAspect Ratio: ${ar}`,
            config: {
              systemInstruction:
                'You are a master vector illustrator and visual art director. Produce a clean, detailed, self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="..."> artwork with layered gradients, lighting, geometry, and crisp typography if appropriate. Never include <script> tags, external URLs, or event handlers inside the SVG.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  caption: { type: Type.STRING },
                  palette: { type: Type.ARRAY, items: { type: Type.STRING } },
                  svgMarkup: {
                    type: Type.STRING,
                    description: 'Complete standalone <svg ...>...</svg> markup with no scripts or external hrefs.',
                  },
                },
                required: ['title', 'caption', 'palette', 'svgMarkup'],
              },
            },
          });
        }

        return callGeminiResilient({
          ai,
          preferredModel: PRIMARY_GEMINI_MODEL,
          intent: 'media_3d',
          contents: `Create a smooth, self-contained HTML5 <canvas> animated motion storyboard/explainer video for:\nPrompt: ${prompt.trim().slice(0, 2000)}\nStyle: ${style}\nAspect Ratio: ${ar}\nDuration: ${dur} seconds`,
          config: {
            systemInstruction:
              'You are a motion graphics engineer. Build a complete, self-contained HTML5 document containing a full-bleed <canvas id="stage"> animated at 60fps via requestAnimationFrame across distinct narrative scenes over the target duration, with crisp vector motion, particle/lighting fields, scene subtitle overlays, and a clean looping timeline. Do not use external CDN scripts, external images, or network requests. Keep all code inline and valid.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                narrationScript: { type: Type.STRING },
                scenes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      timecode: { type: Type.STRING },
                      headline: { type: Type.STRING },
                      visualCue: { type: Type.STRING },
                    },
                    required: ['timecode', 'headline', 'visualCue'],
                  },
                },
                htmlCanvasDocument: {
                  type: Type.STRING,
                  description: 'Complete self-contained HTML5 document with animated <canvas id="stage">.',
                },
              },
              required: ['title', 'narrationScript', 'scenes', 'htmlCanvasDocument'],
            },
          },
        });
      });

      const parsed = JSON.parse((result.text || '{}').trim());
      if (mode === 'image_svg' && typeof parsed.svgMarkup === 'string') {
        // Strip any unexpected script tags defensively
        parsed.svgMarkup = parsed.svgMarkup
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/\son[a-z]+\s*=/gi, ' data-blocked=');
      }

      res.json({
        kind: mode,
        model: result.meta.modelUsed,
        aspectRatio: ar,
        durationSeconds: dur,
        keyPoolSlot: slot,
        ...parsed,
      });
    } catch (err) {
      const msg = sanitizeSecretError(err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: msg });
    }
  });

  // ── 4. Free-Tier Multi-Phase Grounded Deep Research (`gemini-4-hydrogen` + Google Search Grounding) ──
  app.post('/api/gemini/singularity/deep-research', async (req: Request, res: Response) => {
    try {
      const { topic, workspaceContext, depth } = req.body as {
        topic?: string;
        workspaceContext?: string;
        depth?: 'focused' | 'comprehensive';
      };

      if (!topic?.trim()) {
        res.status(400).json({ error: 'A research topic or question is required.' });
        return;
      }

      const cleanTopic = topic.trim().slice(0, 2000);
      const ctxBlock = workspaceContext?.trim()
        ? `\n\nInternal Multi-Account Workspace & Memory Context:\n${workspaceContext.trim().slice(0, 6000)}`
        : '';

      // Phase 1: Structured Research Plan
      const phase1 = await geminiKeyPool.executeWithKeyPool(async (ai) =>
        callGeminiResilient({
          ai,
          preferredModel: PRIMARY_GEMINI_MODEL,
          intent: 'help_search',
          contents: `Create a focused 4-step Deep Research plan for:\n"${cleanTopic}"${ctxBlock}`,
          config: {
            systemInstruction:
              'You are a Principal Research Planner. Break the user topic into 4 concrete, verifiable investigation sub-questions and specify what evidence or comparison tables the final report should include.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reportTitle: { type: Type.STRING },
                planSteps: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      step: { type: Type.INTEGER },
                      angle: { type: Type.STRING },
                      searchFocus: { type: Type.STRING },
                    },
                    required: ['step', 'angle', 'searchFocus'],
                  },
                },
              },
              required: ['reportTitle', 'planSteps'],
            },
          },
        })
      );

      const plan = JSON.parse((phase1.result.text || '{}').trim()) as {
        reportTitle?: string;
        planSteps?: Array<{ step: number; angle: string; searchFocus: string }>;
      };

      const planOutline = (plan.planSteps ?? [])
        .map((s) => `${s.step}. ${s.angle} — Focus: ${s.searchFocus}`)
        .join('\n');

      // Phase 2: Live Google Search Grounded Deep Synthesis
      const phase2 = await geminiKeyPool.executeWithKeyPool(async (ai) =>
        callGeminiResilient({
          ai,
          preferredModel: PRIMARY_GEMINI_MODEL,
          intent: 'help_search',
          contents: `Execute a ${depth === 'comprehensive' ? 'comprehensive' : 'focused'} web-grounded Deep Research briefing on:\n"${cleanTopic}"\n\nFollow this research plan:\n${planOutline}${ctxBlock}\n\nDeliver a well-structured Markdown report with:\n1. Executive Summary\n2. Detailed Analysis across each research angle\n3. Structured Comparison / Evidence Table\n4. Actionable Next Steps for Gaia / Nexus Studio\nCite facts grounded in Google Search results and distinguish verified web sources from internal workspace notes.`,
          config: {
            systemInstruction:
              'You are Gemini Deep Research running live Google Search grounded synthesis. Be thorough, accurate, well-structured in clean Markdown, and never invent citations.',
            tools: [{ googleSearch: {} }],
          },
        })
      );

      res.json({
        reportTitle: plan.reportTitle || cleanTopic,
        planSteps: plan.planSteps ?? [],
        reportMarkdown: phase2.result.text,
        groundingSources: phase2.result.meta.groundingSources,
        model: phase2.result.meta.modelUsed,
        keyPoolSlot: phase2.slot,
      });
    } catch (err) {
      const msg = sanitizeSecretError(err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: msg });
    }
  });

  // ── 5. Embedded AI Studio Prompt, System & JSON Schema Workbench ──
  app.post('/api/gemini/singularity/aistudio-run', async (req: Request, res: Response) => {
    const started = Date.now();
    try {
      const {
        model,
        systemInstruction,
        prompt,
        temperature,
        useGoogleSearch,
        jsonMode,
      } = req.body as {
        model?: string;
        systemInstruction?: string;
        prompt?: string;
        temperature?: number;
        useGoogleSearch?: boolean;
        jsonMode?: boolean;
      };

      if (!prompt?.trim()) {
        res.status(400).json({ error: 'Prompt input is required.' });
        return;
      }

      const selectedModel =
        model && ALLOWED_CHAT_MODELS.has(model)
          ? model
          : model === FALLBACK_GEMINI_MODEL
            ? FALLBACK_GEMINI_MODEL
            : PRIMARY_GEMINI_MODEL;

      const config: Record<string, unknown> = {};
      if (systemInstruction?.trim()) {
        config.systemInstruction = systemInstruction.trim().slice(0, 8000);
      }
      if (typeof temperature === 'number' && Number.isFinite(temperature)) {
        config.temperature = Math.max(0, Math.min(2, temperature));
      }
      if (jsonMode && !useGoogleSearch) {
        config.responseMimeType = 'application/json';
      }
      if (useGoogleSearch && selectedModel === PRIMARY_GEMINI_MODEL) {
        config.tools = [{ googleSearch: {} }];
      }

      const { result, slot } = await geminiKeyPool.executeWithKeyPool(async (ai) =>
        callGeminiResilient({
          ai,
          preferredModel: selectedModel,
          contents: prompt.trim().slice(0, 24000),
          config,
          intent: useGoogleSearch ? 'help_search' : 'general',
        })
      );

      res.json({
        text: result.text,
        model: result.meta.modelUsed,
        latencyMs: Date.now() - started,
        groundingSources: result.meta.groundingSources,
        keyPoolSlot: slot,
      });
    } catch (err) {
      const msg = sanitizeSecretError(err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: msg });
    }
  });

  // ── 6. Shared Browser Tab Vision Indexer (Free-Tier Multimodal -> MHTML Memory Archive) ──
  app.post('/api/gemini/singularity/tab-vision', async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType, tabLabel } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        tabLabel?: string;
      };

      const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
      const cleanMime = typeof mimeType === 'string' && allowedMimes.has(mimeType)
        ? mimeType
        : 'image/jpeg';

      if (
        typeof imageBase64 !== 'string' ||
        imageBase64.length < 64 ||
        imageBase64.length > 6_000_000 ||
        !/^[A-Za-z0-9+/=]+$/.test(imageBase64)
      ) {
        res.status(400).json({ error: 'Valid base64 image frame is required (max 6MB).' });
        return;
      }

      const safeLabel = typeof tabLabel === 'string' ? tabLabel.trim().slice(0, 140) : 'Shared Browser Tab';

      const { result, slot } = await geminiKeyPool.executeWithKeyPool(async (ai) => {
        const response = await ai.models.generateContent({
          model: PRIMARY_GEMINI_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: imageBase64,
                },
              },
              {
                text: `Analyze this shared browser tab screenshot (${safeLabel}) for the Gaia Nexus Studio MHTML Memory Archive. Extract a crisp title, a 2-3 sentence summary, key readable text from the page, and up to 8 key entities/topics. Redact any visible passwords or API keys.`,
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                summary: { type: Type.STRING },
                extractedText: { type: Type.STRING },
                keyEntities: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['title', 'summary', 'extractedText', 'keyEntities'],
            },
          },
        });
        return response.text ?? '{}';
      });

      const parsed = JSON.parse(result) as {
        title?: string;
        summary?: string;
        extractedText?: string;
        keyEntities?: string[];
      };

      res.json({
        title: String(parsed.title || safeLabel).slice(0, 160),
        summary: String(parsed.summary || '').slice(0, 1500),
        extractedText: String(parsed.extractedText || '').slice(0, 8000),
        keyEntities: Array.isArray(parsed.keyEntities)
          ? parsed.keyEntities.map((e) => String(e).slice(0, 64)).slice(0, 10)
          : [],
        keyPoolSlot: slot,
      });
    } catch (err) {
      const msg = sanitizeSecretError(err);
      const status = (err as { statusCode?: number })?.statusCode || 500;
      res.status(status).json({ error: msg });
    }
  });
}

