import { NotebookOutput } from './notebookCompiler';

/**
 * In-browser CPython WebAssembly kernel powered by Pyodide.
 * Runs 100% client-side in the browser sandbox (never executes untrusted Python on the backend server).
 */

interface PyodideInstance {
  runPythonAsync: (code: string) => Promise<unknown>;
  loadPackagesFromImports: (code: string) => Promise<void>;
  globals: {
    set: (name: string, value: unknown) => void;
    get: (name: string) => unknown;
  };
}

declare global {
  interface Window {
    loadPyodide?: (config?: { indexURL?: string }) => Promise<PyodideInstance>;
  }
}

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.4/full/';
const PYODIDE_SCRIPT_URL = `${PYODIDE_INDEX_URL}pyodide.js`;

let pyodidePromise: Promise<PyodideInstance> | null = null;
let pyodideScriptPromise: Promise<void> | null = null;

function loadPyodideScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Pyodide kernel requires a browser environment.'));
  }
  if (typeof window.loadPyodide === 'function') {
    return Promise.resolve();
  }
  if (!pyodideScriptPromise) {
    pyodideScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${PYODIDE_SCRIPT_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () =>
          reject(new Error('Failed to load Pyodide WebAssembly runtime script.'))
        );
        return;
      }
      const script = document.createElement('script');
      script.src = PYODIDE_SCRIPT_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onload = () => resolve();
      script.onerror = () =>
        reject(new Error('Could not fetch Pyodide CPython WebAssembly runtime from CDN.'));
      document.head.appendChild(script);
    });
  }
  return pyodideScriptPromise;
}

const KERNEL_HARNESS_BOOTSTRAP = `
import sys, io, json, base64, traceback, ast

_NEXUS_USER_NS = {}

def _nexus_execute_cell(code_str, context_json_str):
    try:
        _NEXUS_USER_NS['nexus_context'] = json.loads(context_json_str)
    except Exception:
        _NEXUS_USER_NS['nexus_context'] = {}

    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    old_stdout, old_stderr = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = stdout_buf, stderr_buf

    images_b64 = []
    result_text = None
    result_html = None
    error_obj = None

    # Hook matplotlib Agg backend if loaded or imported inside cell
    try:
        import matplotlib
        matplotlib.use('Agg', force=True)
        import matplotlib.pyplot as plt
        def _capture_show(*args, **kwargs):
            for fig_num in plt.get_fignums():
                fig = plt.figure(fig_num)
                buf = io.BytesIO()
                fig.savefig(buf, format='png', dpi=120, bbox_inches='tight', facecolor='white')
                buf.seek(0)
                images_b64.append(base64.b64encode(buf.read()).decode('ascii'))
            plt.close('all')
        plt.show = _capture_show
    except Exception:
        pass

    try:
        tree = ast.parse(code_str, mode='exec')
        last_expr = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last_expr = ast.Expression(tree.body.pop().value)
        exec(compile(tree, '<notebook-cell>', 'exec'), _NEXUS_USER_NS, _NEXUS_USER_NS)
        if last_expr is not None:
            val = eval(compile(last_expr, '<notebook-cell>', 'eval'), _NEXUS_USER_NS, _NEXUS_USER_NS)
            if val is not None:
                result_text = repr(val)
                if hasattr(val, '_repr_html_'):
                    try:
                        html_out = val._repr_html_()
                        if isinstance(html_out, str) and html_out.strip():
                            result_html = html_out
                    except Exception:
                        pass

        # Flush any unshown matplotlib figures left open
        if 'matplotlib.pyplot' in sys.modules:
            import matplotlib.pyplot as plt
            if plt.get_fignums():
                for fig_num in plt.get_fignums():
                    fig = plt.figure(fig_num)
                    buf = io.BytesIO()
                    fig.savefig(buf, format='png', dpi=120, bbox_inches='tight', facecolor='white')
                    buf.seek(0)
                    images_b64.append(base64.b64encode(buf.read()).decode('ascii'))
                plt.close('all')
    except Exception as exc:
        error_obj = {
            'ename': type(exc).__name__,
            'evalue': str(exc),
            'traceback': traceback.format_exc().splitlines(),
        }
    finally:
        sys.stdout, sys.stderr = old_stdout, old_stderr

    return json.dumps({
        'stdout': stdout_buf.getvalue(),
        'stderr': stderr_buf.getvalue(),
        'result_text': result_text,
        'result_html': result_html,
        'images': images_b64,
        'error': error_obj,
    })

def _nexus_reset_kernel():
    _NEXUS_USER_NS.clear()
`;

export async function ensurePyodideKernel(
  onStatus?: (msg: string) => void
): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      onStatus?.('Loading Pyodide CPython WebAssembly runtime...');
      await loadPyodideScript();
      if (typeof window.loadPyodide !== 'function') {
        throw new Error('Pyodide loader failed to initialize.');
      }
      onStatus?.('Bootstrapping Python 3.12 WebAssembly kernel...');
      const pyodide = await window.loadPyodide({ indexURL: PYODIDE_INDEX_URL });
      await pyodide.runPythonAsync(KERNEL_HARNESS_BOOTSTRAP);
      onStatus?.('CPython WebAssembly kernel ready');
      return pyodide;
    })().catch((err) => {
      pyodidePromise = null;
      throw err;
    });
  }
  return pyodidePromise;
}

export async function resetPyodideNamespace(): Promise<void> {
  if (!pyodidePromise) return;
  const pyodide = await pyodidePromise;
  await pyodide.runPythonAsync('_nexus_reset_kernel()');
}

export interface CellExecutionResult {
  outputs: NotebookOutput[];
  hasError: boolean;
  errorTraceText: string;
}

export async function executePythonCell(
  code: string,
  executionCount: number,
  nexusContext: Record<string, unknown>,
  onStatus?: (msg: string) => void
): Promise<CellExecutionResult> {
  const pyodide = await ensurePyodideKernel(onStatus);

  // Auto-load Pyodide packages referenced by import statements (numpy, pandas, matplotlib, scipy, etc.)
  try {
    onStatus?.('Resolving Python packages...');
    await pyodide.loadPackagesFromImports(code);
  } catch {
    // Non-fatal: let Python raise ModuleNotFoundError cleanly with Anaconda environment.yml guidance
  }

  onStatus?.(`Executing cell [${executionCount}]...`);
  pyodide.globals.set('_nexus_tmp_code', code);
  pyodide.globals.set('_nexus_tmp_ctx', JSON.stringify(nexusContext));

  const rawJson = (await pyodide.runPythonAsync(
    '_nexus_execute_cell(_nexus_tmp_code, _nexus_tmp_ctx)'
  )) as string;

  const parsed = JSON.parse(rawJson) as {
    stdout: string;
    stderr: string;
    result_text: string | null;
    result_html: string | null;
    images: string[];
    error: { ename: string; evalue: string; traceback: string[] } | null;
  };

  const outputs: NotebookOutput[] = [];

  if (parsed.stdout) {
    outputs.push({
      output_type: 'stream',
      name: 'stdout',
      text: parsed.stdout.split('\n').map((l, idx, arr) => (idx < arr.length - 1 ? `${l}\n` : l)),
    });
  }

  if (parsed.stderr) {
    outputs.push({
      output_type: 'stream',
      name: 'stderr',
      text: parsed.stderr.split('\n').map((l, idx, arr) => (idx < arr.length - 1 ? `${l}\n` : l)),
    });
  }

  for (const imgB64 of parsed.images) {
    outputs.push({
      output_type: 'display_data',
      data: {
        'image/png': imgB64,
        'text/plain': ['<matplotlib Figure>'],
      },
    });
  }

  if (parsed.result_text || parsed.result_html) {
    outputs.push({
      output_type: 'execute_result',
      execution_count: executionCount,
      data: {
        ...(parsed.result_text ? { 'text/plain': [parsed.result_text] } : {}),
        ...(parsed.result_html ? { 'text/html': [parsed.result_html] } : {}),
      },
    });
  }

  let errorTraceText = '';
  if (parsed.error) {
    outputs.push({
      output_type: 'error',
      ename: parsed.error.ename,
      evalue: parsed.error.evalue,
      traceback: parsed.error.traceback,
    });
    errorTraceText = parsed.error.traceback.join('\n');
  }

  onStatus?.('CPython WebAssembly kernel ready');

  return {
    outputs,
    hasError: Boolean(parsed.error),
    errorTraceText,
  };
}
