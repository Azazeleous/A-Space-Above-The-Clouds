import JSZip from 'jszip';

export interface NotebookOutput {
  output_type: 'stream' | 'execute_result' | 'display_data' | 'error';
  name?: 'stdout' | 'stderr';
  text?: string[];
  data?: {
    'text/plain'?: string[];
    'text/html'?: string[];
    'image/png'?: string;
  };
  execution_count?: number | null;
  ename?: string;
  evalue?: string;
  traceback?: string[];
}

export interface NotebookCell {
  id: string;
  cell_type: 'markdown' | 'code';
  source: string;
  execution_count: number | null;
  outputs: NotebookOutput[];
  metadata?: Record<string, unknown>;
}

export interface CompiledNotebookDoc {
  title: string;
  filename: string;
  condaEnvName: string;
  pythonVersion: string;
  condaChannels: string[];
  condaDependencies: string[];
  pipDependencies: string[];
  cells: NotebookCell[];
}

const PYTHON_STDLIB = new Set([
  'abc', 'argparse', 'array', 'ast', 'asyncio', 'base64', 'bisect', 'builtins',
  'calendar', 'cmath', 'collections', 'concurrent', 'configparser', 'contextlib',
  'copy', 'csv', 'ctypes', 'dataclasses', 'datetime', 'decimal', 'difflib',
  'enum', 'errno', 'fnmatch', 'fractions', 'functools', 'gc', 'glob', 'gzip',
  'hashlib', 'heapq', 'hmac', 'html', 'http', 'importlib', 'inspect', 'io',
  'ipaddress', 'itertools', 'json', 'logging', 'lzma', 'math', 'mimetypes',
  'numbers', 'operator', 'os', 'pathlib', 'pickle', 'platform', 'pprint',
  'queue', 'random', 're', 'secrets', 'shutil', 'signal', 'socket', 'sqlite3',
  'ssl', 'stat', 'statistics', 'string', 'struct', 'subprocess', 'sys',
  'tarfile', 'tempfile', 'textwrap', 'threading', 'time', 'timeit', 'traceback',
  'types', 'typing', 'unicodedata', 'unittest', 'urllib', 'uuid', 'warnings',
  'weakref', 'xml', 'zipfile', 'zlib',
]);

// Packages pre-built in Pyodide CPython WASM
export const PYODIDE_SUPPORTED_PACKAGES = new Set([
  'numpy', 'pandas', 'matplotlib', 'scipy', 'scikit-learn', 'sklearn', 'networkx',
  'sympy', 'pillow', 'pil', 'pyyaml', 'yaml', 'sqlalchemy', 'beautifulsoup4',
  'bs4', 'lxml', 'statsmodels', 'regex', 'pydantic', 'packaging', 'micropip',
  'pytz', 'dateutil', 'python-dateutil', 'openpyxl', 'xlrd', 'jsonschema',
]);

const IMPORT_TO_CONDA_PKG: Record<string, string> = {
  np: 'numpy',
  numpy: 'numpy',
  pd: 'pandas',
  pandas: 'pandas',
  plt: 'matplotlib',
  matplotlib: 'matplotlib',
  sns: 'seaborn',
  seaborn: 'seaborn',
  scipy: 'scipy',
  sklearn: 'scikit-learn',
  nx: 'networkx',
  networkx: 'networkx',
  yaml: 'pyyaml',
  PIL: 'pillow',
  bs4: 'beautifulsoup4',
  cv2: 'opencv',
  torch: 'pytorch',
  tf: 'tensorflow',
  sqlalchemy: 'sqlalchemy',
  sympy: 'sympy',
  statsmodels: 'statsmodels',
  plotly: 'plotly',
  altair: 'altair',
  duckdb: 'duckdb',
  polars: 'polars',
  requests: 'requests',
  httpx: 'httpx',
  pydantic: 'pydantic',
  openpyxl: 'openpyxl',
};

export interface DetectedPackageInfo {
  importName: string;
  condaPackage: string;
  runtimeSupport: 'stdlib' | 'pyodide_and_conda' | 'anaconda_local';
}

export function createCellId(): string {
  return `cell-${Math.random().toString(36).slice(2, 10)}`;
}

export function splitSourceToIpynbLines(source: string): string[] {
  if (!source) return [];
  const rawLines = source.split('\n');
  return rawLines.map((line, idx) => (idx < rawLines.length - 1 ? `${line}\n` : line));
}

export function joinIpynbLines(source: string | string[] | undefined): string {
  if (!source) return '';
  if (Array.isArray(source)) return source.join('');
  return String(source);
}

/**
 * Detect imported Python top-level modules across all code cells and map them
 * to Conda/Anaconda packages and Pyodide browser compatibility.
 */
export function detectPythonImports(cells: NotebookCell[]): DetectedPackageInfo[] {
  const found = new Map<string, DetectedPackageInfo>();
  const importRegex = /^\s*(?:import\s+([a-zA-Z0-9_.,\s]+)|from\s+([a-zA-Z0-9_]+)(?:\.[a-zA-Z0-9_]+)*\s+import)/gm;

  for (const cell of cells) {
    if (cell.cell_type !== 'code') continue;
    let match: RegExpExecArray | null;
    importRegex.lastIndex = 0;
    while ((match = importRegex.exec(cell.source)) !== null) {
      const candidates: string[] = [];
      if (match[1]) {
        const parts = match[1].split(',');
        for (const p of parts) {
          const base = p.trim().split(/\s+as\s+/i)[0]?.split('.')[0]?.trim();
          if (base) candidates.push(base);
        }
      } else if (match[2]) {
        candidates.push(match[2].trim());
      }

      for (const mod of candidates) {
        if (!mod || mod.startsWith('_')) continue;
        const lower = mod.toLowerCase();
        if (PYTHON_STDLIB.has(lower)) {
          if (!found.has(lower)) {
            found.set(lower, {
              importName: mod,
              condaPackage: 'python (stdlib)',
              runtimeSupport: 'stdlib',
            });
          }
          continue;
        }
        const condaPkg = IMPORT_TO_CONDA_PKG[mod] || IMPORT_TO_CONDA_PKG[lower] || lower;
        const pyodideOk =
          PYODIDE_SUPPORTED_PACKAGES.has(lower) ||
          PYODIDE_SUPPORTED_PACKAGES.has(condaPkg.toLowerCase());
        if (!found.has(condaPkg)) {
          found.set(condaPkg, {
            importName: mod,
            condaPackage: condaPkg,
            runtimeSupport: pyodideOk ? 'pyodide_and_conda' : 'anaconda_local',
          });
        }
      }
    }
  }

  return Array.from(found.values()).sort((a, b) => a.condaPackage.localeCompare(b.condaPackage));
}

/**
 * Compile notebook document into valid Jupyter Notebook nbformat 4.5 JSON.
 */
export function compileToIpynbJson(doc: CompiledNotebookDoc): string {
  const nbformatPayload = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      title: doc.title,
      kernelspec: {
        display_name: `Python ${doc.pythonVersion} (Anaconda: ${doc.condaEnvName})`,
        language: 'python',
        name: 'python3',
      },
      language_info: {
        name: 'python',
        version: `${doc.pythonVersion}.0`,
        mimetype: 'text/x-python',
        codemirror_mode: { name: 'ipython', version: 3 },
        pygments_lexer: 'ipython3',
        nbconvert_exporter: 'python',
        file_extension: '.py',
      },
      anaconda_spec: {
        env_name: doc.condaEnvName,
        channels: doc.condaChannels,
        dependencies: doc.condaDependencies,
        pip: doc.pipDependencies,
        generated_by: 'Nexus Studio Notebook Compiler',
      },
    },
    cells: doc.cells.map((cell) => {
      if (cell.cell_type === 'markdown') {
        return {
          id: cell.id,
          cell_type: 'markdown',
          metadata: cell.metadata ?? {},
          source: splitSourceToIpynbLines(cell.source),
        };
      }
      return {
        id: cell.id,
        cell_type: 'code',
        execution_count: cell.execution_count,
        metadata: cell.metadata ?? {},
        source: splitSourceToIpynbLines(cell.source),
        outputs: cell.outputs,
      };
    }),
  };

  return JSON.stringify(nbformatPayload, null, 2);
}

/**
 * Parse an existing .ipynb JSON string into a CompiledNotebookDoc.
 */
export function parseIpynbJson(rawText: string, fallbackFilename = 'imported_notebook.ipynb'): CompiledNotebookDoc {
  const parsed = JSON.parse(rawText) as {
    nbformat?: number;
    metadata?: {
      title?: string;
      language_info?: { version?: string };
      anaconda_spec?: {
        env_name?: string;
        channels?: string[];
        dependencies?: string[];
        pip?: string[];
      };
    };
    cells?: Array<{
      id?: string;
      cell_type?: string;
      source?: string | string[];
      execution_count?: number | null;
      outputs?: NotebookOutput[];
      metadata?: Record<string, unknown>;
    }>;
  };

  if (!Array.isArray(parsed.cells)) {
    throw new Error('Invalid .ipynb file: missing top-level "cells" array.');
  }

  const cells: NotebookCell[] = parsed.cells
    .filter((c) => c.cell_type === 'markdown' || c.cell_type === 'code')
    .map((c) => ({
      id: typeof c.id === 'string' && c.id.trim() ? c.id : createCellId(),
      cell_type: c.cell_type === 'markdown' ? 'markdown' : 'code',
      source: joinIpynbLines(c.source),
      execution_count:
        c.cell_type === 'code' && typeof c.execution_count === 'number'
          ? c.execution_count
          : null,
      outputs: c.cell_type === 'code' && Array.isArray(c.outputs) ? c.outputs : [],
      metadata: c.metadata ?? {},
    }));

  const detected = detectPythonImports(cells)
    .filter((d) => d.runtimeSupport !== 'stdlib')
    .map((d) => d.condaPackage);

  const spec = parsed.metadata?.anaconda_spec;
  const pyVerMatch = String(parsed.metadata?.language_info?.version || '3.11').match(/^\d+\.\d+/);

  const safeName = fallbackFilename.endsWith('.ipynb')
    ? fallbackFilename
    : `${fallbackFilename.replace(/\.[^.]+$/, '')}.ipynb`;

  return {
    title: parsed.metadata?.title || safeName.replace(/\.ipynb$/i, '').replace(/[_-]+/g, ' '),
    filename: safeName,
    condaEnvName: spec?.env_name || 'nexus-anaconda-env',
    pythonVersion: pyVerMatch ? pyVerMatch[0] : '3.11',
    condaChannels: spec?.channels?.length ? spec.channels : ['conda-forge', 'defaults'],
    condaDependencies: Array.from(
      new Set([
        'jupyterlab',
        'ipykernel',
        ...(spec?.dependencies ?? []),
        ...detected,
      ])
    ),
    pipDependencies: spec?.pip ?? [],
    cells: cells.length > 0 ? cells : [{
      id: createCellId(),
      cell_type: 'markdown',
      source: '# Empty Imported Notebook',
      execution_count: null,
      outputs: [],
    }],
  };
}

/**
 * Parse a Python (.py) file (supporting Jupytext / Spyder / Anaconda `# %%` cell markers)
 * into a structured CompiledNotebookDoc.
 */
export function parsePythonToNotebook(pySource: string, filename = 'script.py'): CompiledNotebookDoc {
  const normalized = pySource.replace(/\r\n/g, '\n');
  const cellMarker = /^# %%(.*)$/gm;
  const cells: NotebookCell[] = [];

  const matches = Array.from(normalized.matchAll(cellMarker));
  if (matches.length === 0) {
    cells.push({
      id: createCellId(),
      cell_type: 'markdown',
      source: `# Compiled from \`${filename}\`\n\nImported Python script wrapped as an executable Jupyter/Anaconda notebook cell.`,
      execution_count: null,
      outputs: [],
    });
    cells.push({
      id: createCellId(),
      cell_type: 'code',
      source: normalized.trim(),
      execution_count: null,
      outputs: [],
    });
  } else {
    const preamble = normalized.slice(0, matches[0].index ?? 0).trim();
    if (preamble) {
      cells.push({
        id: createCellId(),
        cell_type: 'code',
        source: preamble,
        execution_count: null,
        outputs: [],
      });
    }

    for (let i = 0; i < matches.length; i += 1) {
      const header = (matches[i][1] || '').trim();
      const start = (matches[i].index ?? 0) + matches[i][0].length;
      const end = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
      const body = normalized.slice(start, end).trim();
      const isMd = /\[markdown\]/i.test(header);
      if (isMd) {
        const mdText = body
          .split('\n')
          .map((line) => line.replace(/^#\s?/, ''))
          .join('\n')
          .trim();
        cells.push({
          id: createCellId(),
          cell_type: 'markdown',
          source: mdText,
          execution_count: null,
          outputs: [],
        });
      } else if (body) {
        cells.push({
          id: createCellId(),
          cell_type: 'code',
          source: body,
          execution_count: null,
          outputs: [],
        });
      }
    }
  }

  const detected = detectPythonImports(cells)
    .filter((d) => d.runtimeSupport !== 'stdlib')
    .map((d) => d.condaPackage);

  const ipynbName = `${filename.replace(/\.[^.]+$/, '')}.ipynb`;
  return {
    title: filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
    filename: ipynbName,
    condaEnvName: 'nexus-anaconda-env',
    pythonVersion: '3.11',
    condaChannels: ['conda-forge', 'defaults'],
    condaDependencies: Array.from(new Set(['jupyterlab', 'ipykernel', ...detected])),
    pipDependencies: [],
    cells,
  };
}

/**
 * Compile notebook to a Jupytext / Spyder / VS Code / Anaconda `# %%` Python script.
 */
export function compileToPythonScript(doc: CompiledNotebookDoc): string {
  const lines: string[] = [
    `# -*- coding: utf-8 -*-`,
    `# Notebook: ${doc.title}`,
    `# Anaconda Environment: ${doc.condaEnvName} (Python ${doc.pythonVersion})`,
    `# Generated by Nexus Studio Notebook Compiler`,
    '',
  ];

  for (const cell of doc.cells) {
    if (cell.cell_type === 'markdown') {
      lines.push('# %% [markdown]');
      for (const mdLine of cell.source.split('\n')) {
        lines.push(mdLine ? `# ${mdLine}` : '#');
      }
      lines.push('');
    } else {
      lines.push('# %%');
      lines.push(cell.source);
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Compile an Anaconda / Conda `environment.yml` merging explicit + auto-detected imports.
 */
export function compileToCondaEnvironmentYml(doc: CompiledNotebookDoc): string {
  const detected = detectPythonImports(doc.cells)
    .filter((d) => d.runtimeSupport !== 'stdlib')
    .map((d) => d.condaPackage);

  const mergedConda = Array.from(
    new Set([
      `python=${doc.pythonVersion}`,
      'jupyterlab',
      'notebook',
      'ipykernel',
      ...doc.condaDependencies.filter((d) => !d.startsWith('python=')),
      ...detected,
    ])
  );

  const channels = doc.condaChannels.length > 0 ? doc.condaChannels : ['conda-forge', 'defaults'];

  const lines: string[] = [
    `name: ${doc.condaEnvName || 'nexus-studio-env'}`,
    'channels:',
    ...channels.map((ch) => `  - ${ch}`),
    'dependencies:',
    ...mergedConda.map((dep) => `  - ${dep}`),
  ];

  if (doc.pipDependencies.length > 0) {
    lines.push('  - pip');
    lines.push('  - pip:');
    for (const pipPkg of doc.pipDependencies) {
      lines.push(`      - ${pipPkg}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Bundle .ipynb + .py + Anaconda environment.yml + launch script into a single ZIP package.
 */
export async function buildAnacondaZipBundle(doc: CompiledNotebookDoc): Promise<Blob> {
  const zip = new JSZip();
  const baseSlug = doc.filename.replace(/\.ipynb$/i, '') || 'nexus_notebook';
  const ipynbJson = compileToIpynbJson(doc);
  const pyScript = compileToPythonScript(doc);
  const envYml = compileToCondaEnvironmentYml(doc);

  const launchScript = `#!/usr/bin/env bash
set -euo pipefail

ENV_NAME="${doc.condaEnvName || 'nexus-studio-env'}"

echo "Creating/updating Anaconda environment: $ENV_NAME"
conda env update --file environment.yml --prune || conda env create --file environment.yml

echo "Registering Jupyter kernelspec..."
conda run -n "$ENV_NAME" python -m ipykernel install --user --name "$ENV_NAME" --display-name "Python ${doc.pythonVersion} ($ENV_NAME)"

echo "Launching JupyterLab..."
conda run -n "$ENV_NAME" jupyter lab "${baseSlug}.ipynb"
`;

  const readme = `# ${doc.title}

Compiled by **Nexus Studio Notebook Compiler** for JupyterLab, Python, and Anaconda/Conda.

## Included Files

- \`${baseSlug}.ipynb\` — Standard Jupyter Notebook (nbformat 4.5) with preserved execution outputs
- \`${baseSlug}.py\` — Jupytext / Spyder / VS Code \`# %%\` cell script
- \`environment.yml\` — Reproducible Anaconda / Conda environment specification
- \`launch_anaconda_notebook.sh\` — One-command Conda environment setup and JupyterLab launcher

## Quick Start (Anaconda / Miniconda)

\`\`\`bash
conda env create -f environment.yml
conda activate ${doc.condaEnvName || 'nexus-studio-env'}
jupyter lab ${baseSlug}.ipynb
\`\`\`
`;

  zip.file(`${baseSlug}.ipynb`, ipynbJson);
  zip.file(`${baseSlug}.py`, pyScript);
  zip.file('environment.yml', envYml);
  zip.file('launch_anaconda_notebook.sh', launchScript);
  zip.file('README_ANACONDA.md', readme);

  return zip.generateAsync({ type: 'blob' });
}
