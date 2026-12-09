import {
  computeTextSha256Hex,
  maskSecretPreview,
  SecretCategory,
} from './gaiaFirestore';

export interface ExpectedEnvSpec {
  envKey: string;
  category: SecretCategory;
  purpose: string;
}

export const EXPECTED_NEXUS_ENV_KEYS: ExpectedEnvSpec[] = [
  {
    envKey: 'GEMINI_API_KEY',
    category: 'api_key',
    purpose: 'Gemini AI models, Live Voice, and Decisions verification',
  },
  {
    envKey: 'APP_URL',
    category: 'endpoint_url',
    purpose: 'Self-referential OAuth callbacks & HTTPFS mount root',
  },
  {
    envKey: 'GITHUB_CLIENT_ID',
    category: 'oauth_secret',
    purpose: 'GitHub OAuth publishing integration',
  },
  {
    envKey: 'GITHUB_CLIENT_SECRET',
    category: 'oauth_secret',
    purpose: 'GitHub OAuth server token exchange',
  },
  {
    envKey: 'ONEDRIVE_CLIENT_ID',
    category: 'oauth_secret',
    purpose: 'Microsoft OneDrive cloud storage bridge',
  },
  {
    envKey: 'ONEDRIVE_CLIENT_SECRET',
    category: 'oauth_secret',
    purpose: 'Microsoft OneDrive OAuth exchange secret',
  },
  {
    envKey: 'BOX_CLIENT_ID',
    category: 'oauth_secret',
    purpose: 'Box Enterprise Drive bridge',
  },
  {
    envKey: 'BOX_CLIENT_SECRET',
    category: 'oauth_secret',
    purpose: 'Box OAuth exchange secret',
  },
  {
    envKey: 'OLLAMA_BASE_URL',
    category: 'endpoint_url',
    purpose: 'Secondary local/self-hosted model fallback endpoint',
  },
  {
    envKey: 'OPENAI_COMPAT_BASE_URL',
    category: 'endpoint_url',
    purpose: 'OpenAI-compatible secondary fallback endpoint',
  },
  {
    envKey: 'OPENAI_COMPAT_API_KEY',
    category: 'api_key',
    purpose: 'Bearer credential for OpenAI-compatible fallback',
  },
  {
    envKey: 'TAILSCALE_AUTHKEY',
    category: 'device_token',
    purpose: 'Optional Tailscale enclave mesh node registration',
  },
  {
    envKey: 'ADB_VENDOR_KEYS',
    category: 'device_token',
    purpose: 'Authorized Android Debug Bridge RSA public/vendor key path',
  },
];

export interface DiscoveredDriveEnvItem {
  id: string;
  envKey: string;
  /** Held strictly in React memory during the active session; never written raw to Firestore or localStorage. */
  inMemoryValue: string;
  maskedPreview: string;
  sha256Fingerprint: string;
  sourceDriveId: string;
  sourcePath: string;
  category: SecretCategory;
  isNeededByNexus: boolean;
}

export interface DriveEnvScanResult {
  filesScanned: number;
  filesMatched: string[];
  discovered: DiscoveredDriveEnvItem[];
  missingExpectedKeys: ExpectedEnvSpec[];
}

interface DriveMetaFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
}

const PLACEHOLDER_RE = /^(MY_GEMINI_API_KEY|MY_APP_URL|changeme|example|your[_-].*|replace[_-].*|placeholder|null|undefined)$/i;

function classifyEnvCategory(envKey: string, value: string): SecretCategory {
  const upper = envKey.toUpperCase();
  if (/(CLIENT_SECRET|CLIENT_ID|OAUTH|ACCESS_TOKEN|REFRESH_TOKEN)/.test(upper)) {
    return 'oauth_secret';
  }
  if (/(API_KEY|GEMINI|OPENAI|ANTHROPIC|TOKEN|SECRET|PASSWORD|PASSWD)/.test(upper)) {
    return 'api_key';
  }
  if (/(ADB|TAILSCALE|SSH|ENCLAVE|DEVICE|PAIR)/.test(upper)) {
    return 'device_token';
  }
  if (/(URL|ENDPOINT|HOST|URI)/.test(upper) || /^https?:\/\//i.test(value)) {
    return 'endpoint_url';
  }
  return 'env_config';
}

function extractEnvPairsFromText(
  filename: string,
  text: string
): Array<{ key: string; value: string }> {
  const pairs: Array<{ key: string; value: string }> = [];
  const lower = filename.toLowerCase();

  if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const walk = (obj: Record<string, unknown>, depth = 0) => {
        if (depth > 2) return;
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            const cleanKey = k.trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '_');
            const valStr = String(v).trim();
            if (/^[A-Z][A-Z0-9_.-]{1,100}$/.test(cleanKey) && valStr && !PLACEHOLDER_RE.test(valStr)) {
              pairs.push({ key: cleanKey, value: valStr });
            }
          } else if (v && typeof v === 'object' && !Array.isArray(v)) {
            walk(v as Record<string, unknown>, depth + 1);
          }
        }
      };
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        walk(parsed);
      }
      return pairs;
    } catch {
      // Fall through to line-by-line parser
    }
  }

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const cleaned = line.replace(/^export\s+/, '');

    // Match KEY=VALUE or YAML KEY: VALUE
    const eqMatch = cleaned.match(/^([A-Z][A-Z0-9_.-]{1,100})\s*[:=]\s*(.+)$/);
    if (!eqMatch) continue;

    const key = eqMatch[1].trim();
    let val = eqMatch[2].trim();

    // Strip inline comments on unquoted values & surrounding quotes
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    } else {
      val = val.replace(/\s+#.*$/, '').trim();
    }

    if (!val || PLACEHOLDER_RE.test(val)) continue;
    pairs.push({ key, value: val });
  }

  return pairs;
}

export async function scanDriveForEnvVariables(
  accessToken: string,
  onProgress?: (status: string) => void
): Promise<DriveEnvScanResult> {
  onProgress?.('Searching Google Drive for .env, YAML, and JSON configuration manifests...');

  const query =
    "trashed = false and (name contains '.env' or name = 'env' or name contains 'secrets' or name contains 'config.json' or name contains 'settings.yaml' or name contains '.ini' or name contains '.toml' or fullText contains 'GEMINI_API_KEY' or fullText contains 'ONEDRIVE_CLIENT_ID')";

  const params = new URLSearchParams({
    q: query,
    fields: 'files(id,name,mimeType,size)',
    pageSize: '40',
    orderBy: 'modifiedTime desc',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (listRes.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!listRes.ok) {
    throw new Error(`Google Drive query failed (${listRes.status}).`);
  }

  const listJson = (await listRes.json()) as { files?: DriveMetaFile[] };
  const candidates = (listJson.files ?? []).filter((f) => {
    const size = Number(f.size || 0);
    return f.mimeType !== 'application/vnd.google-apps.folder' && size <= 512 * 1024;
  });

  const expectedMap = new Map(EXPECTED_NEXUS_ENV_KEYS.map((e) => [e.envKey, e]));
  const discoveredByKey = new Map<string, DiscoveredDriveEnvItem>();
  const filesMatched: string[] = [];

  for (const file of candidates.slice(0, 15)) {
    onProgress?.(`Inspecting "${file.name}" for environment variables...`);
    let text = '';

    try {
      if (file.mimeType === 'application/vnd.google-apps.document') {
        const expRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!expRes.ok) continue;
        text = await expRes.text();
      } else {
        const dlRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!dlRes.ok) continue;
        text = await dlRes.text();
      }
    } catch {
      continue;
    }

    const extracted = extractEnvPairsFromText(file.name, text.slice(0, 200_000));
    if (extracted.length > 0) {
      filesMatched.push(file.name);
    }

    for (const pair of extracted) {
      if (discoveredByKey.has(pair.key)) continue;
      const expected = expectedMap.get(pair.key);
      const fingerprint = await computeTextSha256Hex(pair.value);
      discoveredByKey.set(pair.key, {
        id: `drv-${pair.key.toLowerCase()}`,
        envKey: pair.key,
        inMemoryValue: pair.value,
        maskedPreview: maskSecretPreview(pair.value),
        sha256Fingerprint: fingerprint,
        sourceDriveId: file.id,
        sourcePath: `drive/${file.name}`,
        category: expected?.category ?? classifyEnvCategory(pair.key, pair.value),
        isNeededByNexus: Boolean(expected),
      });
    }
  }

  const discovered = Array.from(discoveredByKey.values()).sort((a, b) => {
    if (a.isNeededByNexus !== b.isNeededByNexus) {
      return a.isNeededByNexus ? -1 : 1;
    }
    return a.envKey.localeCompare(b.envKey);
  });

  const missingExpectedKeys = EXPECTED_NEXUS_ENV_KEYS.filter(
    (spec) => !discoveredByKey.has(spec.envKey)
  );

  onProgress?.(
    `Scanned ${Math.min(15, candidates.length)} Drive config file(s): found ${discovered.length} env variable(s).`
  );

  return {
    filesScanned: Math.min(15, candidates.length),
    filesMatched,
    discovered,
    missingExpectedKeys,
  };
}
