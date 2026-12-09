import JSZip from 'jszip';
import { redactSensitiveText } from './forensicScanner';
import { sha256Hex } from './memoryCapsuleArchive';

export type PackageProjectType =
  | 'web_static'
  | 'react_vite'
  | 'node_cli'
  | 'python_app'
  | 'config_pack'
  | 'universal_hybrid';

export type PackageInstallStatus =
  | 'installed'
  | 'configured'
  | 'exported'
  | 'warning_redacted';

export type UniversalLayer = 'runtime' | 'config' | 'assets' | 'source' | 'targets';

export type UniversalTargetAdapter =
  | 'web_sandbox'
  | 'offline_html'
  | 'device_fs'
  | 'cli_bundle';

export interface InstallPipelineStep {
  id: 'unpack' | 'dlp_scan' | 'detect' | 'restructure' | 'install';
  label: string;
  status: 'pending' | 'running' | 'done' | 'warning' | 'error';
  detail: string;
}

export interface VirtualPackageFile {
  originalPath: string;
  universalPath: string;
  layer: UniversalLayer;
  mimeType: string;
  isBinary: boolean;
  textContent?: string;
  binaryBase64?: string;
  byteSize: number;
  redactedCount: number;
  redactionCategories: string[];
  synthetic?: boolean;
}

export interface PackageConfigValues {
  name: string;
  version: string;
  description: string;
  entryPoint: string;
  universalEntry: string;
  runtimeTarget: PackageProjectType;
  targetAdapters: UniversalTargetAdapter[];
  envVars: Record<string, string>;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
}

export interface StructureRemapEntry {
  originalPath: string;
  universalPath: string;
  layer: UniversalLayer;
  byteSize: number;
  redactedCount: number;
}

export interface UniversalPackageManifest {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  version: string;
  description: string;
  detectedType: PackageProjectType;
  installStatus: PackageInstallStatus;
  entryPoint: string;
  universalEntry: string;
  targetAdapters: UniversalTargetAdapter[];
  fileCount: number;
  totalBytes: number;
  redactionCount: number;
  sha256: string;
  config: PackageConfigValues;
  structureMap: StructureRemapEntry[];
  installLog: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UnpackAndInstallResult {
  manifest: UniversalPackageManifest;
  files: VirtualPackageFile[];
  steps: InstallPipelineStep[];
}

export const MAX_ZIP_BYTES = 25 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
export const MAX_FILE_COUNT = 250;
const LOCAL_REGISTRY_KEY = 'nexus_universal_pkg_registry_v1';
const IDB_NAME = 'nexus_universal_pkg_vfs_v1';
const IDB_STORE = 'package_files';

const TEXT_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'sass', 'less', 'js', 'mjs', 'cjs', 'jsx',
  'ts', 'tsx', 'json', 'jsonc', 'md', 'markdown', 'txt', 'py', 'sh', 'bash',
  'ps1', 'bat', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'env', 'example',
  'xml', 'svg', 'sql', 'csv', 'graphql', 'dockerfile', 'gitignore', 'lock',
]);

const ASSET_EXTENSIONS = new Set([
  'css', 'scss', 'sass', 'less', 'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif',
  'ico', 'woff', 'woff2', 'ttf', 'otf', 'mp3', 'wav', 'ogg', 'mp4', 'webm',
]);

const CONFIG_FILENAMES = new Set([
  'package.json', 'tsconfig.json', 'jsconfig.json', 'requirements.txt',
  'pyproject.toml', 'setup.py', 'setup.cfg', 'pipfile', 'dockerfile',
  'docker-compose.yml', 'docker-compose.yaml', '.env.example', 'env.example',
  'manifest.json', 'nexus.universal.json', 'config.json', 'settings.json',
]);

const inMemoryVfsFallback = new Map<string, VirtualPackageFile[]>();

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function slugifyPackageName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/\.zip$/i, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'universal-pkg';
}

export function getRuntimeLabel(type: PackageProjectType): string {
  switch (type) {
    case 'web_static':
      return 'Web / Static';
    case 'react_vite':
      return 'React / Vite / TS';
    case 'node_cli':
      return 'Node.js / CLI';
    case 'python_app':
      return 'Python App';
    case 'config_pack':
      return 'Config Pack';
    case 'universal_hybrid':
      return 'Universal Hybrid';
  }
}

function getExtension(filePath: string): string {
  const base = filePath.split('/').pop() || '';
  const lower = base.toLowerCase();
  if (lower === 'dockerfile' || lower === '.gitignore') return lower.replace(/^\./, '');
  const idx = lower.lastIndexOf('.');
  return idx >= 0 ? lower.slice(idx + 1) : '';
}

function guessMimeType(filePath: string): string {
  const ext = getExtension(filePath);
  const map: Record<string, string> = {
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'application/javascript',
    mjs: 'application/javascript',
    cjs: 'application/javascript',
    jsx: 'text/javascript',
    ts: 'text/typescript',
    tsx: 'text/typescript',
    json: 'application/json',
    md: 'text/markdown',
    py: 'text/x-python',
    sh: 'application/x-sh',
    ps1: 'text/plain',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    yml: 'text/yaml',
    yaml: 'text/yaml',
    toml: 'text/plain',
    txt: 'text/plain',
  };
  return map[ext] || 'application/octet-stream';
}

function isLikelyTextFile(filePath: string): boolean {
  const base = (filePath.split('/').pop() || '').toLowerCase();
  if (CONFIG_FILENAMES.has(base) || base.startsWith('.env') || base === 'readme' || base === 'license') {
    return true;
  }
  const ext = getExtension(filePath);
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Validates and normalizes an archive entry path to block zip-slip traversal.
 * Returns null for ignored OS metadata or unsafe paths.
 */
export function normalizeSafeZipPath(rawPath: string): { safePath: string | null; unsafeReason?: string } {
  const replaced = rawPath.replace(/\\/g, '/').trim();
  if (!replaced || replaced.endsWith('/')) {
    return { safePath: null };
  }
  if (replaced.includes('\0')) {
    return { safePath: null, unsafeReason: 'Null byte in archive path' };
  }
  if (replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) {
    return { safePath: null, unsafeReason: `Absolute path blocked: ${replaced}` };
  }

  const rawSegments = replaced.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (rawSegments.length === 0) {
    return { safePath: null };
  }

  for (const seg of rawSegments) {
    if (seg === '..') {
      return { safePath: null, unsafeReason: `Path traversal blocked: ${replaced}` };
    }
    if (seg === '__MACOSX' || seg === '.DS_Store' || seg === 'Thumbs.db') {
      return { safePath: null };
    }
  }

  return { safePath: rawSegments.join('/') };
}

function stripSharedTopLevelDir(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const firstParts = paths.map((p) => p.split('/'));
  if (firstParts.some((parts) => parts.length < 2)) return null;
  const candidate = firstParts[0][0];
  if (firstParts.every((parts) => parts[0] === candidate)) {
    return candidate;
  }
  return null;
}

function parseEnvExample(content: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim().slice(0, 64);
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '').slice(0, 120);
    if (/^[A-Za-z0-9_.-]+$/.test(key) && Object.keys(vars).length < 24) {
      vars[key] = val;
    }
  }
  return vars;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function detectProjectProfile(
  archiveName: string,
  extractedFiles: Array<{ path: string; textContent?: string }>
): {
  detectedType: PackageProjectType;
  config: PackageConfigValues;
  logs: string[];
} {
  const logs: string[] = [];
  const lowerMap = new Map<string, { path: string; textContent?: string }>();
  for (const f of extractedFiles) {
    lowerMap.set(f.path.toLowerCase(), f);
  }

  let pkgJson: Record<string, unknown> | null = null;
  const pkgEntry = lowerMap.get('package.json');
  if (pkgEntry?.textContent) {
    try {
      const parsed = JSON.parse(pkgEntry.textContent);
      if (parsed && typeof parsed === 'object') {
        pkgJson = parsed as Record<string, unknown>;
      }
    } catch {
      logs.push('Warning: package.json could not be parsed cleanly; using fallback metadata.');
    }
  }

  const hasHtml = extractedFiles.some((f) => /\.html?$/i.test(f.path));
  const hasPython = extractedFiles.some(
    (f) => /\.py$/i.test(f.path) || f.path.toLowerCase() === 'requirements.txt' || f.path.toLowerCase() === 'pyproject.toml'
  );
  const hasTsxOrJsx = extractedFiles.some((f) => /\.(tsx|jsx)$/i.test(f.path));
  const hasNodeCode = extractedFiles.some((f) => /\.(js|mjs|cjs|ts)$/i.test(f.path));

  const depsObj: Record<string, string> = {};
  if (pkgJson && typeof pkgJson.dependencies === 'object' && pkgJson.dependencies) {
    for (const [k, v] of Object.entries(pkgJson.dependencies as Record<string, unknown>).slice(0, 30)) {
      if (typeof v === 'string') depsObj[k] = v;
    }
  }
  const devDepsObj: Record<string, string> = {};
  if (pkgJson && typeof pkgJson.devDependencies === 'object' && pkgJson.devDependencies) {
    for (const [k, v] of Object.entries(pkgJson.devDependencies as Record<string, unknown>).slice(0, 30)) {
      if (typeof v === 'string') devDepsObj[k] = v;
    }
  }
  const allDeps = { ...depsObj, ...devDepsObj };

  const scriptsObj: Record<string, string> = {};
  if (pkgJson && typeof pkgJson.scripts === 'object' && pkgJson.scripts) {
    for (const [k, v] of Object.entries(pkgJson.scripts as Record<string, unknown>).slice(0, 16)) {
      if (typeof v === 'string') scriptsObj[k] = v;
    }
  }

  // Extract safe env vars from .env.example or config/settings.json
  const envVars: Record<string, string> = {};
  const envExample = extractedFiles.find((f) =>
    /(^|\/)\.?env(\.example|\.sample|\.template)?$/i.test(f.path)
  );
  if (envExample?.textContent) {
    Object.assign(envVars, parseEnvExample(envExample.textContent));
  }
  const settingsJson = extractedFiles.find((f) =>
    /(^|\/)(config|settings)\.json$/i.test(f.path)
  );
  if (settingsJson?.textContent) {
    try {
      const parsed = JSON.parse(settingsJson.textContent) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed).slice(0, 16)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          if (!(k in envVars)) envVars[k] = String(v);
        }
      }
    } catch {
      // Ignore malformed optional config json
    }
  }

  const hasReactOrVite =
    'react' in allDeps ||
    'vite' in allDeps ||
    'next' in allDeps ||
    hasTsxOrJsx ||
    extractedFiles.some((f) => /vite\.config\./i.test(f.path));

  let detectedType: PackageProjectType = 'config_pack';
  if ((hasNodeCode || hasHtml) && hasPython) {
    detectedType = 'universal_hybrid';
  } else if (hasReactOrVite) {
    detectedType = 'react_vite';
  } else if (hasHtml) {
    detectedType = 'web_static';
  } else if (hasPython) {
    detectedType = 'python_app';
  } else if (pkgJson || hasNodeCode) {
    detectedType = 'node_cli';
  }

  // Pick primary entry point
  let entryPoint = extractedFiles[0]?.path || 'index.html';
  if (detectedType === 'web_static') {
    entryPoint =
      extractedFiles.find((f) => /^index\.html?$/i.test(f.path))?.path ||
      extractedFiles.find((f) => /\.html?$/i.test(f.path))?.path ||
      entryPoint;
  } else if (detectedType === 'react_vite') {
    entryPoint =
      extractedFiles.find((f) => /^index\.html?$/i.test(f.path))?.path ||
      extractedFiles.find((f) => /src\/(main|index|App)\.(tsx|jsx|ts|js)$/i.test(f.path))?.path ||
      entryPoint;
  } else if (detectedType === 'python_app') {
    entryPoint =
      extractedFiles.find((f) => /(^|\/)(main|app|cli|run)\.py$/i.test(f.path))?.path ||
      extractedFiles.find((f) => /\.py$/i.test(f.path))?.path ||
      entryPoint;
  } else if (detectedType === 'node_cli' || detectedType === 'universal_hybrid') {
    const pkgMain = typeof pkgJson?.main === 'string' ? pkgJson.main.replace(/^\.\//, '') : '';
    entryPoint =
      (pkgMain && extractedFiles.find((f) => f.path === pkgMain)?.path) ||
      extractedFiles.find((f) => /(^|\/)(index|main|cli|server|app)\.(mjs|js|ts)$/i.test(f.path))?.path ||
      extractedFiles.find((f) => /^index\.html?$/i.test(f.path))?.path ||
      entryPoint;
  }

  const rawName =
    (typeof pkgJson?.name === 'string' && pkgJson.name.trim()) ||
    archiveName.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim() ||
    'Universal Package';
  const version =
    (typeof pkgJson?.version === 'string' && pkgJson.version.trim()) || '1.0.0';
  const description =
    (typeof pkgJson?.description === 'string' && pkgJson.description.trim()) ||
    `Dynamically restructured ${getRuntimeLabel(detectedType)} universal package.`;

  const targetAdapters: UniversalTargetAdapter[] = ['web_sandbox', 'offline_html', 'device_fs', 'cli_bundle'];

  logs.push(`Detected runtime profile: ${getRuntimeLabel(detectedType)} (entry: ${entryPoint}).`);
  if (Object.keys(depsObj).length > 0) {
    logs.push(`Cataloged ${Object.keys(depsObj).length} declared runtime dependencies.`);
  }
  if (Object.keys(envVars).length > 0) {
    logs.push(`Extracted ${Object.keys(envVars).length} configurable environment parameters.`);
  }

  return {
    detectedType,
    config: {
      name: rawName.slice(0, 120),
      version: version.slice(0, 32),
      description: description.slice(0, 400),
      entryPoint,
      universalEntry: `runtime/${entryPoint.split('/').pop() || 'entry.html'}`,
      runtimeTarget: detectedType,
      targetAdapters,
      envVars,
      scripts: scriptsObj,
      dependencies: depsObj,
    },
    logs,
  };
}

function classifyFileLayer(filePath: string, entryPoint: string): { layer: UniversalLayer; universalPath: string } {
  const base = filePath.split('/').pop() || filePath;
  const lowerBase = base.toLowerCase();
  const ext = getExtension(filePath);

  if (filePath === entryPoint) {
    return { layer: 'runtime', universalPath: `runtime/${base}` };
  }
  if (
    CONFIG_FILENAMES.has(lowerBase) ||
    lowerBase.startsWith('.env') ||
    /\.config\.(js|ts|mjs|cjs|json)$/i.test(lowerBase) ||
    ext === 'toml' ||
    ext === 'yaml' ||
    ext === 'yml'
  ) {
    return { layer: 'config', universalPath: `config/${filePath}` };
  }
  if (ASSET_EXTENSIONS.has(ext)) {
    return { layer: 'assets', universalPath: `assets/${filePath}` };
  }
  return { layer: 'source', universalPath: `source/${filePath}` };
}

function generatePosixInstallScript(manifestName: string, slug: string, config: PackageConfigValues): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '-');
  return [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `# Nexus Universal Package Installer — ${manifestName} (${config.version})`,
    `PKG_DIR="\${1:-./${safeSlug}}"`,
    'echo "[nexus-pkg] Installing universal package into $PKG_DIR..."',
    'mkdir -p "$PKG_DIR"',
    'cp -R ./runtime ./config ./assets ./source ./targets "$PKG_DIR/" 2>/dev/null || true',
    'if [ -f "$PKG_DIR/config/package.json" ] && command -v npm >/dev/null 2>&1; then',
    '  echo "[nexus-pkg] Detected package.json; installing Node dependencies..."',
    '  (cd "$PKG_DIR/config" && npm install --no-audit --no-fund)',
    'fi',
    'if [ -f "$PKG_DIR/config/requirements.txt" ] && command -v python3 >/dev/null 2>&1; then',
    '  echo "[nexus-pkg] Detected requirements.txt; ready for venv setup:"',
    '  echo "  python3 -m venv $PKG_DIR/.venv && $PKG_DIR/.venv/bin/pip install -r $PKG_DIR/config/requirements.txt"',
    'fi',
    `echo "[nexus-pkg] Installed ${manifestName} (${config.runtimeTarget}). Universal entry: ${config.universalEntry}"`,
    '',
  ].join('\n');
}

function generatePowerShellInstallScript(manifestName: string, slug: string, config: PackageConfigValues): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '-');
  return [
    '# Nexus Universal Package Installer (Windows PowerShell)',
    `param([string]$TargetDir = ".\\${safeSlug}")`,
    '$ErrorActionPreference = "Stop"',
    `Write-Host "[nexus-pkg] Installing ${manifestName} (${config.version}) into $TargetDir..."`,
    'New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null',
    'foreach ($layer in @("runtime", "config", "assets", "source", "targets")) {',
    '  if (Test-Path ".\\$layer") { Copy-Item -Recurse -Force ".\\$layer" "$TargetDir\\$layer" }',
    '}',
    'if ((Test-Path "$TargetDir\\config\\package.json") -and (Get-Command npm -ErrorAction SilentlyContinue)) {',
    '  Push-Location "$TargetDir\\config"; npm install --no-audit --no-fund; Pop-Location',
    '}',
    `Write-Host "[nexus-pkg] Universal package ready. Entry: ${config.universalEntry}"`,
    '',
  ].join('\r\n');
}

/**
 * Compiles the package's VFS + live configuration into an origin-isolated HTML document
 * for the sandboxed preview iframe (sandbox="allow-scripts allow-forms", no allow-same-origin).
 */
export function buildSandboxedPreviewHtml(
  manifest: UniversalPackageManifest,
  files: VirtualPackageFile[]
): string {
  const bridgeScript = `<script>
(function(){
  var pkgId = ${safeJsonForInlineScript(manifest.id)};
  window.NEXUS_PACKAGE_CONFIG = ${safeJsonForInlineScript({
    id: manifest.id,
    name: manifest.config.name,
    version: manifest.config.version,
    runtimeTarget: manifest.config.runtimeTarget,
    entryPoint: manifest.config.entryPoint,
    universalEntry: manifest.config.universalEntry,
    envVars: manifest.config.envVars,
  })};
  function send(level, args) {
    try {
      var msg = Array.prototype.slice.call(args).map(function(item){
        if (typeof item === 'string') return item;
        try { return JSON.stringify(item); } catch(e) { return String(item); }
      }).join(' ');
      window.parent.postMessage({
        type: 'NEXUS_PKG_CONSOLE',
        packageId: pkgId,
        level: level,
        message: msg,
        timestamp: new Date().toISOString()
      }, '*');
    } catch (e) {}
  }
  ['log','info','warn','error'].forEach(function(lvl){
    var orig = console[lvl];
    console[lvl] = function(){
      send(lvl, arguments);
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(ev){
    send('error', [ev.message || 'Runtime error']);
  });
  send('info', ['Universal instance booted: ' + window.NEXUS_PACKAGE_CONFIG.name + ' v' + window.NEXUS_PACKAGE_CONFIG.version]);
})();
</script>`;

  // Find an HTML entrypoint in non-synthetic files first
  const nonSynthetic = files.filter((f) => !f.synthetic);
  const htmlEntry =
    nonSynthetic.find((f) => f.originalPath === manifest.config.entryPoint && /\.html?$/i.test(f.originalPath)) ||
    nonSynthetic.find((f) => /^index\.html?$/i.test(f.originalPath)) ||
    nonSynthetic.find((f) => /\.html?$/i.test(f.originalPath));

  if (htmlEntry?.textContent) {
    let html = htmlEntry.textContent;

    const findMatchingFile = (ref: string): VirtualPackageFile | undefined => {
      const cleanRef = ref.replace(/^\.\//, '').replace(/^\//, '').split('?')[0].split('#')[0];
      return (
        nonSynthetic.find((f) => f.originalPath === cleanRef) ||
        nonSynthetic.find((f) => f.originalPath.endsWith(`/${cleanRef}`)) ||
        nonSynthetic.find((f) => f.universalPath === cleanRef)
      );
    };

    // Inline local CSS <link rel="stylesheet" href="...">
    html = html.replace(
      /<link\b[^>]*href=["']([^"']+\.css(?:\?[^"']*)?)["'][^>]*>/gi,
      (full, href: string) => {
        if (/^https?:\/\//i.test(href)) return full;
        const match = findMatchingFile(href);
        if (match?.textContent) {
          return `<style data-nexus-inlined="${escapeHtml(match.universalPath)}">\n${match.textContent}\n</style>`;
        }
        return full;
      }
    );

    // Inline local <script src="..."></script>
    html = html.replace(
      /<script\b[^>]*src=["']([^"']+\.(?:js|mjs)(?:\?[^"']*)?)["'][^>]*><\/script>/gi,
      (full, src: string) => {
        if (/^https?:\/\//i.test(src)) return full;
        const match = findMatchingFile(src);
        if (match?.textContent) {
          const safeScript = match.textContent.replace(/<\/script>/gi, '<\\/script>');
          return `<script data-nexus-inlined="${escapeHtml(match.universalPath)}">\n${safeScript}\n</script>`;
        }
        return full;
      }
    );

    // Inject bridge right after <head> or at start of document
    if (/<head[^>]*>/i.test(html)) {
      return html.replace(/<head[^>]*>/i, (m) => `${m}\n${bridgeScript}`);
    }
    return `<!doctype html><html><head><meta charset="utf-8">${bridgeScript}</head><body>${html}</body></html>`;
  }

  // For Node / Python / React / Config packages without a standalone runnable HTML file,
  // generate an interactive Universal Instance Workbench inside the sandbox!
  const entryFile = nonSynthetic.find((f) => f.originalPath === manifest.config.entryPoint) || nonSynthetic[0];
  const envRows = Object.entries(manifest.config.envVars)
    .map(
      ([k, v]) =>
        `<tr><td class="mono">${escapeHtml(k)}</td><td class="mono">${escapeHtml(v || '(empty)')}</td></tr>`
    )
    .join('');

  const scriptButtons = Object.entries(manifest.config.scripts)
    .map(
      ([k, v]) =>
        `<button class="btn" onclick="runCommand(${safeJsonForInlineScript(k)}, ${safeJsonForInlineScript(v)})">${escapeHtml(k)}: ${escapeHtml(v)}</button>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(manifest.config.name)} — Universal Instance</title>
${bridgeScript}
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; padding: 20px; }
  .shell { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
  h1 { margin: 0 0 6px; font-size: 18px; }
  .meta { font-size: 12px; color: #64748b; margin-bottom: 16px; }
  .section { margin-top: 16px; padding-top: 14px; border-top: 1px solid #e2e8f0; }
  .label { font-size: 12px; font-weight: 600; color: #334155; margin-bottom: 8px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  table { width: 100%; border-collapse: collapse; }
  td, th { text-align: left; padding: 6px 8px; border-bottom: 1px solid #f1f5f9; }
  pre { background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; max-height: 220px; }
  .btn-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .btn { border: 1px solid #cbd5e1; background: #f8fafc; color: #0f172a; padding: 6px 10px; border-radius: 6px; font-size: 12px; cursor: pointer; }
  .btn:hover { background: #e2e8f0; }
  .out { margin-top: 10px; font-size: 12px; color: #0f766e; background: #f0fdfa; border: 1px solid #ccfbf1; border-radius: 8px; padding: 10px; }
</style>
</head>
<body>
  <div class="shell">
    <h1>${escapeHtml(manifest.config.name)}</h1>
    <div class="meta">${escapeHtml(getRuntimeLabel(manifest.detectedType))} · v${escapeHtml(manifest.config.version)} · Entry: ${escapeHtml(manifest.config.universalEntry)}</div>
    <p style="font-size:13px;color:#475569;margin:0;">${escapeHtml(manifest.config.description)}</p>

    <div class="section">
      <div class="label">Interactive Dry-Run & Config Probe</div>
      <div class="btn-row">
        <button class="btn" onclick="probeConfig()">Verify Universal Config</button>
        <button class="btn" onclick="inspectEntry()">Inspect Entrypoint</button>
        ${scriptButtons}
      </div>
      <div id="probe-out" class="out mono">Ready. Click any action above to inspect the restructured universal package.</div>
    </div>

    ${envRows ? `<div class="section"><div class="label">Configured Environment Parameters</div><table><tbody>${envRows}</tbody></table></div>` : ''}

    ${entryFile?.textContent ? `<div class="section"><div class="label">Normalized Entrypoint (${escapeHtml(entryFile.universalPath)})</div><pre class="mono">${escapeHtml(entryFile.textContent.slice(0, 4000))}</pre></div>` : ''}
  </div>
  <script>
    function setOut(msg) {
      document.getElementById('probe-out').textContent = msg;
      console.log(msg);
    }
    function probeConfig() {
      var cfg = window.NEXUS_PACKAGE_CONFIG;
      setOut('Verified universal config for ' + cfg.name + ' (' + cfg.runtimeTarget + ') with ' + Object.keys(cfg.envVars || {}).length + ' parameters.');
    }
    function inspectEntry() {
      var cfg = window.NEXUS_PACKAGE_CONFIG;
      setOut('Original entry "' + cfg.entryPoint + '" mapped to universal path "' + cfg.universalEntry + '". Use Device Install to execute natively.');
    }
    function runCommand(name, cmd) {
      setOut('[dry-run:' + name + '] Command prepared for local device execution: ' + cmd);
    }
  </script>
</body>
</html>`;
}

/**
 * Generates or refreshes the synthetic universal adapter files (manifest, web adapter, device scripts)
 * whenever a package is unpacked or its config/files are edited.
 */
export function buildUniversalSyntheticFiles(
  manifest: UniversalPackageManifest,
  sourceFiles: VirtualPackageFile[]
): VirtualPackageFile[] {
  const nonSynthetic = sourceFiles.filter((f) => !f.synthetic);
  const universalManifestJson = JSON.stringify(
    {
      schema: 'nexus.universal.package/v1',
      id: manifest.id,
      slug: manifest.slug,
      name: manifest.config.name,
      version: manifest.config.version,
      description: manifest.config.description,
      detectedType: manifest.detectedType,
      entryPoint: manifest.config.entryPoint,
      universalEntry: manifest.config.universalEntry,
      targetAdapters: manifest.config.targetAdapters,
      sha256: manifest.sha256,
      envVars: manifest.config.envVars,
      scripts: manifest.config.scripts,
      dependencies: manifest.config.dependencies,
      structureMap: manifest.structureMap,
      generatedAt: manifest.updatedAt,
    },
    null,
    2
  );

  const webAdapterHtml = buildSandboxedPreviewHtml(manifest, nonSynthetic);
  const installSh = generatePosixInstallScript(manifest.config.name, manifest.slug, manifest.config);
  const installPs1 = generatePowerShellInstallScript(manifest.config.name, manifest.slug, manifest.config);

  const enc = new TextEncoder();
  const synthetics: VirtualPackageFile[] = [
    {
      originalPath: '(generated)/nexus.universal.json',
      universalPath: 'config/nexus.universal.json',
      layer: 'config',
      mimeType: 'application/json',
      isBinary: false,
      textContent: universalManifestJson,
      byteSize: enc.encode(universalManifestJson).length,
      redactedCount: 0,
      redactionCategories: [],
      synthetic: true,
    },
    {
      originalPath: '(generated)/universal-sandbox.html',
      universalPath: 'targets/web-sandbox/index.html',
      layer: 'targets',
      mimeType: 'text/html',
      isBinary: false,
      textContent: webAdapterHtml,
      byteSize: enc.encode(webAdapterHtml).length,
      redactedCount: 0,
      redactionCategories: [],
      synthetic: true,
    },
    {
      originalPath: '(generated)/install.sh',
      universalPath: 'targets/device/install.sh',
      layer: 'targets',
      mimeType: 'application/x-sh',
      isBinary: false,
      textContent: installSh,
      byteSize: enc.encode(installSh).length,
      redactedCount: 0,
      redactionCategories: [],
      synthetic: true,
    },
    {
      originalPath: '(generated)/install.ps1',
      universalPath: 'targets/device/install.ps1',
      layer: 'targets',
      mimeType: 'text/plain',
      isBinary: false,
      textContent: installPs1,
      byteSize: enc.encode(installPs1).length,
      redactedCount: 0,
      redactionCategories: [],
      synthetic: true,
    },
  ];

  return [...nonSynthetic, ...synthetics];
}

/**
 * Full 5-stage safe ZIP unpack, DLP scan, auto-detection, and dynamic code structuring pipeline.
 */
export async function unpackAndRestructureZip(params: {
  file: File;
  ownerId: string;
  onProgress?: (steps: InstallPipelineStep[]) => void;
}): Promise<UnpackAndInstallResult> {
  const steps: InstallPipelineStep[] = [
    { id: 'unpack', label: 'Unpack & Safety Validation', status: 'running', detail: `Inspecting ${params.file.name}...` },
    { id: 'dlp_scan', label: 'DLP & Sensitive Data Scan', status: 'pending', detail: 'Waiting for extraction' },
    { id: 'detect', label: 'Runtime & Project Detection', status: 'pending', detail: 'Waiting for scan' },
    { id: 'restructure', label: 'Dynamic Universal Restructuring', status: 'pending', detail: 'Waiting for profile' },
    { id: 'install', label: 'Install Environment & Registry', status: 'pending', detail: 'Waiting for package' },
  ];
  const emit = () => params.onProgress?.(steps.map((s) => ({ ...s })));
  emit();

  if (params.file.size > MAX_ZIP_BYTES) {
    steps[0] = { ...steps[0], status: 'error', detail: `Archive exceeds ${formatBytes(MAX_ZIP_BYTES)} limit.` };
    emit();
    throw new Error(`Archive size (${formatBytes(params.file.size)}) exceeds the ${formatBytes(MAX_ZIP_BYTES)} safety limit.`);
  }

  let zip: JSZip;
  try {
    const buffer = await params.file.arrayBuffer();
    zip = await JSZip.loadAsync(buffer);
  } catch {
    steps[0] = { ...steps[0], status: 'error', detail: 'Invalid or corrupted .zip archive.' };
    emit();
    throw new Error('Could not read .zip archive. Please upload a valid standard ZIP file.');
  }

  const installLog: string[] = [];
  const rawValidEntries: Array<{ normalizedPath: string; entry: JSZip.JSZipObject }> = [];
  let blockedUnsafeCount = 0;

  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const { safePath, unsafeReason } = normalizeSafeZipPath(entryPath);
    if (unsafeReason) {
      blockedUnsafeCount += 1;
      installLog.push(`Security guard skipped unsafe entry: ${unsafeReason}`);
      continue;
    }
    if (!safePath) continue;
    rawValidEntries.push({ normalizedPath: safePath, entry });
  }

  if (rawValidEntries.length === 0) {
    steps[0] = { ...steps[0], status: 'error', detail: 'No valid files found inside archive.' };
    emit();
    throw new Error('Archive contains no extractable files.');
  }

  if (rawValidEntries.length > MAX_FILE_COUNT) {
    steps[0] = { ...steps[0], status: 'error', detail: `Exceeded ${MAX_FILE_COUNT} file cap.` };
    emit();
    throw new Error(`Archive contains ${rawValidEntries.length} files, exceeding the ${MAX_FILE_COUNT}-file safety limit.`);
  }

  // Strip redundant single root directory wrapper (common for GitHub downloads)
  const sharedRoot = stripSharedTopLevelDir(rawValidEntries.map((item) => item.normalizedPath));
  const rawExtracted: Array<{
    path: string;
    mimeType: string;
    isBinary: boolean;
    textContent?: string;
    binaryBase64?: string;
    byteSize: number;
  }> = [];

  let totalBytes = 0;
  for (const item of rawValidEntries) {
    const cleanPath = sharedRoot ? item.normalizedPath.slice(sharedRoot.length + 1) : item.normalizedPath;
    const isText = isLikelyTextFile(cleanPath);
    const mimeType = guessMimeType(cleanPath);

    if (isText) {
      const content = await item.entry.async('string');
      const size = new TextEncoder().encode(content).length;
      totalBytes += size;
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        steps[0] = { ...steps[0], status: 'error', detail: 'Uncompressed size limit exceeded.' };
        emit();
        throw new Error(`Uncompressed archive exceeded ${formatBytes(MAX_UNCOMPRESSED_BYTES)} safety cap.`);
      }
      rawExtracted.push({
        path: cleanPath,
        mimeType,
        isBinary: false,
        textContent: content,
        byteSize: size,
      });
    } else {
      const base64 = await item.entry.async('base64');
      const approxBytes = Math.floor((base64.length * 3) / 4);
      totalBytes += approxBytes;
      if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
        steps[0] = { ...steps[0], status: 'error', detail: 'Uncompressed size limit exceeded.' };
        emit();
        throw new Error(`Uncompressed archive exceeded ${formatBytes(MAX_UNCOMPRESSED_BYTES)} safety cap.`);
      }
      rawExtracted.push({
        path: cleanPath,
        mimeType,
        isBinary: true,
        binaryBase64: base64,
        byteSize: approxBytes,
      });
    }
  }

  installLog.push(
    `Unpacked ${rawExtracted.length} files (${formatBytes(totalBytes)})${sharedRoot ? ` from root folder "${sharedRoot}/"` : ''}.`
  );
  steps[0] = {
    ...steps[0],
    status: blockedUnsafeCount > 0 ? 'warning' : 'done',
    detail: `${rawExtracted.length} files (${formatBytes(totalBytes)})${blockedUnsafeCount > 0 ? `, ${blockedUnsafeCount} unsafe path(s) blocked` : ''}`,
  };

  // Stage 2: DLP & PII Redaction
  steps[1] = { ...steps[1], status: 'running', detail: 'Scanning text files for PII, SSNs, and secrets...' };
  emit();

  let totalRedactions = 0;
  const scannedFiles = rawExtracted.map((f) => {
    if (!f.isBinary && typeof f.textContent === 'string') {
      const res = redactSensitiveText(f.textContent);
      totalRedactions += res.redactionCount;
      return {
        ...f,
        textContent: res.text,
        redactedCount: res.redactionCount,
        redactionCategories: Array.from(res.categories),
      };
    }
    return {
      ...f,
      redactedCount: 0,
      redactionCategories: [] as string[],
    };
  });

  if (totalRedactions > 0) {
    installLog.push(`DLP auto-redacted ${totalRedactions} sensitive match(es) before installation.`);
  } else {
    installLog.push('DLP scan clean: 0 sensitive tokens or PII patterns detected.');
  }
  steps[1] = {
    ...steps[1],
    status: totalRedactions > 0 ? 'warning' : 'done',
    detail: totalRedactions > 0 ? `${totalRedactions} sensitive item(s) auto-redacted` : 'Clean (0 sensitive findings)',
  };

  // Stage 3: Project Auto-Detection
  steps[2] = { ...steps[2], status: 'running', detail: 'Analyzing manifests, entrypoints, and dependencies...' };
  emit();

  const { detectedType, config, logs: detectLogs } = detectProjectProfile(params.file.name, scannedFiles);
  installLog.push(...detectLogs);
  steps[2] = {
    ...steps[2],
    status: 'done',
    detail: `${getRuntimeLabel(detectedType)} · entry ${config.entryPoint}`,
  };

  // Stage 4: Dynamic Code Structuring into Canonical Universal Layers
  steps[3] = { ...steps[3], status: 'running', detail: 'Mapping files into canonical universal layers...' };
  emit();

  const mappedFiles: VirtualPackageFile[] = scannedFiles.map((f) => {
    const { layer, universalPath } = classifyFileLayer(f.path, config.entryPoint);
    return {
      originalPath: f.path,
      universalPath,
      layer,
      mimeType: f.mimeType,
      isBinary: f.isBinary,
      textContent: f.textContent,
      binaryBase64: f.binaryBase64,
      byteSize: f.byteSize,
      redactedCount: f.redactedCount,
      redactionCategories: f.redactionCategories,
    };
  });

  const structureMap: StructureRemapEntry[] = mappedFiles.slice(0, 80).map((f) => ({
    originalPath: f.originalPath,
    universalPath: f.universalPath,
    layer: f.layer,
    byteSize: f.byteSize,
    redactedCount: f.redactedCount,
  }));

  const digestSource = mappedFiles
    .map((f) => `${f.universalPath}:${f.byteSize}:${f.textContent?.slice(0, 256) ?? f.binaryBase64?.slice(0, 128) ?? ''}`)
    .join('|');
  const sha256 = await sha256Hex(digestSource);

  const now = new Date().toISOString();
  const slug = slugifyPackageName(config.name);
  const id = `pkg-${slug.slice(0, 28)}-${sha256.slice(0, 8)}`;

  const manifest: UniversalPackageManifest = {
    id,
    ownerId: params.ownerId,
    name: config.name,
    slug,
    version: config.version,
    description: config.description,
    detectedType,
    installStatus: totalRedactions > 0 ? 'warning_redacted' : 'installed',
    entryPoint: config.entryPoint,
    universalEntry: config.universalEntry,
    targetAdapters: config.targetAdapters,
    fileCount: mappedFiles.length,
    totalBytes,
    redactionCount: totalRedactions,
    sha256,
    config,
    structureMap,
    installLog,
    createdAt: now,
    updatedAt: now,
  };

  const fullUniversalFiles = buildUniversalSyntheticFiles(manifest, mappedFiles);
  installLog.push(
    `Dynamic code structurer mapped ${mappedFiles.length} source files + 4 universal adapters (SHA-256 ${sha256.slice(0, 12)}).`
  );

  steps[3] = {
    ...steps[3],
    status: 'done',
    detail: `Mapped to runtime/, config/, assets/, source/, targets/ (${fullUniversalFiles.length} files)`,
  };

  // Stage 5: Mark ready for install commit
  steps[4] = {
    ...steps[4],
    status: 'done',
    detail: `Installed "${manifest.name}" v${manifest.version} into studio environment`,
  };
  emit();

  return {
    manifest,
    files: fullUniversalFiles,
    steps,
  };
}

/**
 * Re-computes universal adapters and SHA-256 after a user edits project files or configuration.
 */
export async function repackageUniversalInstance(
  manifest: UniversalPackageManifest,
  editedFiles: VirtualPackageFile[],
  updatedConfig: PackageConfigValues
): Promise<{ manifest: UniversalPackageManifest; files: VirtualPackageFile[] }> {
  const nonSynthetic = editedFiles
    .filter((f) => !f.synthetic)
    .map((f) => {
      if (!f.isBinary && typeof f.textContent === 'string') {
        const dlp = redactSensitiveText(f.textContent);
        const bytes = new TextEncoder().encode(dlp.text).length;
        const { layer, universalPath } = classifyFileLayer(f.originalPath, updatedConfig.entryPoint);
        return {
          ...f,
          layer,
          universalPath,
          textContent: dlp.text,
          byteSize: bytes,
          redactedCount: dlp.redactionCount,
          redactionCategories: Array.from(dlp.categories),
        };
      }
      const { layer, universalPath } = classifyFileLayer(f.originalPath, updatedConfig.entryPoint);
      return { ...f, layer, universalPath };
    });

  const totalBytes = nonSynthetic.reduce((sum, f) => sum + f.byteSize, 0);
  const redactionCount = nonSynthetic.reduce((sum, f) => sum + f.redactedCount, 0);
  const digestSource =
    JSON.stringify(updatedConfig) +
    '|' +
    nonSynthetic.map((f) => `${f.universalPath}:${f.byteSize}:${f.textContent?.slice(0, 256) ?? ''}`).join('|');
  const sha256 = await sha256Hex(digestSource);

  const now = new Date().toISOString();
  const nextManifest: UniversalPackageManifest = {
    ...manifest,
    name: updatedConfig.name.trim().slice(0, 120) || manifest.name,
    version: updatedConfig.version.trim().slice(0, 32) || manifest.version,
    description: updatedConfig.description.trim().slice(0, 400) || manifest.description,
    detectedType: updatedConfig.runtimeTarget,
    installStatus: redactionCount > 0 ? 'warning_redacted' : 'configured',
    entryPoint: updatedConfig.entryPoint,
    universalEntry: `runtime/${updatedConfig.entryPoint.split('/').pop() || 'entry.html'}`,
    targetAdapters: updatedConfig.targetAdapters,
    fileCount: nonSynthetic.length,
    totalBytes,
    redactionCount,
    sha256,
    config: {
      ...updatedConfig,
      universalEntry: `runtime/${updatedConfig.entryPoint.split('/').pop() || 'entry.html'}`,
    },
    structureMap: nonSynthetic.slice(0, 80).map((f) => ({
      originalPath: f.originalPath,
      universalPath: f.universalPath,
      layer: f.layer,
      byteSize: f.byteSize,
      redactedCount: f.redactedCount,
    })),
    installLog: [
      ...manifest.installLog.slice(-12),
      `Repackaged universal structure at ${now.slice(11, 19)}Z (SHA-256 ${sha256.slice(0, 12)}).`,
    ],
    updatedAt: now,
  };

  const fullFiles = buildUniversalSyntheticFiles(nextManifest, nonSynthetic);
  return { manifest: nextManifest, files: fullFiles };
}

/**
 * Exports the dynamically restructured universal package as a clean .zip Blob.
 */
export async function exportUniversalZipBlob(
  manifest: UniversalPackageManifest,
  files: VirtualPackageFile[]
): Promise<Blob> {
  const zip = new JSZip();
  const root = zip.folder(manifest.slug) || zip;

  for (const file of files) {
    if (file.isBinary && file.binaryBase64) {
      root.file(file.universalPath, file.binaryBase64, { base64: true });
    } else {
      root.file(file.universalPath, file.textContent ?? '');
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Installs the restructured universal package directly onto the user's local device
 * via the browser File System Access API (showDirectoryPicker).
 */
export async function installPackageToDeviceDirectory(
  manifest: UniversalPackageManifest,
  files: VirtualPackageFile[]
): Promise<{ supported: boolean; installedCount: number; directoryName?: string; reason?: string }> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;

  if (typeof picker !== 'function') {
    return {
      supported: false,
      installedCount: 0,
      reason: 'Browser does not expose local directory access here. Use Universal .zip export instead.',
    };
  }

  try {
    const rootHandle = await picker({ mode: 'readwrite' });
    const pkgDir = await rootHandle.getDirectoryHandle(manifest.slug, { create: true });

    let written = 0;
    for (const file of files) {
      const segments = file.universalPath.split('/').filter(Boolean);
      if (segments.length === 0) continue;
      let currentDir = pkgDir;
      for (let i = 0; i < segments.length - 1; i += 1) {
        currentDir = await currentDir.getDirectoryHandle(segments[i], { create: true });
      }
      const fileName = segments[segments.length - 1];
      const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      if (file.isBinary && file.binaryBase64) {
        const binary = atob(file.binaryBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        await writable.write(bytes);
      } else {
        await writable.write(file.textContent ?? '');
      }
      await writable.close();
      written += 1;
    }

    return {
      supported: true,
      installedCount: written,
      directoryName: `${rootHandle.name}/${manifest.slug}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('AbortError') || msg.toLowerCase().includes('cancel')) {
      return { supported: true, installedCount: 0, reason: 'Folder selection canceled.' };
    }
    return {
      supported: false,
      installedCount: 0,
      reason: 'Direct folder write is restricted in this embedded frame. Downloaded Universal .zip installer bundle instead.',
    };
  }
}

// ============================================================================
// IndexedDB Virtual Filesystem + Local Manifest Cache
// ============================================================================

function openVfsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePackageFilesToLocalVfs(
  packageId: string,
  files: VirtualPackageFile[]
): Promise<void> {
  inMemoryVfsFallback.set(packageId, files);
  const db = await openVfsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(files, packageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadPackageFilesFromLocalVfs(
  packageId: string
): Promise<VirtualPackageFile[]> {
  const cached = inMemoryVfsFallback.get(packageId);
  if (cached) return cached;
  const db = await openVfsDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(packageId);
      req.onsuccess = () => {
        const data = Array.isArray(req.result) ? (req.result as VirtualPackageFile[]) : [];
        if (data.length > 0) inMemoryVfsFallback.set(packageId, data);
        resolve(data);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function deletePackageFilesFromLocalVfs(packageId: string): Promise<void> {
  inMemoryVfsFallback.delete(packageId);
  const db = await openVfsDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(packageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function loadLocalPackageRegistry(): UniversalPackageManifest[] {
  try {
    const raw = localStorage.getItem(LOCAL_REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UniversalPackageManifest[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalPackageRegistry(manifests: UniversalPackageManifest[]): void {
  try {
    localStorage.setItem(LOCAL_REGISTRY_KEY, JSON.stringify(manifests.slice(0, 60)));
  } catch {
    // Ignore storage quota errors
  }
}

// ============================================================================
// Starter Sample .zip Builders (Real ZIP Archives for One-Click Testing)
// ============================================================================

export async function createStarterSampleZip(kind: 'web_widget' | 'hybrid_toolkit'): Promise<File> {
  const zip = new JSZip();

  if (kind === 'web_widget') {
    const root = zip.folder('signal-pulse-studio')!;
    root.file(
      'package.json',
      JSON.stringify(
        {
          name: 'signal-pulse-studio',
          version: '1.2.0',
          description: 'Interactive multi-file web workbench for harmonic frequency & threshold modeling.',
          main: 'index.html',
          scripts: {
            dev: 'npx serve .',
            build: 'echo "Static universal bundle ready"',
          },
        },
        null,
        2
      )
    );
    root.file(
      '.env.example',
      'APP_BANNER_TITLE=Harmonic Signal Workbench\nDEFAULT_FREQ_HZ=42\nDEFAULT_GAIN=0.65\nTHEME_ACCENT=#0f766e\n'
    );
    root.file(
      'styles/theme.css',
      `body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; padding: 20px; }
.card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
h1 { margin: 0 0 4px; font-size: 18px; }
.sub { color: #64748b; font-size: 12px; margin-bottom: 16px; }
canvas { width: 100%; height: 180px; background: #0f172a; border-radius: 8px; display: block; margin-bottom: 14px; }
.controls { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; font-weight: 600; color: #334155; }
.row { display: flex; justify-content: space-between; align-items: center; margin-top: 12px; font-size: 12px; color: #475569; }
button { background: #0f172a; color: #fff; border: none; padding: 8px 14px; border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 600; }`
    );
    root.file(
      'scripts/app.js',
      `const cfg = (window.NEXUS_PACKAGE_CONFIG && window.NEXUS_PACKAGE_CONFIG.envVars) || {};
const titleEl = document.getElementById('app-title');
const freqInput = document.getElementById('freq');
const gainInput = document.getElementById('gain');
const readout = document.getElementById('readout');
const canvas = document.getElementById('scope');
const ctx = canvas.getContext('2d');

if (cfg.APP_BANNER_TITLE) titleEl.textContent = cfg.APP_BANNER_TITLE;
if (cfg.DEFAULT_FREQ_HZ) freqInput.value = cfg.DEFAULT_FREQ_HZ;
if (cfg.DEFAULT_GAIN) gainInput.value = cfg.DEFAULT_GAIN;

let phase = 0;
let running = true;
const accent = cfg.THEME_ACCENT || '#14b8a6';

function render() {
  const w = canvas.width = canvas.clientWidth || 640;
  const h = canvas.height = 180;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.18)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const freq = Number(freqInput.value) || 42;
  const gain = Number(gainInput.value) || 0.65;
  readout.textContent = freq + ' Hz · Gain ' + gain.toFixed(2) + ' · Universal Config Active';

  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let x = 0; x < w; x++) {
    const t = (x / w) * Math.PI * 2 * (freq / 12) + phase;
    const y = h / 2 + Math.sin(t) * (h * 0.38 * gain);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  if (running) phase += 0.04;
  requestAnimationFrame(render);
}

document.getElementById('toggle-btn').addEventListener('click', () => {
  running = !running;
  console.log('Oscillator ' + (running ? 'resumed' : 'paused') + ' at ' + freqInput.value + ' Hz');
});

console.log('Signal Pulse Studio initialized with config:', cfg);
render();`
    );
    root.file(
      'index.html',
      `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Signal Pulse Studio</title>
  <link rel="stylesheet" href="./styles/theme.css" />
</head>
<body>
  <div class="card">
    <h1 id="app-title">Harmonic Signal Workbench</h1>
    <div class="sub" id="readout">Loading universal configuration...</div>
    <canvas id="scope"></canvas>
    <div class="controls">
      <label>Frequency (Hz)<input id="freq" type="range" min="8" max="120" value="42" /></label>
      <label>Amplitude Gain<input id="gain" type="range" min="0.1" max="1" step="0.05" value="0.65" /></label>
    </div>
    <div class="row">
      <span>Edit env parameters in the Config Editor to reconfigure live.</span>
      <button id="toggle-btn">Pause / Resume</button>
    </div>
  </div>
  <script src="./scripts/app.js"></script>
</body>
</html>`
    );

    const blob = await zip.generateAsync({ type: 'blob' });
    return new File([blob], 'signal-pulse-studio.zip', { type: 'application/zip' });
  }

  // Hybrid Node + Python + Config Toolkit sample
  const root = zip.folder('nexus-data-bridge-kit')!;
  root.file(
    'package.json',
    JSON.stringify(
      {
        name: 'nexus-data-bridge-kit',
        version: '2.0.1',
        description: 'Hybrid Node.js + Python universal data bridge with portable JSON config.',
        main: 'src/cli.mjs',
        scripts: {
          start: 'node src/cli.mjs --mode universal',
          analyze: 'python3 scripts/analyzer.py --config config/settings.json',
        },
        dependencies: {
          zod: '^3.24.0',
        },
      },
      null,
      2
    )
  );
  root.file('requirements.txt', 'requests>=2.32.0\npydantic>=2.9.0\n');
  root.file(
    'config/settings.json',
    JSON.stringify(
      {
        PIPELINE_MODE: 'universal_sync',
        BATCH_SIZE: 64,
        STRICT_SCHEMA: true,
        OUTPUT_FORMAT: 'ndjson',
      },
      null,
      2
    )
  );
  root.file(
    'src/cli.mjs',
    `import fs from 'node:fs';\n\nconst configPath = process.env.NEXUS_CONFIG || './config/settings.json';\nconst cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));\nconsole.log('[nexus-data-bridge] Booting mode:', cfg.PIPELINE_MODE, 'batch:', cfg.BATCH_SIZE);\n`
  );
  root.file(
    'scripts/analyzer.py',
    `import json\nfrom pathlib import Path\n\ndef run_summary(config_path: str = "config/settings.json"):\n    cfg = json.loads(Path(config_path).read_text(encoding="utf-8"))\n    print(f"Analyzer ready: mode={cfg.get('PIPELINE_MODE')} format={cfg.get('OUTPUT_FORMAT')}")\n\nif __name__ == "__main__":\n    run_summary()\n`
  );
  root.file(
    'README.md',
    '# Nexus Data Bridge Kit\n\nA multi-runtime Node + Python toolkit structured for universal repackaging.\n'
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  return new File([blob], 'nexus-data-bridge-kit.zip', { type: 'application/zip' });
}
