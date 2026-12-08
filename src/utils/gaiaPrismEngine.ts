import JSZip from 'jszip';
import {
  GaiaAiCardRecord,
  GaiaMemoryRecord,
  GaiaOrbRecord,
} from './gaiaFirestore';
import { FfeeProcedureModel } from './ffeeHamiltonianEngine';

// ── 1. Deterministic 16->12 Bitwise Overlapping Odia / Burmese HSL 4th-Prism Encoder ──
// Odia consonants & vowels (U+0B05 .. U+0B39, 32 readable codepoints)
const ODIA_ALPHABET = [
  '\u0B05', '\u0B06', '\u0B07', '\u0B08', '\u0B09', '\u0B0A', '\u0B0F', '\u0B13',
  '\u0B15', '\u0B16', '\u0B17', '\u0B18', '\u0B1A', '\u0B1B', '\u0B1C', '\u0B1D',
  '\u0B1F', '\u0B20', '\u0B21', '\u0B22', '\u0B24', '\u0B25', '\u0B26', '\u0B27',
  '\u0B28', '\u0B2A', '\u0B2B', '\u0B2C', '\u0B2D', '\u0B2E', '\u0B30', '\u0B38',
];

// Burmese / Myanmar consonants (U+1000 .. U+1021, 32 readable codepoints)
const BURMESE_ALPHABET = [
  '\u1000', '\u1001', '\u1002', '\u1003', '\u1004', '\u1005', '\u1006', '\u1007',
  '\u1008', '\u100A', '\u100B', '\u100C', '\u100D', '\u100E', '\u100F', '\u1010',
  '\u1011', '\u1012', '\u1013', '\u1014', '\u1015', '\u1016', '\u1017', '\u1018',
  '\u1019', '\u101A', '\u101B', '\u101C', '\u101D', '\u101E', '\u101F', '\u1021',
];

export interface EncodedPrismOrb {
  id: string;
  label: string;
  scaleLevel: number;
  odiaGlyphs: string;
  burmeseGlyphs: string;
  bitmask12: string;
  bitmask16: string;
  hue: number;
  saturation: number;
  lightness: number;
  qrPayload: string;
  shardSlotGb: number;
}

export function encodeTextToPrismOrb(input: {
  label: string;
  content: string;
  scaleLevel?: number;
  estimatedSizeMb?: number;
}): EncodedPrismOrb {
  const bytes = new TextEncoder().encode(`${input.label}|${input.content}`);
  let acc16 = 0x5a3c;
  const words16: number[] = [];

  for (let i = 0; i < bytes.length; i += 2) {
    const hi = bytes[i] ?? 0;
    const lo = bytes[i + 1] ?? 0x55;
    const word = ((hi << 8) | lo) & 0xffff;
    words16.push(word);
    acc16 = ((acc16 << 5) ^ (acc16 >>> 3) ^ word) & 0xffff;
  }

  // Extract 6 overlapping 12-bit windows across the 16-bit stream
  const odiaChars: string[] = [];
  const burmeseChars: string[] = [];
  let combined12 = 0;
  let hueAccumulator = 0;
  let satAccumulator = 0;
  let lightAccumulator = 0;

  const sampleCount = 6;
  for (let s = 0; s < sampleCount; s++) {
    const w = words16.length > 0 ? words16[(s * 7) % words16.length] ^ (acc16 >>> s) : acc16;
    // Overlapping 16->12 bitmasks: low 12 bits & shifted high 12 bits
    const maskA = w & 0x0fff;
    const maskB = (w >>> 4) & 0x0fff;
    const overlap12 = (maskA ^ ((maskB << 2) & 0x0fff)) & 0x0fff;
    combined12 = (combined12 ^ overlap12) & 0x0fff;

    const odiaIdx = (overlap12 & 0x1f) % ODIA_ALPHABET.length;
    const burmeseIdx = ((overlap12 >>> 6) & 0x1f) % BURMESE_ALPHABET.length;
    odiaChars.push(ODIA_ALPHABET[odiaIdx]);
    burmeseChars.push(BURMESE_ALPHABET[burmeseIdx]);

    // Additive 4th-prism HSL contribution from Odia & Burmese script indices
    hueAccumulator += odiaIdx * 11.25 + burmeseIdx * 5.625;
    satAccumulator += 54 + ((overlap12 >>> 3) & 0x1f);
    lightAccumulator += 44 + ((overlap12 >>> 8) & 0x0f);
  }

  const hue = Math.round(hueAccumulator % 360);
  const saturation = Math.min(92, Math.max(48, Math.round(satAccumulator / sampleCount)));
  const lightness = Math.min(68, Math.max(40, Math.round(lightAccumulator / sampleCount)));
  const scaleLevel = Math.max(0, Math.min(8, Math.round(input.scaleLevel ?? 1)));

  const bitmask12 = `0x${combined12.toString(16).toUpperCase().padStart(3, '0')}`;
  const bitmask16 = `0x${acc16.toString(16).toUpperCase().padStart(4, '0')}`;
  const odiaGlyphs = odiaChars.join('');
  const burmeseGlyphs = burmeseChars.join('');

  // Modular 20 GB GitHub sharding slice allocation
  const rawGb =
    typeof input.estimatedSizeMb === 'number' && input.estimatedSizeMb > 0
      ? input.estimatedSizeMb / 1024
      : Math.max(0.05, Number(((bytes.length / 1024) * 0.12).toFixed(2)));
  const shardSlotGb = Math.min(20, Number(rawGb.toFixed(2)));

  const slug = input.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  const id = `orb-${slug || 'gaia'}-${combined12.toString(16).padStart(3, '0')}`;

  const qrPayload = JSON.stringify({
    v: 1,
    sys: 'GaiaSSoul',
    id,
    lbl: input.label.slice(0, 64),
    k: scaleLevel,
    m12: bitmask12,
    od: odiaGlyphs,
    my: burmeseGlyphs,
    hsl: [hue, saturation, lightness],
    gb: shardSlotGb,
  }).slice(0, 880);

  return {
    id,
    label: input.label.slice(0, 140),
    scaleLevel,
    odiaGlyphs,
    burmeseGlyphs,
    bitmask12,
    bitmask16,
    hue,
    saturation,
    lightness,
    qrPayload,
    shardSlotGb,
  };
}

// ── 2. Inverse FF-EE (Inverse Fast Fourier Euler-Enhanced) Section Synthesizer ──
export interface SqrtScaledSection {
  id: string;
  heading: string;
  compressedCore: string;
  expandedBody: string;
  dominantFreq: number;
  phaseRad: number;
  energy: number;
  inverseFourierNote: string;
}

export interface InverseFfeeSpectrum {
  samples: number[];
  peakAmplitude: number;
  eulerTorque: number;
  spectralCoherence: number;
}

export function computeInverseFfeeSpectrum(
  sections: SqrtScaledSection[],
  sampleCount = 64
): InverseFfeeSpectrum {
  if (sections.length === 0) {
    return {
      samples: new Array(sampleCount).fill(0),
      peakAmplitude: 0,
      eulerTorque: 0,
      spectralCoherence: 0,
    };
  }

  const samples: number[] = [];
  let maxAbs = 0.001;
  let totalEnergy = 0;
  let eulerRe = 0;
  let eulerIm = 0;

  for (const s of sections) {
    const e = Math.max(0.2, Number(s.energy || 1));
    const phi = Number(s.phaseRad || 0);
    totalEnergy += e;
    eulerRe += e * Math.cos(phi);
    eulerIm += e * Math.sin(phi);
  }

  for (let n = 0; n < sampleCount; n++) {
    let val = 0;
    for (let k = 0; k < sections.length; k++) {
      const sec = sections[k];
      const freq = Math.max(1, Number(sec.dominantFreq || k + 1));
      const amp = Math.max(0.2, Number(sec.energy || 1));
      const phase = Number(sec.phaseRad || 0);
      // Real part of inverse DFT with Euler rotation e^(i*(2*pi*f*n/N + phase))
      val += amp * Math.cos((2 * Math.PI * freq * n) / sampleCount + phase);
    }
    const normalized = val / sections.length;
    if (Math.abs(normalized) > maxAbs) maxAbs = Math.abs(normalized);
    samples.push(Number(normalized.toFixed(4)));
  }

  const coherence = totalEnergy > 0 ? Math.hypot(eulerRe, eulerIm) / totalEnergy : 0;
  return {
    samples,
    peakAmplitude: Number(maxAbs.toFixed(3)),
    eulerTorque: Number(Math.atan2(eulerIm, eulerRe).toFixed(3)),
    spectralCoherence: Number(Math.min(1, coherence).toFixed(3)),
  };
}

export function buildFfeeProgramFromGaiaSections(
  title: string,
  headlineSummary: string,
  sections: SqrtScaledSection[],
  cards: GaiaAiCardRecord[]
): FfeeProcedureModel {
  const palette = ['#0284c7', '#0d9488', '#d97706', '#7c3aed', '#db2777', '#059669'];
  const stages = sections.map((sec, idx) => {
    const matchingCard = cards[idx % Math.max(1, cards.length)];
    return {
      id: sec.id || `gaia-stage-${idx + 1}`,
      index: idx,
      label: sec.heading.slice(0, 48),
      role: matchingCard ? `${matchingCard.moduleType.toUpperCase()} · ${matchingCard.triggerType}` : 'Inverse FF-EE Stage',
      genus: matchingCard?.moduleType || 'ffee',
      sourceFile: matchingCard ? `src/cards/${matchingCard.id}.ts` : `docs/section_${idx + 1}.md`,
      plainExplanation: sec.compressedCore,
      technicalDetail: `${sec.expandedBody.slice(0, 260)} — ${sec.inverseFourierNote}`,
      mathEquation: `x_k[n] = \\frac{1}{N} \\sum A_k e^{i(2\\pi \\cdot ${sec.dominantFreq} n/N + ${Number(sec.phaseRad).toFixed(2)})}`,
      pythonSnippet: `import numpy as np\ndef inverse_ffee_${idx + 1}(N=64):\n    n = np.arange(N)\n    return ${Number(sec.energy).toFixed(2)} * np.exp(1j * (2 * np.pi * ${sec.dominantFreq} * n / N + ${Number(sec.phaseRad).toFixed(2)}))`,
      jsSnippet:
        matchingCard?.snippet ||
        `export function stage${idx + 1}(n, N = 64) { return ${Number(sec.energy).toFixed(2)} * Math.cos((2 * Math.PI * ${sec.dominantFreq} * n) / N + ${Number(sec.phaseRad).toFixed(2)}); }`,
      inputFromIds: idx > 0 ? [sections[idx - 1].id || `gaia-stage-${idx}`] : [],
      dominantFreq: Math.max(1, Math.min(15, Math.round(Number(sec.dominantFreq || idx + 1)))),
      eulerPhaseRad: Number(sec.phaseRad || 0),
      hamiltonianEnergy: Math.max(0.6, Math.min(2.4, Number(sec.energy || 1.1))),
      binaryOp: `IFFEE-${idx + 1}`,
      colorHex: palette[idx % palette.length],
    };
  });

  const sourceFiles = stages.map((s) => s.sourceFile);

  return {
    id: `gaiassoul-ffee-${Date.now().toString(36)}`,
    title,
    subtitle: 'Inverse FF-EE Recursive √-Scale Enclave Projection',
    plainLanguageStory:
      headlineSummary ||
      'This program projects your GaiaSSoul √-scaled sections and AICards into an interactive 3D Inverse Fast Fourier Euler-Enhanced Hamiltonian orbit.',
    synthesizedBy: 'gemini',
    sourceFiles,
    condaDependencies: ['numpy', 'scipy', 'matplotlib'],
    organizedGroups: [
      {
        genus: 'GaiaSSoul Inverse FF-EE',
        purpose: 'Reconstructs project structure across √-scaled spectral layers.',
        files: sourceFiles,
      },
    ],
    stages,
  };
}

// ── 3. README-First 3TB+ Google Drive Paginated Indexer ──
export interface DriveIndexedEntry {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  webViewLink?: string;
  isReadmePriority: boolean;
  excerpt: string;
}

export async function scanDriveReadmeFirst(
  accessToken: string,
  options: {
    queryTerm?: string;
    maxPages?: number;
    maxTextReads?: number;
    onProgress?: (msg: string) => void;
  } = {}
): Promise<{
  entries: DriveIndexedEntry[];
  totalMetadataScanned: number;
  readmeCount: number;
}> {
  const maxPages = Math.min(6, Math.max(1, options.maxPages ?? 3));
  const maxTextReads = Math.min(18, Math.max(4, options.maxTextReads ?? 12));
  const seen = new Map<string, DriveIndexedEntry>();
  let totalMetadataScanned = 0;

  const fetchQueryPages = async (qClause: string, label: string, markReadme: boolean) => {
    let pageToken: string | undefined;
    for (let p = 0; p < maxPages; p++) {
      options.onProgress?.(`Scanning ${label} (page ${p + 1})…`);
      const params = new URLSearchParams({
        q: qClause,
        pageSize: '40',
        orderBy: 'modifiedTime desc',
        includeItemsFromAllDrives: 'true',
        supportsAllDrives: 'true',
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.status === 401) throw new Error('AUTH_EXPIRED');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(
          (body as { error?: { message?: string } })?.error?.message ||
            `Drive index request failed (HTTP ${res.status}).`
        );
      }
      const data = (await res.json()) as {
        nextPageToken?: string;
        files?: Array<{
          id: string;
          name: string;
          mimeType: string;
          size?: string;
          modifiedTime?: string;
          webViewLink?: string;
        }>;
      };

      const files = data.files ?? [];
      totalMetadataScanned += files.length;
      for (const f of files) {
        if (!seen.has(f.id)) {
          const lowerName = f.name.toLowerCase();
          const isReadme =
            markReadme ||
            lowerName.includes('readme') ||
            lowerName.endsWith('.md') ||
            lowerName.endsWith('.markdown');
          seen.set(f.id, {
            id: f.id,
            name: f.name,
            mimeType: f.mimeType,
            sizeBytes: Number(f.size ?? 0),
            modifiedTime: f.modifiedTime || '',
            webViewLink: f.webViewLink,
            isReadmePriority: isReadme,
            excerpt: '',
          });
        }
      }

      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
  };

  const termFilter = options.queryTerm?.trim()
    ? ` and name contains '${options.queryTerm.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
    : '';

  // Pass 1: Strictly READMEs and Markdown files first (safe for 3TB+ Drives)
  await fetchQueryPages(
    `trashed = false and (name contains 'README' or name contains 'readme' or name contains '.md')${termFilter}`,
    'README & Markdown architecture files',
    true
  );

  // Pass 2: Google Docs, schemas, JSON/YAML/SQL/code manifests (metadata only for >256KB)
  await fetchQueryPages(
    `trashed = false and (mimeType = 'application/vnd.google-apps.document' or name contains 'schema' or name contains '.sql' or name contains '.json' or name contains '.py' or name contains '.ts')${termFilter}`,
    'Docs, schemas & project manifests',
    false
  );

  const sorted = [...seen.values()].sort((a, b) => {
    if (a.isReadmePriority !== b.isReadmePriority) return a.isReadmePriority ? -1 : 1;
    return b.modifiedTime.localeCompare(a.modifiedTime);
  });

  // Safe bounded text excerpt extraction (never bulk-download large binary archives)
  let readsDone = 0;
  for (const item of sorted) {
    if (readsDone >= maxTextReads) break;
    const isGoogleDoc = item.mimeType === 'application/vnd.google-apps.document';
    const isSmallText =
      !isGoogleDoc &&
      item.sizeBytes <= 256 * 1024 &&
      (item.mimeType.startsWith('text/') ||
        item.mimeType.includes('json') ||
        item.mimeType.includes('javascript') ||
        item.mimeType.includes('xml') ||
        /\.(md|txt|json|sql|py|ts|tsx|js|yml|yaml|html|csv)$/i.test(item.name));

    if (!isGoogleDoc && !isSmallText) {
      item.excerpt = `[Metadata-only indexed: ${item.mimeType}, ${(item.sizeBytes / (1024 * 1024)).toFixed(2)} MB — binary download skipped]`;
      continue;
    }

    try {
      options.onProgress?.(`Reading excerpt (${readsDone + 1}/${maxTextReads}): ${item.name}`);
      const url = isGoogleDoc
        ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}/export?mimeType=text/plain`
        : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.id)}?alt=media`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const text = await res.text();
        item.excerpt = text.trim().slice(0, 6000);
        readsDone++;
      }
    } catch {
      item.excerpt = '[Metadata indexed; content excerpt unavailable]';
    }
  }

  return {
    entries: sorted,
    totalMetadataScanned,
    readmeCount: sorted.filter((e) => e.isReadmePriority).length,
  };
}

// ── 4. Confirmation-Gated Google Docs Memory Journal Upsert (drive.file scope) ──
export async function upsertGaiaMemoryGoogleDoc(
  accessToken: string,
  title: string,
  bodyText: string,
  existingDocId?: string
): Promise<{ id: string; name: string; webViewLink: string }> {
  const boundary = `gaia_doc_${Date.now().toString(36)}`;
  const metadata = existingDocId
    ? { name: title }
    : { name: title, mimeType: 'application/vnd.google-apps.document' };

  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    bodyText,
    `--${boundary}--`,
  ].join('\r\n');

  const endpoint = existingDocId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingDocId)}?uploadType=multipart&fields=id,name,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink';

  const res = await fetch(endpoint, {
    method: existingDocId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(
      (errBody as { error?: { message?: string } })?.error?.message ||
        `Google Docs journal save failed (HTTP ${res.status}).`
    );
  }

  const data = (await res.json()) as { id: string; name: string; webViewLink?: string };
  return {
    id: data.id,
    name: data.name || title,
    webViewLink: data.webViewLink || `https://docs.google.com/document/d/${data.id}/edit`,
  };
}

// ── 5. GaiaSSoul Repository + HTML4/Canvas Pages + Google Sites Embed + Cron Bundle ──
export interface CompiledRepoFile {
  path: string;
  language: string;
  purpose: string;
  content: string;
}

export function buildGaiaRepositoryBundle(params: {
  projectTitle: string;
  architectureOverview: string;
  narrationScript: string;
  memories: GaiaMemoryRecord[];
  cards: GaiaAiCardRecord[];
  orbs: GaiaOrbRecord[];
  sections: SqrtScaledSection[];
  compiledModules: CompiledRepoFile[];
}): CompiledRepoFile[] {
  const {
    projectTitle,
    architectureOverview,
    narrationScript,
    memories,
    cards,
    orbs,
    sections,
    compiledModules,
  } = params;

  const totalShardGb = Number(
    orbs.reduce((sum, o) => sum + Number(o.shardSlotGb || 0), 0).toFixed(2)
  );

  const readmeContent = [
    `# ${projectTitle}`,
    '',
    architectureOverview,
    '',
    '## Modular AICard Trigger Pipeline',
    '',
    '| Card | Type | Trigger | Outputs | Next |',
    '| --- | --- | --- | --- | --- |',
    ...cards.map(
      (c) =>
        `| **${c.name}** | \`${c.moduleType}\` | \`${c.triggerType}\` | ${c.outputs || '—'} | ${c.nextCardIds.join(', ') || 'End'} |`
    ),
    '',
    '## Recursive √-Scale & Inverse FF-EE Sections',
    '',
    ...sections.flatMap((s) => [
      `### ${s.heading}`,
      `> ${s.compressedCore}`,
      '',
      s.expandedBody,
      '',
      `- **Inverse FF-EE Harmonic**: freq \`${s.dominantFreq}\`, phase \`${s.phaseRad} rad\`, energy \`${s.energy}\` — ${s.inverseFourierNote}`,
      '',
    ]),
    '## 4th-Prism Odia/Burmese Orbital Vault (20 GB GitHub Shard Budget)',
    '',
    `Allocated shard footprint: **${totalShardGb} GB / 20.00 GB** across ${orbs.length} prism orb(s).`,
    '',
    ...orbs.map(
      (o) =>
        `- **${o.label}** — Odia \`${o.odiaGlyphs}\` · Burmese \`${o.burmeseGlyphs}\` · Mask \`${o.bitmask12}\` · HSL \`(${o.hue}, ${o.saturation}%, ${o.lightness}%)\` · Shard \`${o.shardSlotGb} GB\``
    ),
    '',
    '## Accessible Walkthrough Narration Script',
    '',
    narrationScript,
    '',
    '## GemGem Persistent Memory Index',
    '',
    ...memories.map((m) => `- **${m.title}** (\`${m.sourcePath}\`, Scale k=${m.scaleLevel})`),
  ].join('\n');

  const safeOrbsJson = JSON.stringify(
    orbs.map((o) => ({
      label: o.label,
      odia: o.odiaGlyphs,
      burmese: o.burmeseGlyphs,
      bitmask12: o.bitmask12,
      hue: o.hue,
      sat: o.saturation,
      light: o.lightness,
      shardGb: o.shardSlotGb,
    }))
  ).replace(/</g, '\\u003c');

  // HTML4-compatible table/link navigation + progressive HTML5 4th-Prism Canvas Node Network
  const pagesHtml = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN" "http://www.w3.org/TR/html4/loose.dtd">
<html lang="en">
<head>
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
  <title>${projectTitle.replace(/[<>&"]/g, '')}</title>
  <style type="text/css">
    body { font-family: Arial, Helvetica, sans-serif; background: #0b1120; color: #e2e8f0; margin: 0; padding: 24px; line-height: 1.5; }
    a { color: #38bdf8; }
    .frame { max-width: 1024px; margin: 0 auto; }
    .nav { border-bottom: 1px solid #1e293b; padding-bottom: 12px; margin-bottom: 20px; }
    .nav a { margin-right: 16px; text-decoration: none; font-weight: bold; }
    .panel { background: #111827; border: 1px solid #1e293b; padding: 16px; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; }
    th, td { border: 1px solid #1e293b; padding: 8px; text-align: left; font-size: 13px; }
    th { background: #0f172a; color: #94a3b8; }
    canvas { width: 100%; height: 320px; background: #020617; border: 1px solid #1e293b; display: block; }
  </style>
</head>
<body>
  <div class="frame">
    <div class="nav">
      <a href="#overview">Overview</a>
      <a href="#prism">4th-Prism Network</a>
      <a href="#cards">AICard Pipeline</a>
      <a href="#sections">Inverse FF-EE Sections</a>
    </div>
    <div id="overview" class="panel">
      <h1>${projectTitle.replace(/[<>&"]/g, '')}</h1>
      <p>${architectureOverview.replace(/[<>&"]/g, '')}</p>
    </div>
    <div id="prism" class="panel">
      <h2>4th-Prism Odia / Burmese Orbital Canvas (Progressive HTML5 + HTML4 Fallback)</h2>
      <canvas id="gaiaPrismCanvas" width="960" height="320">HTML4 Fallback: view the orbital node table below.</canvas>
      <table>
        <tr><th>Orb</th><th>Odia</th><th>Burmese</th><th>12-Bit Mask</th><th>HSL</th><th>Shard (GB)</th></tr>
        ${orbs
          .map(
            (o) =>
              `<tr><td>${o.label.replace(/[<>&"]/g, '')}</td><td>${o.odiaGlyphs}</td><td>${o.burmeseGlyphs}</td><td><code>${o.bitmask12}</code></td><td>hsl(${o.hue}, ${o.saturation}%, ${o.lightness}%)</td><td>${o.shardSlotGb}</td></tr>`
          )
          .join('\n        ')}
      </table>
    </div>
    <div id="cards" class="panel">
      <h2>AICard Trigger Workflow</h2>
      <table>
        <tr><th>Card</th><th>Type</th><th>Trigger</th><th>Description</th></tr>
        ${cards
          .map(
            (c) =>
              `<tr><td>${c.name.replace(/[<>&"]/g, '')}</td><td>${c.moduleType}</td><td>${c.triggerType}</td><td>${c.description.replace(/[<>&"]/g, '')}</td></tr>`
          )
          .join('\n        ')}
      </table>
    </div>
    <div id="sections" class="panel">
      <h2>√-Scaled Inverse FF-EE Sections</h2>
      ${sections
        .map(
          (s) =>
            `<h3>${s.heading.replace(/[<>&"]/g, '')}</h3><p><em>${s.compressedCore.replace(/[<>&"]/g, '')}</em></p><p>${s.expandedBody.replace(/[<>&"]/g, '')}</p>`
        )
        .join('\n      ')}
    </div>
  </div>
  <script type="text/javascript">
    (function() {
      var canvas = document.getElementById('gaiaPrismCanvas');
      if (!canvas || !canvas.getContext) return;
      var ctx = canvas.getContext('2d');
      var orbs = ${safeOrbsJson};
      var t = 0;
      function draw() {
        ctx.fillStyle = '#020617';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        var cx = canvas.width / 2, cy = canvas.height / 2;
        ctx.strokeStyle = 'rgba(56,189,248,0.18)';
        for (var r = 48; r <= 144; r += 32) {
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
        }
        for (var i = 0; i < orbs.length; i++) {
          var o = orbs[i];
          var angle = t * (0.25 + (i % 3) * 0.12) + (i * Math.PI * 2) / Math.max(1, orbs.length);
          var rx = 95 + (i % 3) * 58, ry = 55 + (i % 2) * 42;
          var x = cx + Math.cos(angle) * rx;
          var y = cy + Math.sin(angle) * ry;
          ctx.fillStyle = 'hsl(' + o.hue + ',' + o.sat + '%,' + o.light + '%)';
          ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#f8fafc';
          ctx.font = '11px monospace';
          ctx.fillText(o.odia + ' ' + o.burmese + ' ' + o.bitmask12, x + 16, y + 4);
        }
        t += 0.015;
        if (window.requestAnimationFrame) window.requestAnimationFrame(draw);
      }
      draw();
    })();
  </script>
</body>
</html>`;

  const googleSitesEmbed = `<!-- Paste into Google Sites -> Insert -> Embed -> Embed code -->
<div style="font-family:system-ui,sans-serif;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden;background:#020617;color:#f8fafc;">
  <div style="padding:12px 16px;border-bottom:1px solid #1e293b;display:flex;justify-content:space-between;align-items:center;">
    <strong>${projectTitle.replace(/[<>&"]/g, '')}</strong>
    <span style="font-family:monospace;font-size:12px;color:#38bdf8;">${orbs.length} Prism Orbs · ${totalShardGb}/20 GB Shard</span>
  </div>
  <iframe
    title="${projectTitle.replace(/[<>&"]/g, '')}"
    src="https://YOUR-GITHUB-USERNAME.github.io/gaiassoul-nexus/index.html"
    style="width:100%;height:540px;border:0;"
    loading="lazy"
  ></iframe>
</div>`;

  const cronWorkflow = `name: GaiaSSoul Cron Sync & GitHub Pages Deploy

on:
  schedule:
    - cron: "0 */6 * * *"
  workflow_dispatch:
  push:
    branches: ["main"]

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: "gaiassoul-pages"
  cancel-in-progress: true

jobs:
  build_and_deploy:
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Verify GaiaSSoul 20 GB shard budget & manifest
        run: |
          node -e "const m = require('./gaiassoul-manifest.json'); console.log('GaiaSSoul shards:', m.totalShardGb, 'GB / 20 GB, AICards:', m.aiCards.length);"

      - name: Setup GitHub Pages
        uses: actions/configure-pages@v5

      - name: Upload docs artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: "./docs"

      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
`;

  const manifestJson = JSON.stringify(
    {
      projectTitle,
      generatedAt: new Date().toISOString(),
      totalShardGb,
      shardLimitGb: 20,
      aiCards: cards,
      prismOrbs: orbs,
      memoriesCount: memories.length,
    },
    null,
    2
  );

  const sanitizedCompiled = compiledModules
    .filter((m) => m.path && !m.path.startsWith('/') && !m.path.includes('..'))
    .map((m) => ({
      path: m.path,
      language: m.language || 'typescript',
      purpose: m.purpose || 'Compiled GaiaSSoul module',
      content: m.content,
    }));

  return [
    { path: 'README.md', language: 'markdown', purpose: 'Start-to-finish project documentation', content: readmeContent },
    { path: 'docs/index.html', language: 'html', purpose: 'GitHub Pages HTML4 + HTML5 4th-Prism interactive site', content: pagesHtml },
    { path: 'docs/google-sites-embed.html', language: 'html', purpose: 'Google Sites embed snippet', content: googleSitesEmbed },
    { path: '.github/workflows/gaiassoul-cron-sync.yml', language: 'yaml', purpose: 'Automated 6-hour cron Pages deployment workflow', content: cronWorkflow },
    { path: 'gaiassoul-manifest.json', language: 'json', purpose: 'AICard chain & 20 GB shard vault manifest', content: manifestJson },
    ...sanitizedCompiled,
  ];
}

export async function downloadGaiaZipBundle(
  files: CompiledRepoFile[],
  filename = 'gaiassoul-nexus-generation.zip'
): Promise<void> {
  const zip = new JSZip();
  for (const f of files) {
    zip.file(f.path, f.content);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
