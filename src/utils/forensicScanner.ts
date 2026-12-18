import { FORENSIC_SEARCH_LEXICON } from '../data/forensicBaseline';
import {
  ErdColumn,
  ErdRelationship,
  ErdTable,
  GitEvidenceRecord,
  KeywordHit,
  ParsedSqlTable,
  RedactionCategory,
  ScannedArtifact,
  SensitivityLevel,
} from '../types/forensics';

const TEXT_EXTENSIONS = new Set([
  'md',
  'txt',
  'sh',
  'bash',
  'zsh',
  'py',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'jsonl',
  'yaml',
  'yml',
  'toml',
  'ini',
  'cfg',
  'conf',
  'meta',
  'sql',
  'html',
  'htm',
  'xml',
  'csv',
  'log',
  'env',
  'service',
  'dockerfile',
  'makefile',
  'gitignore',
]);

const DB_EXTENSIONS = new Set(['db', 'sqlite', 'sqlite3', 'sql']);

interface RedactionRule {
  category: RedactionCategory;
  pattern: RegExp;
  replacement: string;
}

const REDACTION_RULES: RedactionRule[] = [
  {
    category: 'PRIVATE_KEY',
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED — PRIVATE_KEY]',
  },
  {
    category: 'API_KEY',
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    replacement: '[REDACTED — API_KEY]',
  },
  {
    category: 'OAUTH_TOKEN',
    pattern:
      /\b(?:ya29\.[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{16,}|oauth[_-]?token\s*[:=]\s*["']?[^\s"']{8,}["']?)/gi,
    replacement: '[REDACTED — OAUTH_TOKEN]',
  },
  {
    category: 'CREDENTIAL',
    pattern:
      /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[^\s"',;]{4,}["']?/gi,
    replacement: '[REDACTED — CREDENTIAL]',
  },
  {
    category: 'COOKIE',
    pattern: /\b(?:Set-Cookie|Cookie)\s*:\s*[^\r\n]+/gi,
    replacement: '[REDACTED — COOKIE]',
  },
  {
    category: 'SSN',
    pattern: /\b\d{3}([- ])\d{2}\1\d{4}\b/g,
    replacement: '[REDACTED — SSN]',
  },
  {
    category: 'PII',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED — PII_EMAIL]',
  },
];

export function redactSensitiveText(input: string): {
  text: string;
  redactionCount: number;
  categories: Set<RedactionCategory>;
} {
  let output = input;
  let redactionCount = 0;
  const categories = new Set<RedactionCategory>();

  for (const rule of REDACTION_RULES) {
    output = output.replace(rule.pattern, () => {
      redactionCount += 1;
      categories.add(rule.category);
      return rule.replacement;
    });
  }

  return { text: output, redactionCount, categories };
}

export function detectSensitiveColumnName(
  columnName: string
): RedactionCategory | undefined {
  const lower = columnName.toLowerCase();
  if (/private_key|priv_key|ssh_key|adb_key|pem/.test(lower)) {
    return 'PRIVATE_KEY';
  }
  if (/api_key|apikey|gemini_key|openai_key/.test(lower)) {
    return 'API_KEY';
  }
  if (/oauth|access_token|refresh_token|bearer|id_token/.test(lower)) {
    return 'OAUTH_TOKEN';
  }
  if (/cookie|session_token|csrf/.test(lower)) {
    return 'COOKIE';
  }
  if (/ssn|social_security/.test(lower)) {
    return 'SSN';
  }
  if (/password|passwd|pwd|secret|credential|auth_token/.test(lower)) {
    return 'CREDENTIAL';
  }
  if (/email|phone|address|serial|imei|mac_addr/.test(lower)) {
    return 'PII';
  }
  return undefined;
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getFileExtension(name: string): string {
  const lower = name.toLowerCase();
  if (lower === 'head' || lower === 'config') return 'git';
  const parts = lower.split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function matchSpecificTargets(path: string): string[] {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  const matched: string[] = [];

  if (normalized.includes('nexus_core_readme.md')) matched.push('miss-readme');
  if (normalized.includes('nexus-bridge/nexus_core')) matched.push('miss-bridge-core');
  if (normalized.includes('gaiaswindow_complete')) matched.push('miss-gaiaswindow');
  if (normalized.includes('/home/æ/') || normalized.includes('home/ae/'))
    matched.push('miss-ae-root');
  if (normalized.includes('sovereign-link-bootstrap.sh')) matched.push('miss-bootstrap');
  if (normalized.includes('verify-sovereign-link.sh')) matched.push('miss-verify-script');
  if (
    normalized.endsWith('.db') ||
    normalized.endsWith('.sqlite') ||
    normalized.endsWith('.sqlite3') ||
    normalized.includes('irdatabase') ||
    normalized.endsWith('.sql')
  ) {
    matched.push('miss-irdb');
  }
  if (
    normalized.endsWith('.jsonl') ||
    normalized.endsWith('.meta') ||
    normalized.includes('manifest') ||
    normalized.includes('ledger') ||
    normalized.endsWith('.yaml') ||
    normalized.endsWith('.yml')
  ) {
    matched.push('miss-ledgers');
  }
  if (normalized.includes('.git/')) {
    matched.push('miss-git');
  }

  return matched;
}

/**
 * Extracts CREATE TABLE DDL statements read-only from .sql files OR
 * from raw SQLite database binary pages (sqlite_master stores DDL in UTF-8).
 */
export function extractSqlTablesReadOnly(
  rawText: string,
  sourcePath: string
): ParsedSqlTable[] {
  const tables: ParsedSqlTable[] = [];
  const regex =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"'\[]?([A-Za-z_][A-Za-z0-9_]*)[`"'\]]?\s*\(([\s\S]*?)\)\s*(?:;|WITHOUT\s+ROWID|$)/gi;

  let match: RegExpExecArray | null;
  const seen = new Set<string>();

  while ((match = regex.exec(rawText)) !== null) {
    const tableName = match[1];
    const body = match[2];
    if (!tableName || seen.has(tableName.toLowerCase())) continue;
    seen.add(tableName.toLowerCase());

    const fkMap = new Map<string, string>();
    const fkRegex =
      /FOREIGN\s+KEY\s*\(\s*[`"'\[]?([A-Za-z_][A-Za-z0-9_]*)[`"'\]]?\s*\)\s*REFERENCES\s+[`"'\[]?([A-Za-z_][A-Za-z0-9_]*)[`"'\]]?/gi;
    let fkMatch: RegExpExecArray | null;
    while ((fkMatch = fkRegex.exec(body)) !== null) {
      fkMap.set(fkMatch[1].toLowerCase(), fkMatch[2]);
    }

    const columns: ParsedSqlTable['columns'] = [];
    const lines = body
      .split(/,(?![^(]*\))/)
      .map((line) => line.trim())
      .filter(Boolean);

    for (const line of lines) {
      if (
        /^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(line)
      ) {
        continue;
      }
      const colMatch = line.match(
        /^[`"'\[]?([A-Za-z_][A-Za-z0-9_]*)[`"'\]]?\s+([A-Za-z0-9_()+]+)/
      );
      if (!colMatch) continue;

      const colName = colMatch[1];
      const dataType = colMatch[2].toUpperCase();
      const inlineRefMatch = line.match(
        /REFERENCES\s+[`"'\[]?([A-Za-z_][A-Za-z0-9_]*)[`"'\]]?/i
      );
      const refTable =
        inlineRefMatch?.[1] ?? fkMap.get(colName.toLowerCase());

      columns.push({
        name: colName,
        dataType,
        isPrimaryKey: /PRIMARY\s+KEY/i.test(line),
        isForeignKey: Boolean(refTable),
        referencesTable: refTable,
        redacted: detectSensitiveColumnName(colName),
      });
    }

    if (columns.length > 0) {
      tables.push({ tableName, sourcePath, columns });
    }
  }

  return tables;
}

function parseGitMetadataReadOnly(
  path: string,
  text: string
): GitEvidenceRecord | undefined {
  const lower = path.toLowerCase();
  if (!lower.includes('.git/')) return undefined;

  if (lower.endsWith('.git/head')) {
    return {
      sourcePath: path,
      headRef: text.trim().slice(0, 120),
      commits: [],
    };
  }

  if (lower.includes('.git/logs/')) {
    const commits: GitEvidenceRecord['commits'] = [];
    const lines = text.split(/\r?\n/).filter(Boolean);
    for (const line of lines.slice(0, 80)) {
      const m = line.match(
        /^([0-9a-f]{40})\s+([0-9a-f]{40})\s+.*?\s(\d{9,12})\s[+-]\d{4}\t(.*)$/i
      );
      if (m) {
        const epochSec = Number(m[3]);
        const iso = Number.isFinite(epochSec)
          ? new Date(epochSec * 1000).toISOString()
          : undefined;
        const safeSummary = redactSensitiveText(m[4]).text;
        commits.push({
          parentSha: m[1],
          sha: m[2],
          timestamp: iso,
          summary: safeSummary,
        });
      }
    }
    if (commits.length > 0) {
      return { sourcePath: path, commits };
    }
  }

  return undefined;
}

export interface RawArtifactInput {
  path: string;
  name: string;
  mimeType?: string;
  byteSize: number;
  lastModifiedIso: string;
  createdIso?: string;
  buffer: ArrayBuffer;
  sourceOrigin: 'local' | 'google_drive' | 'nexus_studio';
  driveFileId?: string;
  driveReportedSha256?: string;
  extraNotes?: string;
}

function detectHiddenArtifact(path: string, name: string): boolean {
  const segments = path.replace(/\\/g, '/').split('/');
  return (
    name.startsWith('.') ||
    segments.some((seg) => seg.startsWith('.') && seg.length > 1) ||
    /(^|\/)(_hidden|_private|hidden|secret|shadow)(\/|\.|$)/i.test(path)
  );
}

function detectEnclaveArtifact(path: string, decodedText: string): boolean {
  const combined = `${path}\n${decodedText.slice(0, 60_000)}`;
  return /\b(enclave|securefs|airgap|air-gap|sovereign[-_ ]link|sealed[-_ ]vault|zero[-_ ]trust|trusted[-_ ]execution|tee[-_ ]enclave|nexus[-_ ]enclave)\b/i.test(
    combined
  );
}

function detectCriticalArtifact(
  path: string,
  ext: string,
  matchedTargets: string[],
  extractedTablesCount: number,
  isEnclave: boolean
): boolean {
  if (matchedTargets.length > 0 || extractedTablesCount > 0 || isEnclave) {
    return true;
  }
  return /(readme|architecture|spec|schema|manifest|ledger|bootstrap|verify|core|fusion|synapse|kernel|irdatabase|provenance)/i.test(
    path
  ) || ['sql', 'sqlite', 'sqlite3', 'db', 'sh', 'jsonl', 'meta'].includes(ext);
}

function extractDocumentReferences(decodedText: string, selfName: string): string[] {
  const refs = new Set<string>();
  const sample = decodedText.slice(0, 120_000);

  // 1. Markdown links [label](target)
  const mdLinkRegex = /\[[^\]]+\]\(([^)#\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdLinkRegex.exec(sample)) !== null) {
    const target = m[1].trim();
    if (target && !/^https?:\/\//i.test(target) && !target.startsWith('mailto:')) {
      refs.add(target);
    }
  }

  // 2. ES / TS / Python imports & shell source commands
  const importRegex =
    /(?:import\s+.*?from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\s)(?:source|\.)\s+([^\s;|&"']+\.(?:sh|bash|env|conf)))/gm;
  while ((m = importRegex.exec(sample)) !== null) {
    const target = (m[1] || m[2] || m[3] || '').trim();
    if (target && (target.startsWith('.') || target.includes('/') || /\.[a-z0-9]{1,8}$/i.test(target))) {
      refs.add(target);
    }
  }

  // 3. Explicit filenames referenced in docs/configs/scripts
  const fileRefRegex =
    /\b([A-Za-z0-9_.-]+\.(?:md|sh|py|ts|tsx|js|json|jsonl|yaml|yml|sql|sqlite|sqlite3|db|meta|rst|conf|cfg))\b/g;
  while ((m = fileRefRegex.exec(sample)) !== null) {
    const candidate = m[1].trim();
    if (candidate.toLowerCase() !== selfName.toLowerCase()) {
      refs.add(candidate);
    }
  }

  return Array.from(refs).slice(0, 30);
}

export async function scanRawArtifactReadOnly(
  input: RawArtifactInput,
  indexSeed = 0
): Promise<ScannedArtifact> {
  const relPath = input.path;
  const ext = getFileExtension(input.name);
  const buffer = input.buffer;
  const sha256 = await computeSha256Hex(buffer);
  const driveSha256Match = input.driveReportedSha256
    ? input.driveReportedSha256.toLowerCase() === sha256.toLowerCase()
    : undefined;

  const isTextLike =
    TEXT_EXTENSIONS.has(ext) ||
    relPath.toLowerCase().includes('.git/') ||
    Boolean(input.mimeType?.startsWith('text/')) ||
    input.mimeType === 'application/json' ||
    input.mimeType === 'application/x-sh' ||
    input.mimeType === 'application/javascript';
  const isDbLike =
    DB_EXTENSIONS.has(ext) ||
    input.mimeType === 'application/vnd.sqlite3' ||
    input.mimeType === 'application/x-sqlite3';

  let keywordHits: KeywordHit[] = [];
  let redactionCount = 0;
  const detectedSecretCategories = new Set<RedactionCategory>();
  let extractedTables: ParsedSqlTable[] = [];
  let gitEvidence: GitEvidenceRecord | undefined;
  let notes = 'Binary or non-text artifact hashed read-only without execution.';
  let decodedSample = '';
  let extractedReferences: string[] = [];
  let excerptPreview: string | undefined;

  if (isTextLike || isDbLike) {
    const slice =
      buffer.byteLength > 2_500_000 ? buffer.slice(0, 2_500_000) : buffer;
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
    decodedSample = decoded;

    if (isDbLike) {
      const isSqliteMagic = decoded.startsWith('SQLite format 3');
      extractedTables = extractSqlTablesReadOnly(decoded, relPath);
      notes = isSqliteMagic
        ? `SQLite 3 header verified read-only. Extracted ${extractedTables.length} table definition(s).`
        : `SQL/Database artifact inspected read-only. Extracted ${extractedTables.length} table definition(s).`;
    } else {
      notes =
        'Text/source artifact scanned read-only with automated secret redaction.';
      extractedReferences = extractDocumentReferences(decoded, input.name);
      const previewRedacted = redactSensitiveText(decoded.slice(0, 900).trim());
      excerptPreview = previewRedacted.text;
    }

    gitEvidence = parseGitMetadataReadOnly(relPath, decoded);

    if (isTextLike) {
      const lines = decoded.split(/\r?\n/);
      const maxHitsPerFile = 60;

      for (
        let i = 0;
        i < lines.length && keywordHits.length < maxHitsPerFile;
        i += 1
      ) {
        const line = lines[i];
        if (!line.trim()) continue;
        const lowerLine = line.toLowerCase();

        for (const term of FORENSIC_SEARCH_LEXICON) {
          if (lowerLine.includes(term.toLowerCase())) {
            const redacted = redactSensitiveText(line.trim().slice(0, 180));
            redactionCount += redacted.redactionCount;
            redacted.categories.forEach((c) => detectedSecretCategories.add(c));

            keywordHits.push({
              term,
              lineNumber: i + 1,
              snippet: redacted.text,
              redactionCount: redacted.redactionCount,
            });
            break;
          }
        }
      }

      if (redactionCount === 0) {
        const fullRedaction = redactSensitiveText(decoded.slice(0, 200_000));
        redactionCount = fullRedaction.redactionCount;
        fullRedaction.categories.forEach((c) => detectedSecretCategories.add(c));
      }
    }
  }

  if (input.extraNotes) {
    notes = `${notes} ${input.extraNotes}`;
  }
  if (driveSha256Match === true) {
    notes = `${notes} Drive API SHA-256 checksum matches client Web Crypto digest.`;
  } else if (driveSha256Match === false) {
    notes = `${notes} Warning: client digest differs from Drive API checksum (may indicate Workspace export).`;
  }

  const matchedTargets = matchSpecificTargets(relPath);
  const isHidden = detectHiddenArtifact(relPath, input.name);
  const isEnclave = detectEnclaveArtifact(relPath, decodedSample);
  const isCritical = detectCriticalArtifact(
    relPath,
    ext,
    matchedTargets,
    extractedTables.length,
    isEnclave
  );

  const sensitivity: SensitivityLevel =
    detectedSecretCategories.has('PRIVATE_KEY') ||
    detectedSecretCategories.has('API_KEY') ||
    detectedSecretCategories.has('OAUTH_TOKEN')
      ? 'RESTRICTED_SECRET_DETECTED'
      : redactionCount > 0
        ? 'SENSITIVE_REDACTED'
        : isEnclave || matchedTargets.length > 0 || keywordHits.length > 0
          ? 'INTERNAL'
          : 'PUBLIC';

  const evidenceClass =
    (gitEvidence && gitEvidence.commits.length > 0) ||
    driveSha256Match === true
      ? 'VERIFIED'
      : 'OBSERVED';

  return {
    id: `${sha256.slice(0, 12)}-${indexSeed}`,
    path: relPath,
    name: input.name,
    extension: ext || 'none',
    mimeType: input.mimeType,
    byteSize: input.byteSize,
    lastModifiedIso: input.lastModifiedIso,
    createdIso: input.createdIso,
    sha256,
    driveFileId: input.driveFileId,
    driveSha256Match,
    sourceOrigin: input.sourceOrigin,
    evidenceClass,
    sensitivity,
    redactionCount,
    isEnclave,
    isHidden,
    isCritical,
    extractedReferences,
    excerptPreview,
    keywordHits,
    matchedTargets,
    extractedTables,
    gitEvidence,
    notes,
  };
}

export async function scanFilesReadOnly(
  files: File[],
  sourceOrigin: 'local' | 'google_drive' | 'nexus_studio' = 'local'
): Promise<ScannedArtifact[]> {
  const results: ScannedArtifact[] = [];

  for (const file of files) {
    const relPath =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    const buffer = await file.arrayBuffer();
    const lastModifiedIso = new Date(
      file.lastModified || Date.now()
    ).toISOString();

    const artifact = await scanRawArtifactReadOnly(
      {
        path: relPath,
        name: file.name,
        mimeType: file.type,
        byteSize: file.size,
        lastModifiedIso,
        buffer,
        sourceOrigin,
      },
      results.length
    );

    results.push(artifact);
  }

  return results;
}

/**
 * Merges real observed SQLite/SQL tables extracted from supplied artifacts
 * into the IRDatabase ERD tables, upgrading matching tables to OBSERVED
 * and appending any newly discovered historical tables cleanly.
 */
export function mergeObservedTablesIntoErd(
  baseTables: ErdTable[],
  baseRelationships: ErdRelationship[],
  artifacts: ScannedArtifact[]
): {
  tables: ErdTable[];
  relationships: ErdRelationship[];
  observedTableCount: number;
} {
  const discovered = artifacts.flatMap((a) => a.extractedTables);
  if (discovered.length === 0) {
    return {
      tables: baseTables,
      relationships: baseRelationships,
      observedTableCount: 0,
    };
  }

  const tablesMap = new Map<string, ErdTable>();
  for (const t of baseTables) {
    tablesMap.set(t.name.toLowerCase(), { ...t, columns: [...t.columns] });
  }

  const relationships = [...baseRelationships];
  let extraIndex = 0;

  for (const parsed of discovered) {
    const key = parsed.tableName.toLowerCase();
    const existing = tablesMap.get(key);

    if (existing) {
      existing.evidenceClass = 'OBSERVED';
      existing.sourceArtifact = parsed.sourcePath;
    } else {
      const cols: ErdColumn[] = parsed.columns.map((c) => ({
        name: c.name,
        dataType: c.dataType,
        isPrimaryKey: c.isPrimaryKey,
        isForeignKey: c.isForeignKey,
        references: c.referencesTable
          ? { table: c.referencesTable, column: 'id' }
          : undefined,
        redacted: c.redacted,
        description: c.redacted
          ? `[REDACTED — ${c.redacted}] Observed column masked automatically.`
          : `Observed in ${parsed.sourcePath}`,
      }));

      const colOffset = extraIndex % 4;
      const rowOffset = Math.floor(extraIndex / 4);
      extraIndex += 1;

      tablesMap.set(key, {
        id: `observed-${key}`,
        name: parsed.tableName,
        cluster: 'telemetry',
        evidenceClass: 'OBSERVED',
        sourceArtifact: parsed.sourcePath,
        summary: `Historical table extracted read-only from ${parsed.sourcePath}.`,
        telemetryRole: 'Observed directly in supplied database/SQL artifact.',
        x: 40 + colOffset * 410,
        y: 1280 + rowOffset * 380,
        width: 320,
        columns: cols,
      });

      for (const c of parsed.columns) {
        if (c.isForeignKey && c.referencesTable) {
          relationships.push({
            id: `obs-rel-${parsed.tableName}-${c.name}`,
            fromTable: parsed.tableName,
            fromColumn: c.name,
            toTable: c.referencesTable,
            toColumn: 'id',
            cardinality: 'N:1',
            label: `fk_${c.name}`,
            evidenceClass: 'OBSERVED',
            telemetrySemantics: `Foreign key extracted from ${parsed.sourcePath}.`,
          });
        }
      }
    }
  }

  return {
    tables: Array.from(tablesMap.values()),
    relationships,
    observedTableCount: discovered.length,
  };
}
