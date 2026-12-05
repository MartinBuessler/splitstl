// Rebuilds the vendored Kiri:Moto FDM engine in public/kiri/ from a GridSpace grid-apps checkout.
//
//   git clone --depth 1 https://github.com/GridSpace/grid-apps.git E:\SplitSTL\src\grid-apps
//   (cd E:\SplitSTL\src\kiri-deps && npm i three@0.182.0 earcut@3.0.1)
//   node src/client/quote/kiri-build.mjs [--grid-apps <dir>] [--deps <dir>] [--dev]
//
// grid-apps is MIT (Stewart Allen). Only the FDM path is bundled: Kiri's own worker
// (src/kiri/run/worker.js -> kiri-work.js) and minion pool (src/kiri/run/minion.js -> kiri-pool.js),
// unmodified, with the CNC/laser/SLA/etc. drivers, JSZip, PNG, GPU raster, Mesh:Tool UI and
// gcode-macro (QuickJS) modules replaced by stubs (see STUBS), and one text patch (see PATCHES)
// making the optional wasm clipper URL relative to the bundle. Third-party code (three.js core
// without the WebGL renderer, Clipper, JSPoly, earcut) goes to one shared kiri-lib-<hash>.js.
// Also writes kiri-conf.js (Kiri's default settings), LICENSE.txt and src/client/quote/engine-rev.ts.
// Not part of the site build: run it by hand when updating Kiri, rerun scripts/e2e-quote.mjs, and
// commit public/kiri/. --dev skips minification (readable stack traces); --meta prints sizes.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const GA = path.resolve(arg('--grid-apps', 'E:/SplitSTL/src/grid-apps'));
const DEPS = path.resolve(arg('--deps', 'E:/SplitSTL/src/kiri-deps'), 'node_modules');
const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../../public/kiri');
const DEV = args.includes('--dev');
const SRC = path.join(GA, 'src');

if (!fs.existsSync(path.join(SRC, 'kiri/run/worker.js'))) {
  console.error(`grid-apps not found in ${GA}`);
  process.exit(1);
}

// Modules not needed for FDM estimates, replaced by stubs (path relative to grid-apps/src).
const STUBS = {
  'kiri/mode/cam/work/init-work.js': 'export const CAM = { init() {} };',
  'kiri/mode/drag/init-work.js': 'export const DRAG = { init() {} };',
  'kiri/mode/laser/init-work.js': 'export const LASER = { init() {} };',
  'kiri/mode/sla/work/init-work.js': 'export const SLA = { init() {} };',
  'kiri/mode/wedm/init-work.js': 'export const WEDM = { init() {} };',
  'kiri/mode/wjet/init-work.js': 'export const WJET = { init() {} };',
  'kiri/mode/cam/work/slicer-cam.js': 'export class Slicer { constructor() { throw new Error("CAM not bundled"); } }',
  'kiri/mode/cam/work/slicer-topo.js': 'export class Slicer { constructor() { throw new Error("CAM not bundled"); } }',
  'kiri/mode/cam/work/topo3.js': 'export class Probe {} export class Trace {} export function raster_slice() { throw new Error("CAM not bundled"); }',
  'kiri/mode/cam/work/topo4.js': 'export class Topo { constructor() { throw new Error("CAM not bundled"); } } export function rotatePoints() {}',
  // mesh tool UI api (widget.js -> mesh/util.js -> mesh/api.js pulls the whole Mesh:Tool UI)
  'mesh/api.js': 'export const api = { prefs: { map: {} } };',
  'ext/jszip-esm.js': 'export class JSZip { constructor() { throw new Error("zip not bundled"); } }',
  'load/png.js': 'export const load = { PNG: { parse() { throw new Error("png not bundled"); } } };',
  'gpu/raster.js': 'export class RasterPath { constructor() { throw new Error("gpu raster not bundled"); } }',
  // Gerber import (PCB files, since 4.7.x) pulls a Gerber parser and manifold-3d CSG: not FDM estimates.
  'load/gbr.js': 'export function toMesh() { throw new Error("gerber not bundled"); } export function parse() { throw new Error("gerber not bundled"); }',
  // gcode macro VM (QuickJS, for ";; IF" lines in device gcode) only matters for gcode export,
  // which the quote engine skips; print.ready() still awaits a VM, so hand it an inert one.
  'moto/quickjs.js': [
    'class QuickJSVM { eval() { return undefined; } setContext() {} dispose() {} }',
    'async function createVM() { return new QuickJSVM(); }',
    'export { QuickJSVM, createVM };',
  ].join('\n'),
  // Third-party libraries come from kiri-lib-<hash>.js (built separately, see LIB_ENTRY), so the
  // worker and its minions download them once. Importing it first also keeps their globals
  // (self.ClipperLib, self.JSPoly) set before any Kiri module runs, as in Kiri's own bundles.
  // three.js addons are UI only; the worker needs the core.
  'ext/three.js': [
    "import { THREE } from 'kiri-lib';",
    'const stub = class {};',
    'export { THREE };',
    'export const SVGLoader = { SVGLoader: stub };',
    'export const BufferGeometryUtils = {};',
    'export const LineMaterial = stub, Line2 = stub, LineGeometry = stub, LineSegments2 = stub, LineSegmentsGeometry = stub, TrackballControls = stub;',
    'export const MeshBVHLib = {};',
  ].join('\n'),
  'ext/clip2.js': "import 'kiri-lib';",
  'ext/jspoly.js': "import 'kiri-lib';",
  'ext/earcut.js': "import { earcut } from 'kiri-lib'; export default earcut;",
};

const slash = p => JSON.stringify(p.replace(/\\/g, '/'));
// three.core.js = three without the WebGL renderer (the worker never renders).
const LIB_ENTRY = [
  "import * as T from 'three-core';",
  `import ${slash(path.join(SRC, 'ext/clip2.js'))};`,
  `import ${slash(path.join(SRC, 'ext/jspoly.js'))};`,
  `import earcut from ${slash(path.join(DEPS, 'earcut/src/earcut.js'))};`,
  'export const THREE = Object.assign({}, T);',
  'export { earcut };',
].join('\n');

// Text patches applied when loading grid-apps files: [file, search, replace].
const PATCHES = [
  ['geo/wasm.js', "fetch('/wasm/kiri-geo.wasm')", "fetch(new URL('./kiri-geo.wasm', import.meta.url))"],
];

// Optional CommonJS requires inside jspoly.js (voronoi code paths Kiri never calls); Kiri marks them external too.
const JSPOLY_EXTERNAL = /^\.\.?\/(constants|voronoi_structures|voronoi_ctypes|thirdparty\/jsbn|collections|voronoi_predicates|voronoi_builder|point_data|segment_data|cppgen|voronoi_diagram|voronoi)$/;

const norm = p => path.resolve(p).replace(/\\/g, '/').toLowerCase();
const stubMap = new Map(Object.entries(STUBS).map(([k, v]) => [norm(path.join(SRC, k)), v]));
const patchMap = new Map(PATCHES.map(([f, a, b]) => [norm(path.join(SRC, f)), [a, b]]));

// On Windows, git checks grid-apps' symlinks out as text files holding the link target.
function followLink(file) {
  for (let i = 0; i < 4; i++) {
    let st;
    try { st = fs.statSync(file); } catch { return file; }
    if (!st.isFile() || st.size > 300) return file;
    const txt = fs.readFileSync(file, 'utf8').trim();
    if (!/^\.{1,2}\/[^\s]+$/.test(txt)) return file;
    let target = path.resolve(path.dirname(file), txt);
    const nm = path.join(GA, 'node_modules');
    if (norm(target).startsWith(norm(nm) + '/')) target = path.join(DEPS, path.relative(nm, target));
    file = target;
  }
  return file;
}

let libFile = null; // set once kiri-lib-<hash>.js is written
const kiriPlugin = {
  name: 'kiri',
  setup(b) {
    const isLib = b.initialOptions.stdin != null;
    b.onResolve({ filter: /^\.{1,2}\// }, a => {
      if (!a.importer) return;
      if (a.kind === 'require-call' && JSPOLY_EXTERNAL.test(a.path)) return { path: a.path, external: true };
      const abs = path.resolve(a.resolveDir, a.path);
      const key = norm(abs);
      if (!isLib && stubMap.has(key)) return { path: key, namespace: 'kiri-stub' };
      if (!norm(abs).startsWith(norm(SRC) + '/')) return;
      return { path: followLink(abs) };
    });
    b.onResolve({ filter: /^kiri-lib$/ }, () => ({ path: `./${libFile}`, external: true }));
    b.onResolve({ filter: /^three-core$/ }, () => ({ path: path.join(DEPS, 'three/build/three.core.js') }));
    b.onLoad({ filter: /.*/, namespace: 'kiri-stub' }, a => ({
      contents: stubMap.get(a.path), loader: 'js', resolveDir: DEPS,
    }));
    b.onLoad({ filter: /\.js$/ }, a => {
      const p = patchMap.get(norm(a.path));
      if (!p) return;
      const src = fs.readFileSync(a.path, 'utf8');
      if (!src.includes(p[0])) throw new Error(`patch target not found in ${a.path}: ${p[0]}`);
      return { contents: src.split(p[0]).join(p[1]), loader: 'js' };
    });
  },
};

const common = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: !DEV,
  legalComments: 'eof',
  logLevel: 'warning',
  logOverride: { 'duplicate-class-member': 'silent', 'duplicate-object-key': 'silent', 'direct-eval': 'silent' },
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths: [DEPS],
  external: ['module', 'node:module'],
  plugins: [kiriPlugin],
  metafile: true,
  banner: { js: '/* Kiri:Moto FDM engine (GridSpace grid-apps, MIT, (c) Stewart Allen) - see /kiri/LICENSE.txt */' },
};

fs.mkdirSync(OUT, { recursive: true });
const metas = {};
for (const f of fs.readdirSync(OUT)) if (/^kiri-.*\.js$/.test(f)) fs.rmSync(path.join(OUT, f));
// 1. third-party libraries shared by the worker and the minions, content-hashed
// (esbuild's own code splitting reorders Kiri's circular imports, codec.js <-> widget.js, and breaks)
const lib = await build({
  ...common,
  stdin: { contents: LIB_ENTRY, resolveDir: DEPS, sourcefile: 'kiri-lib.js', loader: 'js' },
  write: false,
  outfile: path.join(OUT, 'kiri-lib.js'),
  banner: { js: '/* three.js core, Clipper, JSPoly, earcut for the Kiri:Moto engine - see /kiri/LICENSE.txt */' },
});
metas.lib = lib.metafile;
const libCode = lib.outputFiles[0].contents;
libFile = `kiri-lib-${createHash('sha256').update(libCode).digest('hex').slice(0, 10)}.js`;
fs.writeFileSync(path.join(OUT, libFile), libCode);
// 2. Kiri's worker and its minion pool (each imports ./kiri-lib-<hash>.js)
metas.work = (await build({ ...common, entryPoints: [path.join(SRC, 'kiri/run/worker.js')], outfile: path.join(OUT, 'kiri-work.js') })).metafile;
metas.pool = (await build({ ...common, entryPoints: [path.join(SRC, 'kiri/run/minion.js')], outfile: path.join(OUT, 'kiri-pool.js') })).metafile;
// Kiri's default FDM device/process settings (exports `conf`), so the quote worker starts from them.
metas.conf = (await build({ ...common, entryPoints: [path.join(SRC, 'kiri/app/conf/defaults.js')], outfile: path.join(OUT, 'kiri-conf.js') })).metafile;
// Kiri's optional wasm clipper (kiri-geo.wasm) only runs with controller.assembly = true; the quote
// engine uses the JS clipper, so the wasm is not vendored (copy src/wasm/kiri-geo.wasm next to
// kiri-work.js to enable it: the PATCHES entry above makes its URL relative to the bundle).

// Provenance + every licence of the bundled code, composed from the sources themselves.
const gaVersion = JSON.parse(fs.readFileSync(path.join(GA, 'package.json'), 'utf8')).version;
let gaCommit = 'unknown';
try { gaCommit = execSync('git rev-parse HEAD', { cwd: GA }).toString().trim(); } catch { /* not a git checkout */ }
const depVersion = name => JSON.parse(fs.readFileSync(path.join(DEPS, name, 'package.json'), 'utf8')).version;
const comments = file => [...fs.readFileSync(file, 'utf8').matchAll(/\/\*[\s\S]*?\*\//g)].map(m => m[0]);
const jspoly = comments(path.join(SRC, 'ext/jspoly.js'));
const clip = comments(path.join(SRC, 'ext/clip2.js'));
const bar = '='.repeat(78);
const section = (title, body) => `${bar}\n${title}\n${bar}\n\n${body.trim()}\n\n`;
fs.writeFileSync(path.join(OUT, 'LICENSE.txt'), [
  'Files in this folder (kiri-work.js, kiri-pool.js, kiri-lib-*.js, kiri-conf.js) are a build of the FDM slicer of\n' +
  `Kiri:Moto, GridSpace grid-apps ${gaVersion} (https://github.com/GridSpace/grid-apps, commit ${gaCommit}),\n` +
  'bundled by SplitSTL with src/client/quote/kiri-build.mjs (unused modules replaced by stubs, three.js\n' +
  'reduced to its core). They contain the following software, under the licences below.\n\n',
  section('Kiri:Moto / grid-apps - MIT License', fs.readFileSync(path.join(GA, 'license.md'), 'utf8')),
  section(`three.js ${depVersion('three')} (build/three.core.js) - MIT License`, fs.readFileSync(path.join(DEPS, 'three/LICENSE'), 'utf8')),
  section(`earcut ${depVersion('earcut')} - ISC License`, fs.readFileSync(path.join(DEPS, 'earcut/LICENSE'), 'utf8')),
  section('Clipper 6.4.2 (JavaScript port, src/ext/clip2.js) - Boost Software License 1.0', clip.slice(0, 2).join('\n\n') +
    '\n\nBoost Software License - Version 1.0 - see the full text in the JSPoly section below.'),
  section('JSPoly 1.0.1 (src/ext/jspoly.js, Boost.Polygon port) - Boost Software License 1.0', jspoly[0] + '\n\n' + (jspoly[1] || '')),
  section('JSBN (Tom Wu), used by Clipper and JSPoly - BSD-style licence', jspoly[2] || ''),
].join(''));

// Cache-busting revision used by the quote worker when importing the engine files.
const rev = `${gaVersion}-${gaCommit.slice(0, 7)}`;
fs.writeFileSync(path.join(path.dirname(OUT), '../src/client/quote/engine-rev.ts'),
  `// Written by src/client/quote/kiri-build.mjs: the vendored Kiri build in public/kiri/.\nexport const ENGINE_REV = '${rev}';\n`);

if (args.includes('--meta')) {
  for (const meta of Object.values(metas)) {
    for (const [file, out] of Object.entries(meta.outputs)) {
      const rows = Object.entries(out.inputs).map(([f, v]) => [v.bytesInOutput, f]).sort((a, b) => b[0] - a[0]);
      console.log(`\n${path.basename(file)}:`);
      for (const [n, f] of rows.slice(0, 40)) console.log(String(n).padStart(9), f);
    }
  }
}
for (const f of fs.readdirSync(OUT)) console.log(`${f.padEnd(28)} ${(fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0)} KB`);
