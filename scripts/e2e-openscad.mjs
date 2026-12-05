// OpenSCAD customizer, end to end in a real browser, on a static build of the site (no API needed):
//   npm run pages && npx vite build
//   node <static server> dist 8808          (any static server of dist/; it must not proxy /api to production)
//   PW_CHROMIUM=<chrome-headless-shell.exe> node scripts/e2e-openscad.mjs http://127.0.0.1:8808
// 1. privacy: OpenSCAD's js, wasm and fonts come from our origin, and the page contacts no other host;
// 2. FR: the default sample renders with the official build; the form has groups, sliders and drop-downs; a slider
//    change renders again at the new size; the STL is a closed solid (manifold-3d NoError) and the 3MF holds it;
// 3. EN: the name tag (text() with the self-hosted fonts), translated captions, the .scad with the new values, a
//    preset saved in localStorage (splitstl.openscad.presets) and applied again after a reload;
// 4. DE: a .scad written here, dropped with the file it includes, renders closed; a syntax error shows OpenSCAD's
//    message; a BOSL2 include gets the "library not bundled" notice;
// 5. desktop (1366 × 900) and phone (390 × 844) screenshots in dist-server/e2e-openscad/.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import Module from 'manifold-3d';

const base = process.argv[2] || 'http://127.0.0.1:8808';
const origin = new URL(base).host;
const out = 'dist-server/e2e-openscad';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const info = (msg) => console.log(`INFO ${msg}`);

const wasm = await Module();
wasm.setup();
/** Binary or ASCII STL → welded mesh → manifold status, volume, size, bodies. */
function inspectStl(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint32(80, true);
  const soup = [];
  if (84 + n * 50 === buf.byteLength) {
    for (let t = 0, o = 84; t < n; t++, o += 50) for (let k = 0; k < 9; k++) soup.push(dv.getFloat32(o + 12 + k * 4, true));
  } else for (const m of buf.toString().matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) soup.push(+m[1], +m[2], +m[3]);
  return inspectSoup(soup);
}
function inspectSoup(soup) {
  const index = new Map(), verts = [], tris = [];
  for (let i = 0; i < soup.length; i += 3) {
    const key = `${soup[i]},${soup[i + 1]},${soup[i + 2]}`;
    let v = index.get(key);
    if (v === undefined) {
      v = verts.length / 3;
      index.set(key, v);
      verts.push(soup[i], soup[i + 1], soup[i + 2]);
    }
    tris.push(v);
  }
  const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) }));
  const box = m.boundingBox();
  const parts = m.decompose();
  const r = { status: m.status(), volume: m.volume(), bodies: parts.length, size: [0, 1, 2].map((i) => +(box.max[i] - box.min[i]).toFixed(2)), tris: tris.length / 3 };
  parts.forEach((p) => p.delete());
  m.delete();
  return r;
}
/** The vertices of every <object> of a 3MF, as triangle soups. */
function soups3mf(file) {
  const xml = strFromU8(unzipSync(new Uint8Array(readFileSync(file)))['3D/3dmodel.model']);
  return [...xml.matchAll(/<mesh>([\s\S]*?)<\/mesh>/g)].map(([, mesh]) => {
    const v = [...mesh.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map((m) => [+m[1], +m[2], +m[3]]);
    return [...mesh.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((m) => [...v[+m[1]], ...v[+m[2]], ...v[+m[3]]]);
  });
}

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM || undefined,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function session(locale, viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale, acceptDownloads: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const s = { ctx, page, requests: [], errors: [] };
  page.on('request', (r) => s.requests.push(r.url()));
  page.on('pageerror', (e) => s.errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|api\//.test(m.text()) && s.errors.push('console: ' + m.text()));
  return s;
}
/** Waits for the next finished render (ok, error or stopped) after `before` renders. */
const rendered = (page, before, timeout = 180000) =>
  page.waitForFunction((n) => Number(document.documentElement.dataset.osRenders || 0) > n, before, { timeout }).then(() => page.evaluate(() => document.documentElement.dataset.osState));
/** Waits until no render is running or scheduled; the state of the last one. */
const idle = (page, timeout = 180000) =>
  page.waitForFunction(() => !document.documentElement.dataset.osPending, null, { timeout }).then(() => page.evaluate(() => document.documentElement.dataset.osState));
const renders = (page) => page.evaluate(() => Number(document.documentElement.dataset.osRenders || 0));
const save = async (page, click, name) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]);
  const f = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(f);
  info(`${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
  return f;
};
/** Screenshot once the viewer has drawn (swiftshader can drop the first WebGL context). */
const shot = async (page, opts) => {
  await page.waitForTimeout(1200);
  await page.screenshot(opts);
};
const foreignHosts = (urls) => [...new Set(urls.filter((u) => /^https?:/.test(u)).map((u) => new URL(u).host))].filter((h) => h !== origin);

try {
  // ---------------------------------------------------------------------------------------------- FR: box sample
  {
    const { page, requests, errors, ctx } = await session('fr-FR');
    const t0 = Date.now();
    await page.goto(`${base}/tools/openscad-customizer.html`, { waitUntil: 'domcontentloaded' });
    check((await page.title()).startsWith('OpenSCAD en ligne'), `FR title: ${await page.title()}`);
    const state = await rendered(page, 0);
    check(state === 'ok', `FR: the storage box sample renders on load (${state}, ${((Date.now() - t0) / 1000).toFixed(1)} s with the engine download): ${await page.textContent('#badge')}`);
    const js = requests.filter((u) => /\/openscad\/2026\.12\.05\/openscad\.(js|wasm)$/.test(u));
    check(js.length === 2, `OpenSCAD js + wasm served from our /openscad/<version>/ (${js.map((u) => new URL(u).pathname).join(', ')})`);
    const groups = await page.$$eval('#params details.os-group > summary', (s) => s.map((x) => x.textContent));
    const sliders = await page.locator('#params input[type=range]').count();
    const selects = await page.locator('#params select').count();
    check(groups.join('|') === 'Boîte|Couvercle' && sliders >= 6 && selects === 1, `FR form: groups ${groups.join(', ')}, ${sliders} sliders, ${selects} drop-down`);
    const label = await page.textContent('#params .os-label span');
    check(label === 'Largeur intérieure (mm)', `FR: sample captions translated (${label})`);
    const size0 = await page.textContent('#results');
    check(/182,6 × 68,6 × 42 mm/.test(size0) && /Solide ferméOui/.test(size0), `FR results (box + lid beside it): ${size0}`);
    await shot(page, { path: `${out}/fr-box.png` });

    // Slider: width 80 → 120 mm (inside) renders again by itself.
    const n = await renders(page);
    await page.locator('#params input[type=range][data-p="width"]').fill('120');
    check((await page.inputValue('#params input[type=number][data-p="width"]')) === '120', 'slider and number box move together');
    check((await rendered(page, n)) === 'ok', 'FR: the slider change rendered again');
    const res = await page.textContent('#results');
    check(/262,6 × 68,6 × 42 mm/.test(res), `FR: new size after the slider (${res})`);
    const consoleText = await page.textContent('#console');
    check(/-D width=120/.test(consoleText) && /Status:\s+NoError/.test(consoleText), 'OpenSCAD console shows the -D value and Manifold’s "Status: NoError"');

    // Drop-down: no lid → one body.
    const n2 = await renders(page);
    await page.selectOption('#params select[data-p="lid"]', { label: 'Sans couvercle' });
    check((await rendered(page, n2)) === 'ok', 'FR: drop-down change rendered');
    const stl = await save(page, () => page.click('#download'), 'STL');
    const r = inspectStl(readFileSync(stl));
    check(r.status === 'NoError' && r.volume > 1000 && r.bodies === 1, `FR STL closed: ${r.status}, ${Math.round(r.volume)} mm³, ${r.bodies} body, ${r.tris} triangles`);
    check(r.size.join(' ') === '124 64 42', `FR STL size ${r.size.join(' × ')} mm`);
    await page.selectOption('#format', '3mf');
    const f3 = await save(page, () => page.click('#download'), '3MF');
    const objs = soups3mf(f3).map(inspectSoup);
    check(objs.length === 1 && objs[0].status === 'NoError' && Math.abs(objs[0].volume - r.volume) < 1, `FR 3MF: ${objs.length} object, ${objs[0]?.status}, same volume`);
    const scad = await save(page, () => page.click('#dl-scad'), '.scad with these values');
    const text = readFileSync(scad, 'utf8');
    check(/^width = 120; \/\/ \[20:5:250\]$/m.test(text) && /^lid = "none"; \/\/ \[slip:Slip-on lid, none:No lid\]$/m.test(text) && /^depth = 60;/m.test(text), '.scad download carries the new values as defaults, comments kept');
    check(foreignHosts(requests).length === 0, `FR: no request to another host (${foreignHosts(requests).join(', ') || 'none'})`);
    check(errors.length === 0, `FR: no page error ${errors.join(' | ')}`);
    await shot(page, { path: `${out}/fr-box-nolid.png` });
    await ctx.close();
  }

  // ---------------------------------------------------------------------------------------------- EN: name tag, presets
  {
    const { page, requests, errors, ctx } = await session('en-GB');
    await page.goto(`${base}/en/tools/openscad-customizer.html?sample=tag`, { waitUntil: 'domcontentloaded' });
    check((await page.title()).startsWith('OpenSCAD online'), `EN title: ${await page.title()}`);
    check((await rendered(page, 0)) === 'ok', `EN: name tag with text() renders: ${await page.textContent('#badge')}`);
    const fonts = requests.filter((u) => /\.ttf$/.test(u)).map((u) => new URL(u).pathname);
    check(fonts.length >= 2 && fonts.every((p) => p.startsWith('/openscad/liberation-2.1.5/')), `fonts from our origin: ${fonts.join(', ')}`);
    const pressed = await page.getAttribute('#samples button[data-sample="tag"]', 'aria-pressed');
    check(pressed === 'true', 'the name tag chip is selected');
    // Text and font: serif engraved, then save as a preset.
    let n = await renders(page);
    await page.fill('#params input[type=text][data-p="label"]', 'Zoë 42');
    await page.selectOption('#params select[data-p="font"]', { label: 'Liberation Serif' });
    await page.selectOption('#params select[data-p="style"]', { label: 'Engraved' });
    const state = await idle(page);
    check(state === 'ok', `EN: serif engraved text rendered (${await page.textContent('#badge')})`);
    check(fonts.length < requests.filter((u) => /\.ttf$/.test(u)).length && requests.some((u) => /LiberationSerif-Regular\.ttf$/.test(u)), 'Liberation Serif fetched when the model asks for it');
    const stl = await save(page, () => page.click('#download'), 'name tag STL');
    const r = inspectStl(readFileSync(stl));
    check(r.status === 'NoError' && r.volume > 100 && Math.abs(r.size[2] - 3) < 0.01, `EN name tag STL closed: ${r.status}, ${Math.round(r.volume)} mm³, ${r.size.join(' × ')} mm`);
    await page.fill('#preset-name', 'Serif key fob');
    await page.click('#preset-save');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('splitstl.openscad.presets') || '{}'));
    check(stored['name-tag.scad']?.['Serif key fob']?.label === 'Zoë 42', `preset stored in localStorage "splitstl.openscad.presets": ${JSON.stringify(stored)}`);
    const keys = await page.evaluate(() => Object.keys(localStorage));
    info(`localStorage keys after the visit: ${keys.join(', ')}`);
    const json = await save(page, () => page.click('#preset-export'), 'OpenSCAD parameter set');
    const sets = JSON.parse(readFileSync(json, 'utf8'));
    check(sets.fileFormatVersion === '1' && sets.parameterSets['Serif key fob'].font === 'Liberation Serif' && sets.parameterSets['Serif key fob'].ring === 'true', 'preset export is an OpenSCAD JSON parameter set');
    await shot(page, { path: `${out}/en-tag.png` });
    // After a reload the preset comes back.
    await page.goto(`${base}/en/tools/openscad-customizer.html?sample=tag`, { waitUntil: 'domcontentloaded' });
    await rendered(page, 0);
    n = await renders(page);
    await page.selectOption('#preset', 'Serif key fob');
    check((await rendered(page, n)) === 'ok' && (await page.inputValue('#params input[type=text][data-p="label"]')) === 'Zoë 42', 'preset applied again after a reload');
    check(foreignHosts(requests).length === 0, `EN: no request to another host (${foreignHosts(requests).join(', ') || 'none'})`);
    check(errors.length === 0, `EN: no page error ${errors.join(' | ')}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------------------------- DE: own files, errors
  {
    const { page, requests, errors, ctx } = await session('de-DE');
    await page.goto(`${base}/de/tools/openscad-customizer.html`, { waitUntil: 'domcontentloaded' });
    check((await page.title()).startsWith('OpenSCAD online'), `DE title: ${await page.title()}`);
    await rendered(page, 0);
    const main = `// Test knob, written by the e2e test
include <parts/knurl.scad>

/* [Knob] */
// Diameter
d = 30; // [10:1:60]
// Height
h = 12; // [5:40]
// Grip
grip = "knurl"; // [knurl:Knurled, smooth:Smooth]
// Shaft hole
hole = true;
// Size of the D-shaft
shaft = [6, 4.5];

/* [Hidden] */
$fn = 64;

difference() {
  union() {
    cylinder(d = d, h = h);
    if (grip == "knurl") knurl(d, h);
  }
  if (hole) translate([0, 0, -1]) intersection() {
    cylinder(d = shaft[0], h = h);
    translate([-shaft[0] / 2, -shaft[0] / 2 + (shaft[0] - shaft[1]), 0]) cube([shaft[0], shaft[0], h]);
  }
}
`;
    const knurl = `module knurl(d, h, n = 24) {
  for (i = [0 : n - 1]) rotate(i * 360 / n) translate([d / 2, 0, 0]) cylinder(d = 2, h = h, $fn = 12);
}
`;
    let n = await renders(page);
    await page.setInputFiles('#file', [
      { name: 'knob.scad', mimeType: 'text/plain', buffer: Buffer.from(main) },
      { name: 'knurl.scad', mimeType: 'text/plain', buffer: Buffer.from(knurl) },
      // OpenSCAD's own parameter set file next to the model: its sets become presets
      { name: 'knob.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ parameterSets: { Big: { d: '50', grip: 'smooth', shaft: '[8, 6.5]' } }, fileFormatVersion: '1' })) },
    ]);
    check((await rendered(page, n)) === 'ok', `DE: own .scad with its include renders (${await page.textContent('#file-name')})`);
    const ps = await page.$$eval('#params [data-p]', (els) => [...new Set(els.map((e) => e.dataset.p))]);
    check(ps.join(',') === 'd,h,grip,hole,shaft', `DE: parameters read from the dropped file: ${ps.join(', ')}`);
    const vec = await page.locator('#params input[data-p="shaft"]').count();
    check(vec === 2, 'vector parameter gets one box per value');
    const gl = await page.textContent('#params select[data-p="grip"] option:checked');
    check(gl === 'Knurled', `own file keeps its own captions (${gl})`);
    check(/1 Voreinstellung importiert/.test(await page.textContent('#msg')), `DE: parameter set file imported as a preset (${await page.textContent('#msg')})`);
    const stl = await save(page, () => page.click('#download'), 'knob STL');
    const r = inspectStl(readFileSync(stl));
    check(r.status === 'NoError' && r.bodies === 1 && Math.abs(r.size[2] - 12) < 0.01 && r.size[0] > 31, `DE knob STL closed: ${r.status}, ${r.size.join(' × ')} mm`);
    await shot(page, { path: `${out}/de-knob.png` });
    n = await renders(page);
    await page.selectOption('#preset', 'Big');
    check((await rendered(page, n)) === 'ok' && /50 × 50 × 12/.test((await page.textContent('#badge')).replace(/,0/g, '')), `DE: imported preset applied (${await page.textContent('#badge')})`);
    check((await page.inputValue('#params input[data-p="shaft"][data-i="1"]')) === '6.5', 'DE: vector value from the preset');

    // Syntax error: OpenSCAD's own message.
    n = await renders(page);
    await page.setInputFiles('#file', [{ name: 'broken.scad', mimeType: 'text/plain', buffer: Buffer.from('w = 10; // [1:20]\ncube([w, w, w]\nsphere(5);\n') }]);
    check((await rendered(page, n)) === 'error', 'DE: syntax error ends the render with an error');
    const msg = await page.textContent('#render-msg');
    check(/OpenSCAD hat mit einem Fehler abgebrochen/.test(msg) && /Parser error|syntax error/.test(msg) && /line \d+/.test(msg), `DE error message: ${msg}`);
    check(await page.evaluate(() => document.querySelector('#console-box').open), 'the console opens on an error');
    check((await page.textContent('#console .err')).includes('ERROR'), 'error line highlighted in the console');
    check(await page.isDisabled('#download'), 'no download after an error');
    await shot(page, { path: `${out}/de-error.png` });

    // BOSL2: not bundled, said before rendering.
    n = await renders(page);
    await page.setInputFiles('#file', [{ name: 'bosl.scad', mimeType: 'text/plain', buffer: Buffer.from('include <BOSL2/std.scad>\nsize = 20; // [5:50]\ncuboid(size, rounding = 2);\n') }]);
    await rendered(page, n);
    const lib = await page.textContent('#lib-note');
    check(/BOSL2/.test(lib) && (await page.isVisible('#lib-note')), `DE library notice: ${lib}`);
    // Code editing: the form follows.
    await page.click('.os-code summary');
    n = await renders(page);
    await page.fill('#code', 'width = 15; // [5:50]\n// Rounded\nround = false;\ncube(width);\n');
    check((await rendered(page, n)) === 'ok', 'DE: edited code renders');
    const ps2 = await page.$$eval('#params [data-p]', (els) => [...new Set(els.map((e) => e.dataset.p))]);
    check(ps2.join(',') === 'width,round', `DE: form rebuilt from the edited code (${ps2.join(', ')})`);
    // A render that never ends: Stop ends it, and the next model renders in a fresh worker.
    n = await renders(page);
    await page.setInputFiles('#file', [{ name: 'endless.scad', mimeType: 'text/plain', buffer: Buffer.from('function f(n) = n > 1e12 ? 0 : f(n + 1);\necho(f(0));\ncube(10);\n') }]);
    await page.waitForSelector('#stop:not([hidden])', { timeout: 30000 });
    await page.waitForTimeout(2500);
    check((await renders(page)) === n, 'DE: endless model still rendering after 2.5 s');
    await page.click('#stop');
    check((await rendered(page, n, 10000)) === 'stopped' && /abgebrochen/.test(await page.textContent('#render-msg')), `DE: Stop ends it (${await page.textContent('#render-msg')})`);
    n = await renders(page);
    await page.click('#samples button[data-sample="clip"]');
    check((await rendered(page, n)) === 'ok', `DE: the next model renders after a stop (${await page.textContent('#badge')})`);
    check(foreignHosts(requests).length === 0, `DE: no request to another host (${foreignHosts(requests).join(', ') || 'none'})`);
    check(errors.length === 0, `DE: no page error ${errors.join(' | ')}`);
    await ctx.close();
  }

  // ---------------------------------------------------------------------------------------------- phone
  {
    const { page, errors, ctx } = await session('fr-FR', { width: 390, height: 844 });
    await page.goto(`${base}/tools/openscad-customizer.html?sample=pot`, { waitUntil: 'domcontentloaded' });
    check((await rendered(page, 0)) === 'ok', `phone: plant pot renders (${await page.textContent('#badge')})`);
    // (main clips its overflow, so measure the panel and the viewer themselves)
    const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('.tool-panel, #stage, .tool-panel *')].map((e) => e.getBoundingClientRect().right)) - window.innerWidth);
    check(overflow <= 0, `phone: no horizontal overflow (${overflow} px)`);
    const stageFirst = await page.evaluate(() => document.querySelector('#stage').getBoundingClientRect().top < document.querySelector('.tool-panel').getBoundingClientRect().top);
    check(stageFirst, 'phone: the preview comes before the form');
    await shot(page, { path: `${out}/phone-pot.png` });
    await page.evaluate(() => document.querySelector('#params').scrollIntoView());
    await shot(page, { path: `${out}/phone-form.png` });
    check(errors.length === 0, `phone: no page error ${errors.join(' | ')}`);
    await ctx.close();
  }
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
} finally {
  await browser.close();
}
console.log(failed ? 'SOME CHECKS FAILED' : 'all checks passed');
process.exit(failed ? 1 : 0);
