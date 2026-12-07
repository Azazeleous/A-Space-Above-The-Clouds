import { ScannedArtifact } from '../types/forensics';
import { scanRawArtifactReadOnly } from './forensicScanner';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  parents?: string[];
  sha256Checksum?: string;
  md5Checksum?: string;
  webViewLink?: string;
  resolvedPath?: string;
}

export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const GOOGLE_SLIDES_MIME = 'application/vnd.google-apps.presentation';

const DRIVE_FILE_FIELDS =
  'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,parents,sha256Checksum,md5Checksum,webViewLink)';

const MAX_BINARY_DOWNLOAD_BYTES = 20 * 1024 * 1024; // 20 MB cap per file for browser memory safety

/**
 * Curated targeted Drive queries covering the historical Nexus / GAIA / Sovereign Link / IRDatabase forensic brief.
 * Strictly read-only GET queries against Drive API v3.
 */
const NEXUS_DISCOVERY_QUERIES: { label: string; q: string }[] = [
  {
    label: 'Enclave & Hidden Security Artifacts',
    q: "trashed = false and (name contains 'enclave' or name contains 'Enclave' or fullText contains 'enclave' or name contains '.meta' or name contains '.env' or name contains 'SecureFS' or name contains 'vault')",
  },
  {
    label: 'Nexus Core & Bridge files',
    q: "trashed = false and (name contains 'Nexus' or name contains 'NEXUS' or name contains 'nexus-bridge' or name contains 'GaiasWindow' or name contains 'GAIASWINDOW' or name contains 'GAIA' or name contains 'gaia')",
  },
  {
    label: 'Sovereign Link & Core Fusion artifacts',
    q: "trashed = false and (name contains 'sovereign' or name contains 'Sovereign' or name contains 'fusion' or name contains 'Fusion' or name contains 'SYNAPSE' or name contains 'synapse' or name contains 'OmniKernel')",
  },
  {
    label: 'IRDatabase, SQLite, Ledgers & Manifests',
    q: "trashed = false and (name contains 'irdatabase' or name contains 'IRDatabase' or name contains '.sqlite' or name contains '.db' or name contains 'engram' or name contains 'manifest' or name contains 'ledger' or name contains 'provenance' or name contains 'Memory Fabric')",
  },
  {
    label: 'ZENITH Recovery, Sparsebundles & ADAM/EVE/Golden Wrapper',
    q: "trashed = false and (name contains 'ZENITH' or name contains 'zenith' or name contains 'GAIA_SOURCE_RECOVERY' or name contains 'sparsebundle' or name contains 'ChimeraSystem' or name contains 'Golden Wrapper' or name contains 'GoldenWrapper' or fullText contains 'ZENITH SOVEREIGN CORE' or fullText contains 'Golden Wrapper')",
  },
  {
    label: 'Full-text Nexus / Sovereign Link / Enclave mentions',
    q: "trashed = false and (fullText contains 'Sovereign Link' or fullText contains 'sovereign-link' or fullText contains 'NEXUS_CORE_README' or fullText contains 'IRDatabase' or fullText contains 'Core Fusion')",
  },
];

async function driveGetJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(
      `Google Drive API error (${res.status}): ${errBody.slice(0, 180) || res.statusText}`
    );
  }

  return res.json() as Promise<T>;
}

export async function listDriveFolderChildren(
  accessToken: string,
  folderId: string,
  searchTerm?: string
): Promise<DriveFileEntry[]> {
  const clauses = ['trashed = false'];
  if (searchTerm && searchTerm.trim()) {
    const safe = searchTerm.trim().replace(/'/g, "\\'");
    clauses.push(`(name contains '${safe}' or fullText contains '${safe}')`);
  } else {
    clauses.push(`'${folderId}' in parents`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: DRIVE_FILE_FIELDS,
    pageSize: '100',
    orderBy: 'folder,modifiedTime desc',
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
  });

  const data = await driveGetJson<{ files?: DriveFileEntry[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );

  return data.files ?? [];
}

export async function discoverNexusDriveArtifacts(
  accessToken: string,
  onProgress?: (status: string) => void
): Promise<DriveFileEntry[]> {
  const byId = new Map<string, DriveFileEntry>();

  for (let i = 0; i < NEXUS_DISCOVERY_QUERIES.length; i += 1) {
    const query = NEXUS_DISCOVERY_QUERIES[i];
    onProgress?.(
      `Querying Google Drive (${i + 1}/${NEXUS_DISCOVERY_QUERIES.length}): ${query.label}...`
    );

    const params = new URLSearchParams({
      q: query.q,
      fields: DRIVE_FILE_FIELDS,
      pageSize: '100',
      orderBy: 'modifiedTime desc',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });

    const data = await driveGetJson<{ files?: DriveFileEntry[] }>(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      accessToken
    );

    for (const f of data.files ?? []) {
      if (!byId.has(f.id)) {
        byId.set(f.id, f);
      }
    }
  }

  const entries = Array.from(byId.values());
  onProgress?.(`Resolving folder hierarchy for ${entries.length} discovered item(s)...`);
  await resolveDrivePaths(accessToken, entries);

  return entries;
}

/**
 * Recursively enumerates files inside a chosen Google Drive folder (read-only),
 * up to maxFiles to keep browser audits fast and responsive.
 */
export async function enumerateDriveFolderRecursive(
  accessToken: string,
  rootFolderId: string,
  rootFolderName: string,
  onProgress?: (status: string) => void,
  maxFiles = 150
): Promise<DriveFileEntry[]> {
  const collected: DriveFileEntry[] = [];
  const queue: { id: string; prefix: string }[] = [
    { id: rootFolderId, prefix: `gdrive://${rootFolderName}` },
  ];
  const visitedFolders = new Set<string>([rootFolderId]);

  while (queue.length > 0 && collected.length < maxFiles) {
    const current = queue.shift()!;
    onProgress?.(
      `Listing ${current.prefix} (${collected.length} file(s) queued)...`
    );

    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `trashed = false and '${current.id}' in parents`,
        fields: DRIVE_FILE_FIELDS,
        pageSize: '100',
        includeItemsFromAllDrives: 'true',
        supportsAllDrives: 'true',
      });
      if (pageToken) params.set('pageToken', pageToken);

      const data = await driveGetJson<{
        files?: DriveFileEntry[];
        nextPageToken?: string;
      }>(
        `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
        accessToken
      );

      for (const item of data.files ?? []) {
        const fullPath = `${current.prefix}/${item.name}`;
        if (item.mimeType === DRIVE_FOLDER_MIME) {
          if (!visitedFolders.has(item.id) && queue.length < 80) {
            visitedFolders.add(item.id);
            queue.push({ id: item.id, prefix: fullPath });
          }
        } else if (collected.length < maxFiles) {
          collected.push({ ...item, resolvedPath: fullPath });
        }
      }

      pageToken = data.nextPageToken;
    } while (pageToken && collected.length < maxFiles);
  }

  return collected;
}

async function resolveDrivePaths(
  accessToken: string,
  entries: DriveFileEntry[]
): Promise<void> {
  const parentNameCache = new Map<string, { name: string; parents?: string[] }>();

  const fetchFolderMeta = async (folderId: string) => {
    if (parentNameCache.has(folderId)) return parentNameCache.get(folderId)!;
    try {
      const meta = await driveGetJson<{ name: string; parents?: string[] }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=name,parents&supportsAllDrives=true`,
        accessToken
      );
      parentNameCache.set(folderId, meta);
      return meta;
    } catch {
      const fallback: { name: string; parents?: string[] } = { name: folderId };
      parentNameCache.set(folderId, fallback);
      return fallback;
    }
  };

  for (const entry of entries) {
    if (entry.resolvedPath) continue;
    const segments: string[] = [entry.name];
    let currentParent = entry.parents?.[0];
    let depth = 0;

    while (currentParent && depth < 5) {
      const meta = await fetchFolderMeta(currentParent);
      segments.unshift(meta.name);
      currentParent = meta.parents?.[0];
      depth += 1;
    }

    entry.resolvedPath = `gdrive://${segments.join('/')}`;
  }
}

export async function auditDriveFilesReadOnly(
  accessToken: string,
  entries: DriveFileEntry[],
  onProgress?: (current: number, total: number, currentPath: string) => void,
  signal?: AbortSignal
): Promise<ScannedArtifact[]> {
  const fileEntries = entries.filter((e) => e.mimeType !== DRIVE_FOLDER_MIME);
  const results: ScannedArtifact[] = [];

  for (let i = 0; i < fileEntries.length; i += 1) {
    if (signal?.aborted) break;

    const entry = fileEntries[i];
    const resolvedPath = entry.resolvedPath || `gdrive://${entry.name}`;
    onProgress?.(i + 1, fileEntries.length, resolvedPath);

    const declaredBytes = entry.size ? Number(entry.size) : 0;
    const isGoogleNative = entry.mimeType.startsWith('application/vnd.google-apps.');

    // Skip oversized binary blobs (>20MB) safely while recording Drive metadata & checksum
    if (!isGoogleNative && declaredBytes > MAX_BINARY_DOWNLOAD_BYTES) {
      const fallbackBuffer = new TextEncoder().encode(
        `[Skipped download: ${declaredBytes} bytes exceeds 20MB in-browser forensic buffer cap]`
      ).buffer;
      const scanned = await scanRawArtifactReadOnly(
        {
          path: resolvedPath,
          name: entry.name,
          mimeType: entry.mimeType,
          byteSize: declaredBytes,
          lastModifiedIso: entry.modifiedTime || new Date().toISOString(),
          createdIso: entry.createdTime,
          buffer: fallbackBuffer,
          sourceOrigin: 'google_drive',
          driveFileId: entry.id,
          extraNotes: entry.sha256Checksum
            ? `Oversized binary (>20MB); Drive API reported SHA-256 ${entry.sha256Checksum}.`
            : 'Oversized binary (>20MB) skipped from full download.',
        },
        i
      );
      if (entry.sha256Checksum) {
        scanned.sha256 = entry.sha256Checksum;
      }
      results.push(scanned);
      continue;
    }

    let downloadUrl: string;
    let exportMime: string | undefined;
    let extraNotes: string | undefined;

    if (entry.mimeType === GOOGLE_DOC_MIME) {
      exportMime = 'text/plain';
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(entry.id)}/export?mimeType=text/plain`;
      extraNotes = 'Exported read-only from native Google Doc as UTF-8 text.';
    } else if (entry.mimeType === GOOGLE_SHEET_MIME) {
      exportMime = 'text/csv';
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(entry.id)}/export?mimeType=text/csv`;
      extraNotes = 'Exported read-only from native Google Sheet as CSV.';
    } else if (entry.mimeType === GOOGLE_SLIDES_MIME) {
      exportMime = 'text/plain';
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(entry.id)}/export?mimeType=text/plain`;
      extraNotes = 'Exported read-only from native Google Slides as UTF-8 text.';
    } else if (isGoogleNative) {
      // Unsupported native Workspace file (e.g., shortcut, drawing, form)
      continue;
    } else {
      downloadUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(entry.id)}?alt=media&supportsAllDrives=true`;
    }

    try {
      const res = await fetch(downloadUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        signal,
      });

      if (res.status === 401) {
        throw new Error('AUTH_EXPIRED');
      }

      if (!res.ok) {
        continue;
      }

      const buffer = await res.arrayBuffer();
      const scanned = await scanRawArtifactReadOnly(
        {
          path: resolvedPath,
          name: exportMime && !entry.name.includes('.') ? `${entry.name}.txt` : entry.name,
          mimeType: exportMime || entry.mimeType,
          byteSize: declaredBytes || buffer.byteLength,
          lastModifiedIso: entry.modifiedTime || new Date().toISOString(),
          createdIso: entry.createdTime,
          buffer,
          sourceOrigin: 'google_drive',
          driveFileId: entry.id,
          driveReportedSha256: entry.sha256Checksum,
          extraNotes,
        },
        i
      );

      results.push(scanned);
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        throw err;
      }
      if (signal?.aborted) break;
    }
  }

  return results;
}

/**
 * Paginated full-Drive deep crawl across My Drive and Shared Drives (read-only),
 * surfacing critical, hidden (dot-prefixed / .meta / .env), enclave, and media items.
 */
export async function crawlEntireGoogleDrive(
  accessToken: string,
  onProgress?: (status: string) => void,
  maxItems = 400
): Promise<DriveFileEntry[]> {
  const allEntries: DriveFileEntry[] = [];
  let pageToken: string | undefined;
  let pageNum = 0;

  do {
    pageNum += 1;
    onProgress?.(
      `Crawling entire Google Drive (page ${pageNum}, ${allEntries.length} items indexed)...`
    );

    const params = new URLSearchParams({
      q: 'trashed = false',
      fields: DRIVE_FILE_FIELDS,
      pageSize: '100',
      orderBy: 'modifiedTime desc',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await driveGetJson<{
      files?: DriveFileEntry[];
      nextPageToken?: string;
    }>(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      accessToken
    );

    for (const f of data.files ?? []) {
      if (allEntries.length < maxItems) {
        allEntries.push(f);
      }
    }

    pageToken = data.nextPageToken;
  } while (pageToken && allEntries.length < maxItems);

  onProgress?.(
    `Resolving folder paths across ${allEntries.length} Drive item(s)...`
  );
  await resolveDrivePaths(accessToken, allEntries.slice(0, 200));

  return allEntries;
}

const OUTPUT_FOLDER_NAME = 'Nexus Studio Outputs';

/**
 * Finds or creates the dedicated app-managed output folder in Google Drive
 * using least-privilege drive.file scope (never modifies existing source artifacts).
 */
export async function ensureDriveOutputFolder(
  accessToken: string
): Promise<{ id: string; name: string }> {
  const q = `mimeType = '${DRIVE_FOLDER_MIME}' and name = '${OUTPUT_FOLDER_NAME}' and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    pageSize: '5',
  });

  const existing = await driveGetJson<{ files?: { id: string; name: string }[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );

  if (existing.files && existing.files.length > 0) {
    return existing.files[0];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: OUTPUT_FOLDER_NAME,
      mimeType: DRIVE_FOLDER_MIME,
    }),
  });

  if (createRes.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(
      `Unable to create "${OUTPUT_FOLDER_NAME}" folder in Google Drive (${createRes.status}): ${errText.slice(0, 140)}`
    );
  }

  return (await createRes.json()) as { id: string; name: string };
}

/**
 * Saves a finished studio artifact (EPUB, Sphinx ZIP, Markdown, HTML, JSON, Mind Map)
 * into the dedicated "Nexus Studio Outputs" Google Drive folder.
 * Call ONLY after explicit user confirmation.
 */
export async function saveOutputToDriveFolder(
  accessToken: string,
  filename: string,
  mimeType: string,
  content: Blob
): Promise<{ id: string; name: string; webViewLink?: string; folderName: string }> {
  const folder = await ensureDriveOutputFolder(accessToken);

  const metadata = {
    name: filename,
    mimeType,
    parents: [folder.id],
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', content, filename);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    }
  );

  if (res.status === 401) {
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      `Google Drive upload failed (${res.status}): ${errText.slice(0, 160)}`
    );
  }

  const uploaded = (await res.json()) as {
    id: string;
    name: string;
    webViewLink?: string;
  };
  return { ...uploaded, folderName: folder.name };
}

