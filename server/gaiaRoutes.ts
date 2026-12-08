import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Express, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import {
  callGeminiResilient,
  PRIMARY_GEMINI_MODEL,
} from './resilientRouter.js';
import { validateSafePublicHttpsUrl } from './cloudGatewayRoutes.js';

interface VerifiedUser {
  uid: string;
  email: string;
  displayName: string;
  verifiedAt: number;
}

const verifiedCache = new Map<string, VerifiedUser>();

function loadFirebaseWebApiKey(rootDir: string): string {
  try {
    const raw = fs.readFileSync(path.resolve(rootDir, 'firebase-applet-config.json'), 'utf-8');
    return (JSON.parse(raw) as { apiKey?: string }).apiKey || '';
  } catch {
    return '';
  }
}

async function verifyRequestUser(
  req: Request,
  firebaseApiKey: string
): Promise<VerifiedUser | null> {
  const auth = req.header('authorization') || '';
  if (!auth.startsWith('Bearer ') || !firebaseApiKey) return null;
  const idToken = auth.slice(7).trim();
  if (!idToken || idToken.length > 6000) return null;

  const hash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = verifiedCache.get(hash);
  if (cached && Date.now() - cached.verifiedAt < 4 * 60 * 1000) {
    return cached;
  }

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>;
    };
    const u = json.users?.[0];
    if (!u?.localId) return null;
    const verified: VerifiedUser = {
      uid: u.localId,
      email: u.email || 'google-user',
      displayName: u.displayName || u.email || 'Operator',
      verifiedAt: Date.now(),
    };
    verifiedCache.set(hash, verified);
    return verified;
  } catch {
    return null;
  }
}

function getRequestSeed(req: Request): string | number | undefined {
  const bodySeed = (req.body as { seed?: string | number } | undefined)?.seed;
  if (bodySeed !== undefined && bodySeed !== null && bodySeed !== '') return bodySeed;
  const headerSeed = req.header('x-nexus-seed');
  return headerSeed || undefined;
}

function getErrorStatus(err: unknown): number {
  const code =
    (err as { statusCode?: number; status?: number })?.statusCode ??
    (err as { status?: number })?.status;
  if (code === 429 || code === 400 || code === 401 || code === 403 || code === 404) {
    return code;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('429') || msg.includes('resource_exhausted') ? 429 : 500;
}

const ALLOWED_TTS_VOICES = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Aoede',
  'Zephyr',
  'Leda',
  'Orus',
]);

export function registerGaiaRoutes(
  app: Express,
  getGeminiClient: () => GoogleGenAI,
  getDecisionsClient: () => GoogleGenAI,
  getTtsClient: () => GoogleGenAI,
  rootDir: string
) {
  const firebaseApiKey = loadFirebaseWebApiKey(rootDir);

  // ── 1. AICard Snippet Chain Decomposer ──
  app.post('/api/gaiassoul/decompose', async (req: Request, res: Response) => {
    try {
      const { sourceTitle, sourceContent, objective } = req.body as {
        sourceTitle?: string;
        sourceContent?: string;
        objective?: string;
      };

      const content = String(sourceContent || '').trim();
      if (!content) {
        res.status(400).json({ error: 'Provide a README, code file, or database schema to decompose into AICards.' });
        return;
      }

      const ai = getGeminiClient();
      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: PRIMARY_GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'code_notebook',
        contents: [
          `Source Title: ${String(sourceTitle || 'Untitled Dataset / Project').slice(0, 140)}`,
          objective?.trim() ? `Automation Objective: ${objective.trim().slice(0, 400)}` : '',
          '',
          'Source Structure / Schema / README:',
          content.slice(0, 18000),
        ]
          .filter(Boolean)
          .join('\n'),
        config: {
          systemInstruction: `You are GemGem inside GaiaSSoul Studio.
Decompose the provided codebase, README, dataset, or database schema into 4 to 6 clean, composable AICard modules chained into a trigger-link automation workflow.
Rules:
1. Each card must use one of these exact moduleType values: ingest, schema, transform, ffee, publish, alert.
2. Each card must use one of these exact triggerType values: manual, drive_readme, cron_daily, mesh_alert.
3. Provide concise, real, runnable TypeScript or JavaScript snippet functions (no secrets, no destructive commands, no arbitrary shell calls).
4. Chain the cards logically with short slug IDs (e.g. "card-ingest-readme", "card-schema-map", "card-ffee-inverse", "card-publish-pages") so nextCardIds forms a clean directed pipeline.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              pipelineSummary: { type: Type.STRING },
              cards: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    moduleType: { type: Type.STRING },
                    description: { type: Type.STRING },
                    snippet: { type: Type.STRING },
                    inputs: { type: Type.STRING },
                    outputs: { type: Type.STRING },
                    triggerType: { type: Type.STRING },
                    nextCardIds: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'id',
                    'name',
                    'moduleType',
                    'description',
                    'snippet',
                    'inputs',
                    'outputs',
                    'triggerType',
                    'nextCardIds',
                  ],
                },
              },
            },
            required: ['pipelineSummary', 'cards'],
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
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'AICard decomposition failed.',
      });
    }
  });

  // ── 2. √-Scaled Recursive Compression & Expansion + Inverse FF-EE Section Synthesizer ──
  app.post('/api/gaiassoul/sqrt-scale', async (req: Request, res: Response) => {
    try {
      const { projectTitle, baseContext, level } = req.body as {
        projectTitle?: string;
        baseContext?: string;
        level?: number;
      };

      const cleanContext = String(baseContext || '').trim();
      if (!cleanContext) {
        res.status(400).json({ error: 'Provide project or database context to scale.' });
        return;
      }

      const k = Math.max(0, Math.min(4, Math.round(Number(level ?? 1))));
      const scaleFactor = Number(Math.pow(Math.SQRT2, k).toFixed(3));
      const targetWords = Math.round(140 * scaleFactor);

      const ai = getGeminiClient();
      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: PRIMARY_GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'docs_workspace',
        contents: [
          `Project: ${String(projectTitle || 'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet').slice(0, 160)}`,
          `Target Recursive Scale Level k = ${k} (factor = (sqrt(2))^${k} = ${scaleFactor}x; target total length ~${targetWords} words across structured sections).`,
          '',
          'Source Context:',
          cleanContext.slice(0, 18000),
        ].join('\n'),
        config: {
          systemInstruction: `You are the GaiaSSoul Recursive √-Scale & Inverse FF-EE Compiler.
At Level 0 (1.0x), produce a tight executive compression. As k increases (1 -> 1.414x, 2 -> 2.0x, 3 -> 2.828x, 4 -> 4.0x), recursively expand and elaborate each architectural section while keeping complete structural coherence.
For each section, also assign an Inverse FF-EE harmonic specification (dominantFreq integer 1..16, phaseRad float 0..6.28, energy float 0.6..2.4, and a concise inverseFourierNote explaining how this section reconstructs time/spatial structure from spectral coefficients).
Ground everything faithfully in the supplied context without inventing credentials or unverified runtime certifications.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              scaleLevel: { type: Type.INTEGER },
              scaleFactor: { type: Type.NUMBER },
              headlineSummary: { type: Type.STRING },
              inverseFfeeSynthesis: { type: Type.STRING },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    heading: { type: Type.STRING },
                    compressedCore: { type: Type.STRING },
                    expandedBody: { type: Type.STRING },
                    dominantFreq: { type: Type.INTEGER },
                    phaseRad: { type: Type.NUMBER },
                    energy: { type: Type.NUMBER },
                    inverseFourierNote: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'heading',
                    'compressedCore',
                    'expandedBody',
                    'dominantFreq',
                    'phaseRad',
                    'energy',
                    'inverseFourierNote',
                  ],
                },
              },
            },
            required: [
              'scaleLevel',
              'scaleFactor',
              'headlineSummary',
              'inverseFfeeSynthesis',
              'sections',
            ],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({
        model: meta.modelUsed,
        routeMeta: meta,
        ...parsed,
        scaleLevel: k,
        scaleFactor,
      });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Recursive √-scale expansion failed.',
      });
    }
  });

  // ── 3. Adaptive Accessible Presenter Mode Decision (`gemini-decision-1` + style learning) ──
  app.post('/api/gaiassoul/style-decide', async (req: Request, res: Response) => {
    try {
      const { profile, contentSummary, contentType, userNote } = req.body as {
        profile?: {
          preferredMode?: string;
          captionDensity?: string;
          pacing?: string;
          voiceName?: string;
          avatarSessionsCount?: number;
          prismSessionsCount?: number;
          captionSessionsCount?: number;
        };
        contentSummary?: string;
        contentType?: string;
        userNote?: string;
      };

      const prof = profile || {};
      const preferredMode = prof.preferredMode || 'auto';

      // Respect explicit manual override immediately while still returning rationale
      if (
        preferredMode === 'lifelike_avatar' ||
        preferredMode === 'prism_orbital' ||
        preferredMode === 'accessible_captions'
      ) {
        res.json({
          model: 'profile-override',
          recommendedMode: preferredMode,
          recommendedVoice: ALLOWED_TTS_VOICES.has(prof.voiceName || '') ? prof.voiceName : 'Kore',
          recommendedPacing: prof.pacing || 'balanced',
          confidence: 1,
          rationale: `Using your saved explicit presenter preference (${preferredMode.replace('_', ' ')}). Switch to "Auto (Model Learns)" anytime to let GemGem adapt per walkthrough.`,
        });
        return;
      }

      const decisionPrompt = [
        `User learned presenter telemetry:`,
        `- Lifelike Avatar sessions completed: ${Number(prof.avatarSessionsCount ?? 0)}`,
        `- 4th-Prism Orbital sessions completed: ${Number(prof.prismSessionsCount ?? 0)}`,
        `- Accessible Captions sessions completed: ${Number(prof.captionSessionsCount ?? 0)}`,
        `- Preferred caption density: ${prof.captionDensity || 'standard'}`,
        `- Preferred pacing: ${prof.pacing || 'balanced'}`,
        `Content category: ${String(contentType || 'project walkthrough').slice(0, 80)}`,
        `Content summary: ${String(contentSummary || 'GaiaSSoul architectural overview and AICard pipeline explanation').slice(0, 1200)}`,
        userNote?.trim() ? `Operator note: ${userNote.trim().slice(0, 300)}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      let recommendedMode: 'lifelike_avatar' | 'prism_orbital' | 'accessible_captions' =
        'lifelike_avatar';
      let confidence = 0.78;
      let modelUsed = 'gemini-decision-1';

      try {
        const decisionsAi = getDecisionsClient();
        const decisionRes = await decisionsAi.decisions.create({
          model: 'gemini-decision-1',
          input: [{ type: 'text', text: decisionPrompt }] as never,
          questions: {
            presenter_mode: {
              type: 'choice',
              instructions:
                'Choose the best accessible walkthrough presentation style for this user and content.',
              criteria: {
                lifelike_avatar:
                  'Best for welcoming face-to-face project introductions, human storytelling, onboarding, or when the user favors lifelike avatar sessions.',
                prism_orbital:
                  'Best for deep mathematical, spectral Inverse FF-EE, bitwise Odia/Burmese prism, or multi-node database topology explanations.',
                accessible_captions:
                  'Best for rapid scanning, quiet/low-bandwidth environments, dense code walkthroughs, or maximum high-contrast reading focus.',
              },
            },
          } as never,
        });

        const choiceAnswer = (
          decisionRes.answers as Record<
            string,
            { choice?: string; score?: number; probability?: number }
          > | null
        )?.presenter_mode;

        if (
          choiceAnswer?.choice === 'lifelike_avatar' ||
          choiceAnswer?.choice === 'prism_orbital' ||
          choiceAnswer?.choice === 'accessible_captions'
        ) {
          recommendedMode = choiceAnswer.choice;
          confidence = Number(choiceAnswer.probability ?? choiceAnswer.score ?? 0.82);
        }
      } catch {
        // Resilient deterministic fallback using learned user session counts & content type
        modelUsed = 'heuristic-style-learner';
        const avatarCount = Number(prof.avatarSessionsCount ?? 0);
        const prismCount = Number(prof.prismSessionsCount ?? 0);
        const captionCount = Number(prof.captionSessionsCount ?? 0);
        const lower = `${contentType || ''} ${contentSummary || ''}`.toLowerCase();

        if (captionCount > avatarCount + 2 && captionCount >= prismCount) {
          recommendedMode = 'accessible_captions';
        } else if (
          lower.includes('fourier') ||
          lower.includes('prism') ||
          lower.includes('bitmask') ||
          lower.includes('schema') ||
          prismCount > avatarCount + 1
        ) {
          recommendedMode = 'prism_orbital';
        } else {
          recommendedMode = 'lifelike_avatar';
        }
      }

      const rationaleMap: Record<typeof recommendedMode, string> = {
        lifelike_avatar:
          'Selected Lifelike Studio Avatar + synchronized captions for clear face-to-face storytelling and approachable onboarding.',
        prism_orbital:
          'Selected 4th-Prism Orbital Walkthrough to highlight structural geometry, Inverse FF-EE harmonics, and relational data flows.',
        accessible_captions:
          'Selected High-Contrast Accessible Captions for maximum legibility, rapid comprehension, and low-distraction code review.',
      };

      res.json({
        model: modelUsed,
        recommendedMode,
        recommendedVoice: ALLOWED_TTS_VOICES.has(prof.voiceName || '') ? prof.voiceName : 'Kore',
        recommendedPacing: prof.pacing || 'balanced',
        confidence,
        rationale: rationaleMap[recommendedMode],
      });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'Adaptive presenter decision failed.',
      });
    }
  });

  // ── 4. Real Gemini TTS Voice Synthesis (`gemini-3.8-flash-lite-tts`, v1beta -> WAV) ──
  app.post('/api/gaiassoul/tts-narrate', async (req: Request, res: Response) => {
    try {
      const { script, voiceName, pacing } = req.body as {
        script?: string;
        voiceName?: string;
        pacing?: 'calm' | 'balanced' | 'rapid';
      };

      const cleanScript = String(script || '').trim().slice(0, 2400);
      if (!cleanScript) {
        res.status(400).json({ error: 'Provide narration text to synthesize.' });
        return;
      }

      const chosenVoice = ALLOWED_TTS_VOICES.has(voiceName || '') ? voiceName! : 'Kore';
      const paceCue =
        pacing === 'calm'
          ? 'Speak warmly, clearly, and at a calm, unhurried pace for accessibility:'
          : pacing === 'rapid'
            ? 'Speak clearly and crisply at a brisk technical briefing pace:'
            : 'Speak warmly, clearly, and naturally like a helpful studio presenter:';

      const ttsAi = getTtsClient();
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: `${paceCue}\n\n${cleanScript}`,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: chosenVoice,
              },
            },
          },
        },
      });

      const part = response.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      const audioBase64 = part?.inlineData?.data;
      if (!audioBase64) {
        res.status(502).json({ error: 'Gemini TTS returned no audio payload.' });
        return;
      }

      // Unary generateContent returns a complete 44-byte RIFF WAV (24kHz mono 16-bit)
      res.json({
        model: 'gemini-3.8-flash-lite-tts',
        voiceName: chosenVoice,
        mimeType: 'audio/wav',
        audioBase64,
      });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'TTS narration synthesis failed.',
      });
    }
  });

  // ── 5. Start-to-Finish GaiaSSoul Project & Documentation Compiler ──
  app.post('/api/gaiassoul/compile-project', async (req: Request, res: Response) => {
    try {
      const { projectTitle, memoriesSummary, aiCardsSummary, sqrtSummary } = req.body as {
        projectTitle?: string;
        memoriesSummary?: string;
        aiCardsSummary?: string;
        sqrtSummary?: string;
      };

      const title =
        String(
          projectTitle || 'GaiaSSoul: The Nexus Generation | The S.O.S from The Ethernet'
        ).slice(0, 180);

      const ai = getGeminiClient();
      const { text, meta } = await callGeminiResilient({
        ai,
        preferredModel: PRIMARY_GEMINI_MODEL,
        seed: getRequestSeed(req),
        intent: 'code_notebook',
        contents: [
          `Compile a streamlined, organized start-to-finish repository blueprint & accessible walkthrough narration for: "${title}".`,
          '',
          'Drive & Firestore Memory Context:',
          String(memoriesSummary || 'README-first Drive index & GemGem Memory Journal').slice(0, 5000),
          '',
          'AICard Workflow Modules:',
          String(aiCardsSummary || 'Modular ingest -> schema -> Inverse FF-EE -> publish -> relayd alert chain').slice(0, 4000),
          '',
          '√-Scaled & Inverse FF-EE Synthesis:',
          String(sqrtSummary || 'Multi-level compressed and expanded architecture').slice(0, 4000),
        ].join('\n'),
        config: {
          systemInstruction: `You are the GaiaSSoul Project Compiler inside Nexus Studio.
Synthesize a clean, runnable repository architecture for "${title}".
Return:
1. architectureOverview: crisp 3-4 sentence overview for developers and stakeholders.
2. narrationScript: warm, crystal-clear 110-160 word spoken walkthrough script (no markdown symbols, no bullet glyphs, pure natural speech) suitable for Gemini TTS and accessible captions.
3. modules: 3 to 5 clean source files (relative paths under src/ or docs/) with concise TypeScript/Markdown/HTML code and clear purpose.
4. cronScheduleDescription: brief explanation of how the GitHub Actions cron sync keeps Pages & Google Sites up to date.
Never include secrets, tokens, or external trackers.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              architectureOverview: { type: Type.STRING },
              narrationScript: { type: Type.STRING },
              cronScheduleDescription: { type: Type.STRING },
              modules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    language: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                  required: ['path', 'language', 'purpose', 'content'],
                },
              },
            },
            required: [
              'architectureOverview',
              'narrationScript',
              'cronScheduleDescription',
              'modules',
            ],
          },
        },
      });

      const parsed = JSON.parse((text || '{}').trim());
      res.json({
        model: meta.modelUsed,
        routeMeta: meta,
        projectTitle: title,
        ...parsed,
      });
    } catch (err) {
      res.status(getErrorStatus(err)).json({
        error: err instanceof Error ? err.message : 'GaiaSSoul project compilation failed.',
      });
    }
  });

  // ── 6. Authenticated Echo / Alexa / Google Home HTTPS Webhook Dispatch (SSRF-Guarded) ──
  app.post('/api/gaiassoul/relayd-webhook', async (req: Request, res: Response) => {
    const user = await verifyRequestUser(req, firebaseApiKey);
    if (!user) {
      res.status(401).json({ error: 'Sign in with Google to dispatch relayd assistant webhooks.' });
      return;
    }

    const { webhookUrl, targetAssistant, message, severity } = req.body as {
      webhookUrl?: string;
      targetAssistant?: string;
      message?: string;
      severity?: 'info' | 'priority' | 'sos';
    };

    const urlCheck = validateSafePublicHttpsUrl(webhookUrl || '');
    if (urlCheck.ok === false) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const cleanMessage = String(message || '').trim().slice(0, 500);
    if (!cleanMessage) {
      res.status(400).json({ error: 'Alert message is required.' });
      return;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const whRes = await fetch(urlCheck.url.toString(), {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'gaiassoul-relayd-mesh',
          assistant: String(targetAssistant || 'smart-speaker').slice(0, 40),
          severity: severity || 'info',
          message: cleanMessage,
          operatorEmail: user.email,
          timestamp: new Date().toISOString(),
        }),
      });
      clearTimeout(timer);

      res.json({
        ok: whRes.ok,
        status: whRes.status,
        targetHost: urlCheck.url.hostname,
        detail: `Webhook dispatched to ${urlCheck.url.hostname} (HTTP ${whRes.status}).`,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Assistant webhook delivery failed.',
      });
    }
  });
}
