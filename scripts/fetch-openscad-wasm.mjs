// OpenSCAD compiled to WebAssembly, and the Liberation fonts its text() expects, self-hosted for the OpenSCAD customizer
// (tools/openscad-customizer.html): a visitor's browser never calls a third-party host. Downloads the pinned archives
// once from the official sources, checks their sha256, and puts the files in public/openscad/ (not in git: 14 MB).
// `npm run pages` runs it, so the build and the deploy always have them.
// Usage: node scripts/fetch-openscad-wasm.mjs [--check]   (--check: exit 1 if a file is missing, download nothing)
//
// A new version goes into a new folder (the version is part of the name): /openscad/** is cached as immutable
// (firebase.json). Change OPENSCAD_BASE / FONTS_BASE in src/client/tools/openscad-worker.ts with it
// (scripts/test-openscad.ts checks that they match).
//
// Licences: OpenSCAD is GPL-2.0-or-later with a CGAL linking exception (the build bundles CGAL, Manifold, Clipper2,
// Boost, Eigen, GLib, fontconfig, FreeType, HarfBuzz, lib3mf, libzip); source of this exact build:
// https://github.com/openscad/openscad/tree/da3cfdd2f5acc8d66ffa942cfe06aa7e97c811f7 . Liberation fonts: OFL-1.1
// (LICENSE and AUTHORS are copied next to the fonts).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';

export const ARCHIVES = [
  {
    // Official nightly WebAssembly build of the OpenSCAD project (files.openscad.org keeps the snapshots), web flavour:
    // an ES module factory + the wasm, no threads (no COOP/COEP headers needed), Manifold backend by default.
    url: 'https://files.openscad.org/snapshots/OpenSCAD-2026.12.05-WebAssembly-web.zip',
    size: 3369605,
    sha256: '20fa247ae6f449061a9e8ffd76a7c2f69d80b6f50e82432bbc456ecbfb3406d4',
    folder: 'openscad/2026.12.05',
    files: [
      ['openscad.js', 'openscad.js', 100245, '971690156a8af87b8dad9634bf8b4a46fbe456fc7651ccbf8601cfa35339250d'],
      ['openscad.wasm', 'openscad.wasm', 11065083, '8dd0dc3054e2328d57f5354ccaf508a17695e5f1b72380a2f4f025062bed8887'],
    ],
  },
  {
    // Official release of the Liberation fonts (OpenSCAD's default font is Liberation Sans).
    url: 'https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz',
    size: 2385008,
    sha256: '7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0',
    folder: 'openscad/liberation-2.1.5',
    files: [
      ['liberation-fonts-ttf-2.1.5/LiberationSans-Regular.ttf', 'LiberationSans-Regular.ttf', 410712, '76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8'],
      ['liberation-fonts-ttf-2.1.5/LiberationSans-Bold.ttf', 'LiberationSans-Bold.ttf', 414456, '788abee4c806d660e8aee46689dd8540cd4bb98da03dcc9d171ce3efd99a9173'],
      ['liberation-fonts-ttf-2.1.5/LiberationSans-Italic.ttf', 'LiberationSans-Italic.ttf', 415816, 'e5bae5c4cde31f22142753855f4f8fb86da6ff39955ed3c0a11248b0d16948b0'],
      ['liberation-fonts-ttf-2.1.5/LiberationSans-BoldItalic.ttf', 'LiberationSans-BoldItalic.ttf', 408996, '698da70fc191cc5f33ad4d6d3fe830fe4624b898ea2e3169955928b7c491f1ee'],
      ['liberation-fonts-ttf-2.1.5/LiberationSerif-Regular.ttf', 'LiberationSerif-Regular.ttf', 393576, '058ea80864aef09a23f45cbec2bb5400bc3dfbdea01c3f10538a21fcb497fb74'],
      ['liberation-fonts-ttf-2.1.5/LiberationSerif-Bold.ttf', 'LiberationSerif-Bold.ttf', 370096, 'd754ba427cfe0bca54ae052384baa8f842da5bd6550ad4da024ac441e7a7d5ce'],
      ['liberation-fonts-ttf-2.1.5/LiberationMono-Regular.ttf', 'LiberationMono-Regular.ttf', 319508, 'f2b83c763e8afd21709333370bed4774337fae82267937e2b5aea7e2fbd922c1'],
      ['liberation-fonts-ttf-2.1.5/LiberationMono-Bold.ttf', 'LiberationMono-Bold.ttf', 307996, 'bd62a0672d0b9b6710b01df434c80ad54fa5f0835207eb7b17b7a761463067bb'],
      ['liberation-fonts-ttf-2.1.5/LICENSE', 'LICENSE', 4414, '93fed46019c38bbe566b479d22148e2e8a1e85ada614accb0211c37b2c61c19b'],
      ['liberation-fonts-ttf-2.1.5/AUTHORS', 'AUTHORS', 379, 'b627404917ef824675cb24c32e2facd0b57650627955f3fc3d8a8863c5d0adfc'],
    ],
  },
];

const ROOT = 'public';
// Shared download cache for the worktrees on this PC (skipped when the drive is absent).
const CACHE = process.env.SPLITSTL_CACHE ? join(process.env.SPLITSTL_CACHE, 'openscad') : existsSync('E:/SplitSTL/cache') ? 'E:/SplitSTL/cache/openscad' : '';
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** The archive's bytes: from the shared cache when it holds the pinned file, else downloaded (and cached). */
async function archive(a) {
  const name = a.url.split('/').pop();
  const cached = CACHE && join(CACHE, name);
  if (cached && existsSync(cached) && statSync(cached).size === a.size) {
    const buf = readFileSync(cached);
    if (sha256(buf) === a.sha256) return buf;
  }
  const r = await fetch(a.url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${a.url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length !== a.size || sha256(buf) !== a.sha256) throw new Error(`${name}: size or sha256 differs from the pinned archive`);
  if (cached) {
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached + '.part', buf);
    renameSync(cached + '.part', cached);
  }
  console.log(`downloaded: ${name} (${(a.size / 1e6).toFixed(1)} MB)`);
  return buf;
}

/** Regular files of a tar archive (ustar headers of 512 bytes, then the data padded to 512). */
function untar(buf) {
  const out = {};
  for (let p = 0; p + 512 <= buf.length; ) {
    const h = buf.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const field = (o, n) => h.subarray(o, o + n).toString('latin1').replace(/\0.*$/s, '');
    const prefix = field(345, 155);
    const name = (prefix ? prefix + '/' : '') + field(0, 100);
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    if (type === '0' || type === '') out[name] = buf.subarray(p + 512, p + 512 + size);
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const check = process.argv.includes('--check');
let missing = 0;
for (const a of ARCHIVES) {
  // Present with the right size: trusted (checked by sha256 when it was written).
  const todo = a.files.filter(([, dst, size]) => !(existsSync(join(ROOT, a.folder, dst)) && statSync(join(ROOT, a.folder, dst)).size === size));
  if (!todo.length) continue;
  if (check) {
    for (const [, dst] of todo) console.error(`missing: ${join(ROOT, a.folder, dst)}`);
    missing += todo.length;
    continue;
  }
  const buf = await archive(a);
  const entries = a.url.endsWith('.zip') ? unzipSync(new Uint8Array(buf)) : untar(gunzipSync(buf));
  for (const [src, dst, size, sha] of todo) {
    const data = entries[src];
    if (!data || data.length !== size || sha256(data) !== sha) throw new Error(`${src}: missing from the archive or not the pinned file`);
    const file = join(ROOT, a.folder, dst);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file + '.part', data);
    renameSync(file + '.part', file);
    console.log(`wrote: ${file} (${(size / 1e6).toFixed(2)} MB)`);
  }
}
if (missing) {
  console.error('run: node scripts/fetch-openscad-wasm.mjs');
  process.exit(1);
}
