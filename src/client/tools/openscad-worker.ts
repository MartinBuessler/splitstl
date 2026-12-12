// Runs OpenSCAD off the main thread: the official WebAssembly build, self-hosted under /openscad/ (no third-party
// host). OpenSCAD's main() runs once per instance, so each render gets a fresh instance of the module compiled once.
// Stopping a render = terminating this worker (openscad.ts).
/// <reference lib="webworker" />
import { FONTS_CONF, OPENSCAD_BASE, OPENSCAD_WASM_BYTES, fontFiles } from '../../shared/openscad';

export interface RenderJob {
  id: number;
  /** Files of the model, paths relative to the working folder. */
  files: { path: string; data: Uint8Array }[];
  main: string;
  /** Extra arguments (-D name=value…). */
  args: string[];
  /** Text scanned for font names when the model calls text(), or null when it doesn't. */
  fontText: string | null;
  /** '' or the backend's /cdn prefix: the engine and fonts come from there first (src/client/cdn.ts). */
  base: string;
}
export type WorkerMsg =
  | { id: number; type: 'load'; loaded: number; total: number }
  | { id: number; type: 'stage'; stage: 'fonts' | 'running' }
  | { id: number; type: 'log'; text: string }
  | { id: number; type: 'done'; code: number; stl: ArrayBuffer | null; ms: number }
  | { id: number; type: 'fail'; error: string };

declare const self: DedicatedWorkerGlobalScope;
const post = (m: WorkerMsg, transfer: Transferable[] = []) => self.postMessage(m, transfer);

type Factory = (opts: Record<string, unknown>) => Promise<OpenScadInstance>;
interface OpenScadInstance {
  FS: {
    mkdir(p: string): void;
    writeFile(p: string, d: Uint8Array | string): void;
    readFile(p: string): Uint8Array;
    chdir(p: string): void;
    analyzePath(p: string): { exists: boolean };
  };
  ENV: Record<string, string>;
  callMain(args: string[]): number;
}

let compiled: Promise<WebAssembly.Module> | null = null;
let factory: Promise<Factory> | null = null;
const fonts = new Map<string, Promise<Uint8Array>>();
let base = '';

/** A site file from the backend when it answers, else from the site itself. */
async function get(path: string): Promise<Response> {
  if (base) {
    try {
      const r = await fetch(base + path);
      if (r.ok) return r;
    } catch {
      /* backend gone */
    }
  }
  return fetch(path);
}

/** Downloads (with progress) and compiles the wasm once per worker; the browser's cache serves later page views. */
function wasmModule(id: number): Promise<WebAssembly.Module> {
  compiled ??= (async () => {
    const r = await get(OPENSCAD_BASE + 'openscad.wasm');
    if (!r.ok || !r.body) throw new Error('engine_http_' + r.status);
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0, last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      if (loaded - last > 256 * 1024) {
        last = loaded;
        post({ id, type: 'load', loaded, total: OPENSCAD_WASM_BYTES });
      }
    }
    const bytes = new Uint8Array(loaded);
    let o = 0;
    for (const c of chunks) {
      bytes.set(c, o);
      o += c.length;
    }
    post({ id, type: 'load', loaded, total: loaded });
    return WebAssembly.compile(bytes);
  })();
  compiled.catch(() => (compiled = null));
  return compiled;
}

function font(url: string): Promise<Uint8Array> {
  let f = fonts.get(url);
  if (!f) {
    f = get(url).then(async (r) => {
      if (!r.ok) throw new Error('font_http_' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    });
    f.catch(() => fonts.delete(url));
    fonts.set(url, f);
  }
  return f;
}

function mkdirs(FS: OpenScadInstance['FS'], path: string) {
  let dir = '';
  for (const part of path.split('/').slice(0, -1)) {
    if (!part) continue;
    dir += '/' + part;
    if (!FS.analyzePath(dir).exists) FS.mkdir(dir);
  }
}

async function render(job: RenderJob) {
  const { id } = job;
  base = job.base || '';
  const mod = await wasmModule(id);
  factory ??= (base ? import(/* @vite-ignore */ `${base}${OPENSCAD_BASE}openscad.js`).catch(() => import(/* @vite-ignore */ `${OPENSCAD_BASE}openscad.js`)) : import(/* @vite-ignore */ `${OPENSCAD_BASE}openscad.js`)).then((m) => m.default as Factory);
  factory.catch(() => (factory = null));
  const OpenSCAD = await factory;
  let fontData: [string, Uint8Array][] = [];
  if (job.fontText !== null) {
    post({ id, type: 'stage', stage: 'fonts' });
    const urls = fontFiles(job.fontText);
    fontData = await Promise.all(urls.map(async (u) => [u.split('/').pop()!, await font(u)] as [string, Uint8Array]));
  }
  const inst = await OpenSCAD({
    noInitialRun: true,
    instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
      void WebAssembly.instantiate(mod, imports).then((i) => done(i, mod));
      return {};
    },
    print: (text: string) => post({ id, type: 'log', text }),
    printErr: (text: string) => post({ id, type: 'log', text }),
  });
  const { FS } = inst;
  if (fontData.length) {
    FS.mkdir('/fonts');
    FS.writeFile('/fonts/fonts.conf', FONTS_CONF);
    for (const [name, data] of fontData) FS.writeFile('/fonts/' + name, data);
    inst.ENV.FONTCONFIG_FILE = '/fonts/fonts.conf';
  }
  FS.mkdir('/work');
  FS.mkdir('/out');
  for (const f of job.files) {
    const path = '/work/' + f.path;
    mkdirs(FS, path);
    FS.writeFile(path, f.data);
  }
  FS.chdir('/work');
  post({ id, type: 'stage', stage: 'running' });
  const t = performance.now();
  let code: number;
  try {
    code = inst.callMain([job.main, '-o', '/out/model.stl', '--export-format=binstl', '--backend=manifold', ...job.args]);
  } catch (e) {
    throw new Error(String(e instanceof Error ? e.message : e));
  }
  const ms = Math.round(performance.now() - t);
  const stl = code === 0 && FS.analyzePath('/out/model.stl').exists ? FS.readFile('/out/model.stl') : null;
  const buf = stl ? (stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength) as ArrayBuffer) : null;
  post({ id, type: 'done', code, stl: buf, ms }, buf ? [buf] : []);
}

self.addEventListener('message', (e: MessageEvent<RenderJob>) => {
  render(e.data).catch((err) => post({ id: e.data.id, type: 'fail', error: String(err instanceof Error ? err.message : err) }));
});
