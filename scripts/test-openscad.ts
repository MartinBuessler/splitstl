// OpenSCAD customizer, without a browser:
// 1. the self-hosted build is where the page loads it (src/shared/openscad.ts = scripts/fetch-openscad-wasm.mjs);
// 2. our Customizer parser (src/shared/scad-params.ts) reads the same parameters as OpenSCAD itself (its `-o x.param`
//    export) on every sample and on tricky snippets: groups, Hidden, sliders, drop-downs with labels, vectors,
//    strings with commas, captions, duplicates, the first module definition;
// 3. values go back to OpenSCAD intact: `-D` literals (quotes, backslashes, accents, new lines) and JSON parameter sets;
// 4. every sample renders with the official WebAssembly build (Manifold backend), with its defaults and with changed
//    parameters, to closed solids (manifold-3d status NoError, volume > 0) of the expected size and number of bodies,
//    in a few seconds; text() works with the self-hosted Liberation fonts.
// node scripts/run-ts.mjs scripts/test-openscad.ts   (STL files in node_modules/.cache/openscad/)
import Module from 'manifold-3d';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { bakeValues, fromParamSet, libraryOf, paramSetValue, parseScadParams, scadIncludes, scadLiteral, stripComments, usesText, type ScadParam, type ScadValue } from '../src/shared/scad-params';
import { FONTS_CONF, OPENSCAD_BASE, OPENSCAD_FONTS_BASE, OPENSCAD_WASM_BYTES, OPENSCAD_VERSION, SCAD_SAMPLES, fontFiles } from '../src/shared/openscad';
import { weld } from '../src/shared/geometry';
import { parseSTL } from '../src/shared/stl';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const out = 'node_modules/.cache/openscad';
mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------------------------------------------------------------
console.log('— self-hosted build');
const fetchSrc = readFileSync('scripts/fetch-openscad-wasm.mjs', 'utf8');
check(fetchSrc.includes(`folder: '${OPENSCAD_BASE.replace(/^\/|\/$/g, '')}'`) && fetchSrc.includes(`OpenSCAD-${OPENSCAD_VERSION}-WebAssembly-web.zip`), `fetch script pins OpenSCAD ${OPENSCAD_VERSION} in ${OPENSCAD_BASE}`);
check(fetchSrc.includes(`folder: '${OPENSCAD_FONTS_BASE.replace(/^\/|\/$/g, '')}'`), `fetch script writes the fonts to ${OPENSCAD_FONTS_BASE}`);
check(fetchSrc.includes(`'openscad.wasm', ${OPENSCAD_WASM_BYTES},`), `wasm size ${OPENSCAD_WASM_BYTES} matches the pinned file`);
const dir = 'public' + OPENSCAD_BASE;
if (!existsSync(dir + 'openscad.wasm')) {
  console.log('FAIL OpenSCAD build missing: run node scripts/fetch-openscad-wasm.mjs');
  process.exit(1);
}
for (const f of fontFiles('Liberation Sans Liberation Serif Liberation Mono Liberation Sans:style=Bold Italic Archivo Black Bebas Neue Black Ops One Lobster Pacifico'))
  check(existsSync('public' + f), `font served at ${f}`);

// OpenSCAD in Node: the web build runs when it gets the compiled module (one compile, a fresh instance per run).
type Run = { code: number; log: string[]; ms: number; read: (p: string) => Uint8Array | null };
const { default: OpenSCAD } = await import(pathToFileURL(dir + 'openscad.js').href);
const wasmModule = await WebAssembly.compile(readFileSync(dir + 'openscad.wasm'));
async function run(files: Record<string, string>, main: string, args: string[]): Promise<Run> {
  const log: string[] = [];
  const inst = await OpenSCAD({
    noInitialRun: true,
    instantiateWasm: (imports: WebAssembly.Imports, cb: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) => {
      void WebAssembly.instantiate(wasmModule, imports).then((i) => cb(i, wasmModule));
      return {};
    },
    print: (s: string) => log.push(s),
    printErr: (s: string) => log.push(s),
  });
  const all = Object.values(files).join('\n') + args.join(' ');
  if (Object.values(files).some(usesText)) {
    inst.FS.mkdir('/fonts');
    inst.FS.writeFile('/fonts/fonts.conf', FONTS_CONF);
    for (const f of fontFiles(all)) inst.FS.writeFile('/fonts/' + f.split('/').pop(), readFileSync('public' + f));
    inst.ENV.FONTCONFIG_FILE = '/fonts/fonts.conf';
  }
  inst.FS.mkdir('/work');
  for (const [name, text] of Object.entries(files)) inst.FS.writeFile('/work/' + name, text);
  inst.FS.chdir('/work');
  const t = performance.now();
  let code = -1;
  try {
    code = inst.callMain([main, ...args]);
  } catch (e) {
    log.push('threw ' + e);
  }
  const ms = Math.round(performance.now() - t);
  return { code, log, ms, read: (p) => (inst.FS.analyzePath(p).exists ? inst.FS.readFile(p) : null) };
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— customizer parameters: ours = OpenSCAD’s');
/** Our parameters in the shape of OpenSCAD's JSON export. */
function asExport(p: ScadParam) {
  const o: Record<string, unknown> = { group: p.group, initial: p.initial, name: p.name, type: p.type };
  if (p.caption !== undefined) o.caption = p.caption;
  for (const k of ['min', 'max', 'step', 'maxLength', 'options'] as const) if (p[k] !== undefined) o[k] = p[k];
  return o;
}
const canon = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v);

const SNIPPETS: Record<string, string> = {
  'sliders and plain values': `neg = -5; // [-10:10]
mm = 20; // [10:200]
one = 50; // [100]
dec = .5; // [0:0.05:1]
grow = 5; // [0.5]
q = 0.25;
expo = 1e2;
w = 3; // 0.5
expr = 2*3;
ref = neg;
n2 = 7; // [5:5:50] trailing text
p1 = 1; p2 = 2; // [0:5]
sp=3;//[1:9]
d = 1; /* [0:9] */
$fn = 32;
`,
  'captions': `// line one
// line two
multi = 3;
/* block caption */
blk = 4;
// separated caption

gap = 5;
    // indented caption
ind = 1;
//
emptycap = 2;
//  spaced caption
sc = 3;
// [Not a group]
z = 3;
bt = true; // some text
`,
  'drop-downs': `sz = "M"; // [S:Small, M:Medium, L:Large]
opt = "a b"; // ["a b", c, 'd']
t = "comma, inside"; // [comma\\, inside, other]
str2 = "y"; // [a:A label, y:Why]
nums = 2; // [1, 2, 3]
nl = 1; // [1:One, 2:Two words, 3: Three]
lab = 1; // [ 1 : One , 2 : Two ]
zz = "zz"; // [a, b]
n4 = 4; // [1, 2, 3]
num1 = 4; // [1:One]
bad = "b"; // [a:Alpha:x, b:Beta]
b2 = false; // [true, false]
st = "s"; // [s]
s2 = "x"; // [0:10]
s = "x"; // 5
t2 = "abc"; // abc
`,
  'vectors and strings': `size = [10, 20, 30];
v = [1, 2.5, -3]; // [-10:0.5:10]
vv = [5]; // [1:9]
v4 = [1,2,3,4];
v5 = [1,2,3,4,5];
vs = ["a", "b"];
vm = [1, "a"];
emptyv = [];
nested = [[1,2],[3,4]];
ml = [1,
     2]; // [0:10]
q = "a \\"b\\" c";
esc = "a\\nb\\t\\"c\\"\\\\";
u = "ünï €";
e = "";
url = "http://example.com/a;b"; // [x, y]
`,
  'groups, Hidden, duplicates, module': `/* [Global] */
g = 1;
/* [Size] */
w = 10; // [1:1:20]
// Width again
d = 1;
a = 2;
d = 3;
/* [Global] */
g2 = 2;
/* [ Spaced Tab ] */
s = 3;
/*[Hidden]*/
h = 4;
hid = 1;
/* [Shown] */
hid = 2;
// cap after group
y = 2;
include <foo.scad>
use <lib/bar.scad>
inc = 6;
cube(1);
afterinst = 6;
function f(x) = x;
afterfn = 7;
if (g > 0) { inner = 3; cube(inner); }
module m() { cube(1); }
/* [Late] */
late = 8;
`,
};
// "Download the .scad with these values": new literals in place, comments and widgets kept.
const boxSrc = readFileSync('public/scad-samples/storage-box.scad', 'utf8');
const boxParams = parseScadParams(boxSrc);
const baked = bakeValues(boxSrc, boxParams, { ...Object.fromEntries(boxParams.map((p) => [p.name, p.initial])), width: 120, lid: 'none', clearance: 0.25 });
{
  const ps = parseScadParams(baked);
  const get = (n: string) => ps.find((p) => p.name === n)!;
  check(
    ps.length === boxParams.length && get('width').initial === 120 && get('width').min === 20 && get('lid').initial === 'none' && get('lid').options?.length === 2 && get('clearance').initial === 0.25 && get('depth').initial === 60,
    'bakeValues: new defaults written in place, sliders and drop-downs kept',
  );
  check(baked.split('\n').length === boxSrc.split('\n').length && /^width = 120; \/\/ \[20:5:250\]\r?$/m.test(baked), 'bakeValues keeps the layout (same lines, same comments)');
}
const sources: [string, string][] = [
  ...SCAD_SAMPLES.map((s) => [`sample ${s.file}`, readFileSync(`public/scad-samples/${s.file}`, 'utf8')] as [string, string]),
  ...Object.entries(SNIPPETS).map(([k, v]) => [`snippet: ${k}`, v + '\ncube(1);\n'] as [string, string]),
  ['storage box with baked values', baked],
  // a checkout with Windows line ends serves the samples with CRLF
  ...SCAD_SAMPLES.map((x) => [`${x.file} with CRLF line ends`, readFileSync(`public/scad-samples/${x.file}`, 'utf8').replace(/\r?\n/g, '\r\n')] as [string, string]),
];
for (const [label, src] of sources) {
  const ours = parseScadParams(src);
  const r = await run({ 'in.scad': src }, 'in.scad', ['-o', '/work/out.param']);
  const raw = r.read('/work/out.param');
  if (!raw) {
    check(false, `${label}: OpenSCAD wrote no parameter file (${r.log.join(' | ')})`);
    continue;
  }
  const theirs = (JSON.parse(new TextDecoder().decode(raw)) as { parameters: unknown[] }).parameters;
  const a = ours.map(asExport).map(canon), b = theirs.map(canon);
  const diff = b.map((x, i) => (x === a[i] ? '' : `\n   OpenSCAD: ${x}\n   ours:     ${a[i]}`)).filter(Boolean);
  if (a.length > b.length) diff.push(`\n   extra: ${a.slice(b.length).join(', ')}`);
  check(a.length === b.length && !diff.length, `${label}: ${ours.length} parameters, same as OpenSCAD${diff.slice(0, 3).join('')}`);
}

// The samples use what the page shows: groups, sliders, drop-downs, captions.
for (const s of SCAD_SAMPLES) {
  const ps = parseScadParams(readFileSync(`public/scad-samples/${s.file}`, 'utf8'));
  const groups = new Set(ps.map((p) => p.group));
  check(
    groups.size >= 2 && ps.some((p) => p.min !== undefined) && ps.some((p) => p.options) && ps.every((p) => p.caption) && !ps.some((p) => p.name.startsWith('$')),
    `${s.file}: ${ps.length} parameters in ${groups.size} groups (${[...groups].join(', ')}), sliders, drop-downs, a caption each`,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— values back to OpenSCAD');
{
  const tricky = ['He said "hi", then left', 'back\\slash and \\n literal', 'Zoë, Grüße, 東京 €', 'two\nlines\tand tab', ''];
  for (const s of tricky) {
    const r = await run({ 'in.scad': 's = "x";\necho(len(s));\necho([for (c = s) ord(c)]);\n' }, 'in.scad', ['-o', '/work/out.echo', '-D', `s=${scadLiteral(s)}`]);
    const echo = new TextDecoder().decode(r.read('/work/out.echo') ?? new Uint8Array());
    const cps = [...s].map((c) => c.codePointAt(0));
    check(echo.includes(`ECHO: ${cps.length}`) && echo.includes(`ECHO: [${cps.join(', ')}]`), `-D string ${JSON.stringify(s)} arrives intact (${cps.length} characters)`);
  }
  const lit: [ScadValue, string][] = [[12.5, '12.5'], [-0.25, '-0.25'], [true, 'true'], [[1, 2.5, -3], '[1, 2.5, -3]'], [1e-7, '1e-7']];
  for (const [v, want] of lit) {
    const r = await run({ 'in.scad': 'x = 0;\necho(x);\n' }, 'in.scad', ['-o', '/work/out.echo', '-D', `x=${scadLiteral(v)}`]);
    const echo = new TextDecoder().decode(r.read('/work/out.echo') ?? new Uint8Array());
    check(echo.includes(`ECHO: ${want}`), `-D ${scadLiteral(v)} → ${want}`);
  }
  // JSON parameter sets, as OpenSCAD's desktop customizer saves them.
  const src = 'w = 10; // [1:100]\nb = true;\ns = "a";\nv = [1, 2, 3];\necho(w = w, b = b, s = s, v = v);\n';
  const ps = parseScadParams(src);
  const set: Record<string, ScadValue> = { w: 55.5, b: false, s: 'Hi, "there"', v: [4, 5, 6] };
  const json = JSON.stringify({ parameterSets: { mine: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, paramSetValue(v)])) }, fileFormatVersion: '1' });
  const r = await run({ 'in.scad': src, 'in.json': json }, 'in.scad', ['-o', '/work/out.echo', '-p', '/work/in.json', '-P', 'mine']);
  const echo = new TextDecoder().decode(r.read('/work/out.echo') ?? new Uint8Array());
  // (echo prints strings without escaping their quotes)
  check(echo.includes('ECHO: w = 55.5, b = false, s = "Hi, "there"", v = [4, 5, 6]'), `JSON parameter set read by OpenSCAD: ${echo.trim()}`);
  const back = Object.fromEntries(ps.map((p) => [p.name, fromParamSet(p, paramSetValue(set[p.name]))]));
  check(canon(back) === canon(set), `JSON parameter set read back by the page: ${canon(back)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— includes, libraries, fonts');
{
  const src = '// include <commented.scad>\ninclude <BOSL2/std.scad>\nuse <MCAD/units.scad>\ninclude <parts/gear.scad>\ns = "use <not.scad>";\nlinear_extrude(1) text("A");\n';
  const inc = scadIncludes(src);
  check(canon(inc) === canon(['BOSL2/std.scad', 'MCAD/units.scad', 'parts/gear.scad']), `include/use paths: ${inc.join(', ')}`);
  check(libraryOf('BOSL2/std.scad') === 'BOSL2' && libraryOf('MCAD/units.scad') === 'MCAD' && libraryOf('parts/gear.scad') === null, 'known libraries recognised (BOSL2, MCAD), local folders not');
  check(usesText(src) && !usesText('cube(1); // text("no")\ns = "text(";'), 'text() detected outside comments and strings');
  const tag = stripComments(readFileSync('public/scad-samples/name-tag.scad', 'utf8'));
  const tagFonts = fontFiles(tag).map((f) => f.split('/').pop());
  check(tagFonts.join(',') === 'LiberationSans-Regular.ttf,LiberationSans-Bold.ttf', `name tag loads only the fonts it uses, not those listed in comments: ${tagFonts.join(', ')}`);
  check(stripComments('a = "x // y"; // [Liberation Mono]\n/* Liberation Serif */ b = 1;').includes('"x // y"') && !/Liberation/.test(stripComments('// Liberation Mono\n/* Liberation Serif */')), 'stripComments keeps strings, drops comments');
  const fonts = fontFiles('text("x", font = "Liberation Serif:style=Bold")');
  check(fonts.some((f) => f.endsWith('LiberationSerif-Bold.ttf')) && fonts.some((f) => f.endsWith('LiberationSans-Regular.ttf')) && !fonts.some((f) => /Mono/.test(f)), `fonts loaded for a serif text: ${fonts.map((f) => f.split('/').pop()).join(', ')}`);
}

// ---------------------------------------------------------------------------------------------------------------------
console.log('— samples render to closed solids');
const wasm = await Module();
wasm.setup();
function inspect(stl: Uint8Array) {
  const soup = parseSTL(stl);
  const w = weld(soup);
  const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: w.verts, triVerts: w.tris }));
  const parts = m.decompose();
  const box = m.boundingBox();
  const r = { status: m.status(), volume: m.volume(), bodies: parts.length, tris: soup.length / 9, size: [0, 1, 2].map((i) => box.max[i] - box.min[i]), minZ: box.min[2] };
  for (const p of parts) p.delete();
  m.delete();
  return r;
}
type Case = { file: string; name: string; set?: Record<string, ScadValue>; bodies: number; size?: (number | null)[]; maxMs?: number };
const CASES: Case[] = [
  { file: 'storage-box.scad', name: 'default (box + lid)', bodies: 2, size: [null, 68.6, 42] },
  { file: 'storage-box.scad', name: 'no lid, 4 dividers, square corners', set: { lid: 'none', dividers: 4, radius: 0, width: 120 }, bodies: 1, size: [124, 64, 42] },
  { file: 'wall-hook.scad', name: 'default J hook', bodies: 1, size: [35, 60, 20] },
  { file: 'wall-hook.scad', name: 'double hook, one hole, no countersink', set: { style: 'double', holes: 1, countersink: false, reach: 50 }, bodies: 1, size: [50, 60, 20] },
  { file: 'wall-hook.scad', name: 'peg', set: { style: 'peg', holes: 0 }, bodies: 1 },
  { file: 'cable-clip.scad', name: 'default (screw tab)', bodies: 1, size: [null, 10, null] },
  { file: 'cable-clip.scad', name: '4 cables on a tape pad', set: { count: 4, mount: 'tape', cable: 8 }, bodies: 1 },
  { file: 'cable-clip.scad', name: 'no base', set: { mount: 'none', count: 2 }, bodies: 1 },
  { file: 'plant-pot.scad', name: 'default (twisted hexagon, feet, saucer)', bodies: 2, size: [null, null, 93] },
  { file: 'plant-pot.scad', name: 'round, no twist, no feet, no saucer', set: { sides: 0, twist: 0, feet: false, saucer: false, hole: 0 }, bodies: 1, size: [100, 100, 90] },
  { file: 'name-tag.scad', name: 'default (raised, bold sans)', bodies: 1 },
  { file: 'name-tag.scad', name: 'engraved serif, outline, no ring', set: { style: 'engraved', font: 'Liberation Serif', shape: 'outline', ring: false, label: 'Zoë & Léo' }, bodies: 1, size: [null, null, 3] },
  { file: 'name-tag.scad', name: 'mono regular', set: { font: 'Liberation Mono', bold: false, label: 'KEY 42' }, bodies: 1 },
  { file: 'hex-bit-holder.scad', name: 'default (stepped, 2 × 6)', bodies: 1, size: [null, null, 20] },
  { file: 'hex-bit-holder.scad', name: 'flat 4 × 10, 8 mm bits', set: { style: 'flat', rows: 4, columns: 10, bit: 8 }, bodies: 1, size: [null, null, 14], maxMs: 15000 },
];
for (const c of CASES) {
  const src = readFileSync(`public/scad-samples/${c.file}`, 'utf8');
  const params = parseScadParams(src);
  const defs = Object.entries(c.set ?? {}).flatMap(([k, v]) => {
    if (!params.some((p) => p.name === k)) throw new Error(`${c.file}: no parameter ${k}`);
    return ['-D', `${k}=${scadLiteral(v)}`];
  });
  const r = await run({ [c.file]: src }, c.file, ['-o', '/work/out.stl', '--export-format=binstl', '--backend=manifold', ...defs]);
  const stl = r.read('/work/out.stl');
  const label = `${c.file} ${c.name}`;
  if (r.code !== 0 || !stl) {
    check(false, `${label}: OpenSCAD exit ${r.code}: ${r.log.filter((l) => /ERROR|WARNING/.test(l)).join(' | ')}`);
    continue;
  }
  writeFileSync(`${out}/${c.file.replace('.scad', '')}-${c.name.replace(/\W+/g, '-')}.stl`, stl);
  const info = inspect(stl);
  const warn = r.log.filter((l) => /WARNING|ERROR|Fontconfig (error|warning)/.test(l));
  console.log(`${label}: ${info.size.map((v) => v.toFixed(1)).join(' × ')} mm, ${(info.volume / 1000).toFixed(1)} cm³, ${info.tris} triangles, ${info.bodies} bodies — ${r.ms} ms`);
  check(info.status === 'NoError' && info.volume > 0, `${label}: closed solid (${info.status}, ${info.volume.toFixed(0)} mm³)`);
  check(info.bodies === c.bodies, `${label}: ${c.bodies} bodies (${info.bodies})`);
  check(Math.abs(info.minZ) < 1e-3, `${label}: sits on the bed (min z ${info.minZ.toFixed(3)})`);
  if (c.size) check(c.size.every((v, i) => v === null || Math.abs(info.size[i] - v) < 0.05), `${label}: size ${info.size.map((v) => v.toFixed(2)).join(' × ')} = ${c.size.map((v) => v ?? '·').join(' × ')}`);
  check(!warn.length, `${label}: no OpenSCAD warning${warn.length ? ': ' + warn.join(' | ') : ''}`);
  check(r.ms < (c.maxMs ?? 8000), `${label}: rendered in ${r.ms} ms (< ${c.maxMs ?? 8000})`);
}

// Errors come back as OpenSCAD's messages.
{
  const r = await run({ 'bad.scad': 'width = 10;\ncube(width\n' }, 'bad.scad', ['-o', '/work/out.stl']);
  const err = r.log.find((l) => /ERROR/.test(l)) ?? '';
  check(r.code !== 0 && /Parser error|syntax error/i.test(err) && /line \d+/.test(err), `syntax error reported: ${err}`);
  const lib = await run({ 'lib.scad': 'include <BOSL2/std.scad>\ncuboid(10);\n' }, 'lib.scad', ['-o', '/work/out.stl']);
  check(lib.log.some((l) => /Can't find include file 'BOSL2\/std.scad'/.test(l)), `missing library reported: ${lib.log.find((l) => /BOSL2/.test(l))}`);
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
