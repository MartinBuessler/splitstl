// Gridfinity generator upgrades, end to end in a real browser (FR, EN, DE), on a static build of the site:
// 1. a drawer baseplate split into tiles that fit the printer's bed: ZIP (one STL per tile, keys, layout.svg / .txt) and
//    multi-object 3MF, every body a closed solid, every tile within the bed;
// 2. a tool insert from a synthetic photo (scripts/gridfinity-fixture.mjs: dark shapes on an A4 sheet in perspective):
//    sheet found, outlines measured in mm, one dropped, a corner dragged by hand, STL closed and sized to the grid;
// 3. a silhouette SVG at a given width; half-grid bins;
// 4. no page error, no request to another host, every text translated; screenshots on desktop and phone.
// Browser only: any server of the built site works (the free-mode test server of docs/OPERATIONS.md, or a static
// server of dist/ that answers /api/* with 404). Never vite preview: it proxies /api to the production API.
//   npm run pages && npx vite build
//   node scripts/e2e-gridfinity-plus.mjs http://localhost:8791        (PW_CHROMIUM=… for a Chromium already on disk)
import { chromium } from 'playwright';
import Module from 'manifold-3d';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { encodePng, FIXTURE_SHAPES, syntheticPhoto } from './gridfinity-fixture.mjs';

const base = process.argv[2] || 'http://127.0.0.1:8805';
const origin = new URL(base).host;
const out = 'dist-server/e2e-gridfinity-plus';
mkdirSync(out, { recursive: true });
let failed = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const info = (msg) => console.log(`INFO ${msg}`);

const wasm = await Module();
wasm.setup();

// Fixtures: the synthetic photo and a silhouette SVG (100 mm wide, an 80 × 20 mm bar).
const photo = syntheticPhoto();
const PHOTO = `${out}/tools-on-a4.png`;
writeFileSync(PHOTO, encodePng(photo.width, photo.height, photo.data));
const DARK = `${out}/no-sheet.png`;
writeFileSync(DARK, encodePng(400, 300, new Uint8ClampedArray(400 * 300 * 4).map((_, i) => (i % 4 === 3 ? 255 : 30))));
const SVG = `${out}/silhouette.svg`;
writeFileSync(SVG, '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect x="5" y="10" width="80" height="20" fill="#000"/></svg>');

/** Binary STL → triangle soup. */
function parseStl(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = dv.getUint32(80, true);
  const soup = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) soup[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
  return soup;
}

/** Closed solid check on a mesh (shared vertices) or a soup (welded on exact coordinates). */
function solid(verts, tris) {
  const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: verts, triVerts: tris }));
  const parts = m.decompose();
  const box = m.boundingBox();
  const r = { status: m.status(), volume: m.volume(), bodies: parts.length, size: [0, 1, 2].map((a) => box.max[a] - box.min[a]) };
  for (const p of parts) p.delete();
  m.delete();
  return r;
}
function soupSolid(soup) {
  const map = new Map(), verts = [], tris = new Uint32Array(soup.length / 3);
  for (let i = 0; i < soup.length / 3; i++) {
    const key = `${soup[i * 3]},${soup[i * 3 + 1]},${soup[i * 3 + 2]}`;
    let v = map.get(key);
    if (v === undefined) {
      v = verts.length / 3;
      map.set(key, v);
      verts.push(soup[i * 3], soup[i * 3 + 1], soup[i * 3 + 2]);
    }
    tris[i] = v;
  }
  return solid(new Float32Array(verts), tris);
}
/** Every <object> of a 3MF model as a closed-solid check. */
function objects3mf(buf) {
  const xml = strFromU8(unzipSync(new Uint8Array(buf))['3D/3dmodel.model']);
  return [...xml.matchAll(/<object id="\d+" type="model" name="([^"]*)"><mesh><vertices>([\s\S]*?)<\/vertices><triangles>([\s\S]*?)<\/triangles>/g)].map((m) => {
    const v = [...m[2].matchAll(/x="([-\d.e]+)" y="([-\d.e]+)" z="([-\d.e]+)"/g)].flatMap((x) => [+x[1], +x[2], +x[3]]);
    const t = [...m[3].matchAll(/v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((x) => [+x[1], +x[2], +x[3]]);
    return { name: m[1], ...solid(new Float32Array(v), new Uint32Array(t)) };
  });
}
const fmt = (v) => v.map((x) => x.toFixed(1)).join(' × ');

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function session(lang, viewport, run) {
  const ctx = await browser.newContext({ viewport, locale: { fr: 'fr-FR', en: 'en-GB', de: 'de-DE' }[lang], acceptDownloads: true, deviceScaleFactor: viewport.width < 500 ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [], hosts = new Set();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) hosts.add(new URL(r.url()).host);
  });
  const path = lang === 'fr' ? '/tools/gridfinity-generator.html' : `/${lang}/tools/gridfinity-generator.html`;
  await page.goto(base + path, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 60000 });
  const save = async (name) => {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.click('#download')]);
    const f = `${out}/${lang}-${d.suggestedFilename()}`;
    await d.saveAs(f);
    return { f, name: d.suggestedFilename(), buf: readFileSync(f) };
  };
  try {
    await run(page, save);
  } catch (e) {
    check(false, `[${lang}] ${e.message.split('\n')[0]}`);
    await page.screenshot({ path: `${out}/${lang}-error.png`, fullPage: true }).catch(() => {});
  }
  // Texts: no raw key, no unfilled variable.
  const text = await page.evaluate(() => document.body.innerText);
  const raw = text.match(/\b(?:gf|tgf)\.[\w.]+|\{\w+\}/g);
  check(!raw, `[${lang} ${viewport.width}px] every text translated${raw ? ': ' + [...new Set(raw)].join(', ') : ''}`);
  check(errors.length === 0, `[${lang} ${viewport.width}px] no page error${errors.length ? ': ' + errors.join(' | ') : ''}`);
  const foreign = [...hosts].filter((h) => h !== origin);
  check(foreign.length === 0, `[${lang} ${viewport.width}px] no request to another host${foreign.length ? ': ' + foreign.join(', ') : ''}`);
  await ctx.close();
}

const kind = (page, k) => page.click(`#gf-kind button[data-value="${k}"]`);
const waitIdle = (page) => page.waitForFunction(() => !/…/.test(document.querySelector('#gf-info')?.textContent || '') && !document.querySelector('#download')?.disabled, null, { timeout: 180000 });

// ---------------------------------------------------------------------------------------------------------------------
// Baseplate split to the bed

async function plateFlow(page, save, lang, drawer, printer, expectTiles, full) {
  await kind(page, 'plate');
  await page.check('#fit-on');
  await page.fill('#fit-w', String(drawer[0]));
  await page.fill('#fit-d', String(drawer[1]));
  await page.dispatchEvent('#fit-d', 'change');
  await page.selectOption('#printer', printer);
  await page.selectOption('#connectors', 'keys');
  if (full) await page.selectOption('#fill', 'half');
  await page.waitForTimeout(400);
  await page.waitForFunction((n) => (document.querySelector('#download')?.textContent || '').includes(String(n)), expectTiles, { timeout: 180000 });
  await waitIdle(page);
  const infoText = await page.textContent('#gf-info');
  check(true, `[${lang}] drawer ${drawer.join('×')} on ${printer}: ${infoText}`);
  check((await page.$$('#gf-tiles svg text')).length >= expectTiles, `[${lang}] layout drawing shows the ${expectTiles} tiles`);
  await page.screenshot({ path: `${out}/${lang}-plate-desktop.png` });
  await page.selectOption('#format', 'stl');
  const zip = await save('zip');
  check(/_tiles\.zip$/.test(zip.name), `[${lang}] ZIP of tiles: ${zip.name} (${Math.round(statSync(zip.f).size / 1024)} KB)`);
  const files = unzipSync(new Uint8Array(zip.buf));
  const names = Object.keys(files);
  const tiles = names.filter((n) => /\/tile_[A-Z]+\d+\.stl$/.test(n));
  const keys = names.find((n) => /\/keys_x\d+\.stl$/.test(n));
  check(tiles.length === expectTiles && !!keys && names.some((n) => n.endsWith('/layout.svg')) && names.some((n) => n.endsWith('/layout.txt')), `[${lang}] ZIP holds ${tiles.length} tiles named by position (${tiles.map((n) => n.split('/').pop()).join(', ')}), ${keys?.split('/').pop()}, layout.svg, layout.txt`);
  const bed = { 'bambu-a1mini': 175, 'bambu-p1s': 251, 'prusa-mk4': 205 }[printer] ?? 1e9;
  let closed = 0, inBed = 0;
  for (const n of tiles) {
    const r = soupSolid(parseStl(files[n]));
    if (r.status === 'NoError' && r.bodies === 1 && r.volume > 0) closed++;
    const [a, b] = r.size;
    if (Math.min(a, b) <= bed + 1e-3 && Math.max(a, b) <= ({ 'prusa-mk4': 245 }[printer] ?? bed) + 1e-3) inBed++;
  }
  check(closed === tiles.length, `[${lang}] ${closed}/${tiles.length} tile STLs are closed single solids`);
  check(inBed === tiles.length, `[${lang}] every tile fits the ${printer} bed minus 5 mm`);
  const k = soupSolid(parseStl(files[keys]));
  check(k.status === 'NoError' && k.bodies === Number(/keys_x(\d+)/.exec(keys)[1]), `[${lang}] ${k.bodies} connector keys, closed`);
  const txt = strFromU8(files[names.find((n) => n.endsWith('/layout.txt'))]);
  check(txt.includes('A1') && txt.split('\n').length > expectTiles + 4, `[${lang}] layout.txt lists the tiles: “${txt.split('\n')[2].trim()}”`);
  await page.selectOption('#format', '3mf');
  const m3 = await save('3mf');
  const objs = objects3mf(m3.buf);
  check(objs.length === expectTiles + 1 && objs.every((o) => o.status === 'NoError' && o.volume > 0), `[${lang}] 3MF: ${objs.length} objects (${objs.map((o) => o.name).join(', ')}), all closed`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Insert from a photo

async function insertFlow(page, save, lang, shots) {
  await kind(page, 'insert');
  await page.setInputFiles('#file', PHOTO);
  await page.waitForSelector('#gf-info[data-pockets]', { timeout: 60000 });
  await waitIdle(page);
  const rows = await page.$$eval('#outlines .gf-outline', (r) => r.map((x) => x.textContent.trim()));
  check(rows.length === FIXTURE_SHAPES.length, `[${lang}] ${rows.length} outlines found on the photo: ${rows.join(' | ')}`);
  // Sizes in mm (length × width, rounded, plus the 1 mm clearance not included): bar 120 × 25, disc 44, L 115…, driver 95 × 16.
  const dims = rows.map((r) => (/(\d+)\s*×\s*(\d+)\s*mm/.exec(r) || []).slice(1).map(Number));
  const want = [[120, 25], [44, 44], [95, 16]];
  const ok = want.every(([a, b]) => dims.some(([x, y]) => Math.abs(x - a) <= Math.max(2, a * 0.03) && Math.abs(y - b) <= Math.max(1.5, b * 0.06)));
  check(ok, `[${lang}] outline sizes match the drawn tools (bar 120 × 25, disc Ø 44, driver 95 × 16 mm)`);
  const infoText = await page.textContent('#gf-info');
  check((await page.getAttribute('#gf-info', 'data-pockets')) === '4', `[${lang}] insert: ${infoText}`);
  if (shots) await page.screenshot({ path: `${out}/${lang}-insert-desktop.png`, fullPage: false });
  await page.locator('#gf-photo').scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: `${out}/${lang}-insert-photo.png` });
  await page.selectOption('#format', 'stl');
  const stl = await save('stl');
  const r = soupSolid(parseStl(stl.buf));
  const gx = Math.round((r.size[0] + 0.5) / 42 * 2) / 2, gy = Math.round((r.size[1] + 0.5) / 42 * 2) / 2;
  check(r.status === 'NoError' && r.bodies === 1 && Math.abs(r.size[0] - (gx * 42 - 0.5)) < 0.05 && Math.abs(r.size[1] - (gy * 42 - 0.5)) < 0.05, `[${lang}] insert STL ${stl.name}: closed (${r.status}), ${fmt(r.size)} mm = ${gx} × ${gy} cells`);
  // Drop the first outline (list checkbox), then tap another on the top view: 2 pockets left.
  await page.click('#outlines input[data-keep="0"]');
  const sheet = await page.$('#sheet-canvas');
  await sheet.scrollIntoViewIfNeeded();
  const box = await sheet.boundingBox();
  // The disc (outline 2 in reading order) sits at 225, 62 mm on the 297 × 210 sheet.
  await page.mouse.click(box.x + (225 / 297) * box.width, box.y + (62 / 210) * box.height);
  await page.waitForSelector('#gf-info[data-pockets="2"]', { timeout: 60000 });
  check(true, `[${lang}] two outlines dropped (list and tap): ${await page.textContent('#gf-info')}`);
  // Drag a corner of the sheet by hand (a few px), the outlines are found again.
  const pc = await page.$('#photo-canvas');
  await pc.scrollIntoViewIfNeeded();
  const pb = await pc.boundingBox();
  const sx = pb.width / photo.width;
  const [cx, cy] = [262 * sx + pb.x, 168 * sx + pb.y];
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 3, cy - 2, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  await waitIdle(page);
  const again = await page.$$eval('#outlines .gf-outline', (x) => x.length);
  check(again === FIXTURE_SHAPES.length, `[${lang}] corner dragged by hand: ${again} outlines found again`);
}

async function silhouetteFlow(page, save, lang) {
  await kind(page, 'insert');
  await page.setInputFiles('#file', SVG);
  await page.waitForSelector('#gf-info[data-pockets]', { timeout: 60000 });
  const w = await page.inputValue('#sil-w');
  const rows = await page.$$eval('#outlines .gf-outline', (r) => r.map((x) => x.textContent.trim()));
  const d = (/(\d+)\s*×\s*(\d+)/.exec(rows[0]) || []).slice(1).map(Number);
  check(Number(w) === 100 && rows.length === 1 && Math.abs(d[0] - 80) <= 1 && Math.abs(d[1] - 20) <= 1, `[${lang}] SVG silhouette (width ${w} mm read from the file): ${rows.join(' | ')}`);
  await waitIdle(page);
  const stl = await save('stl');
  const r = soupSolid(parseStl(stl.buf));
  check(r.status === 'NoError' && r.bodies === 1, `[${lang}] silhouette insert STL closed, ${fmt(r.size)} mm`);
}

async function halfFlow(page, save, lang) {
  await kind(page, 'bin');
  await page.check('#half');
  await page.fill('#gx', '1.5');
  await page.dispatchEvent('#gx', 'change');
  await page.waitForFunction(() => /62.5|62,5|63 ×/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 60000 });
  await page.selectOption('#format', 'stl');
  const stl = await save('stl');
  const r = soupSolid(parseStl(stl.buf));
  check(r.status === 'NoError' && Math.abs(r.size[0] - 62.5) < 0.05, `[${lang}] half-grid 1.5 × 1 bin: ${stl.name}, ${fmt(r.size)} mm, closed`);
  await page.uncheck('#half');
}

// ---------------------------------------------------------------------------------------------------------------------
const desktop = { width: 1366, height: 900 }, phone = { width: 390, height: 844 };
await session('fr', desktop, async (page, save) => {
  await plateFlow(page, save, 'fr', [460, 380], 'bambu-a1mini', 9, false);
  await insertFlow(page, save, 'fr', true);
});
await session('en', desktop, async (page, save) => {
  await plateFlow(page, save, 'en', [600, 400], 'bambu-p1s', 6, true);
  await insertFlow(page, save, 'en', true);
  await silhouetteFlow(page, save, 'en');
});
await session('de', desktop, async (page, save) => {
  await plateFlow(page, save, 'de', [460, 380], 'prusa-mk4', 6, false);
  await insertFlow(page, save, 'de', true);
  await halfFlow(page, save, 'de');
  // A photo without a sheet: the corners start as a frame to drag, and the page says so.
  await kind(page, 'insert');
  await page.setInputFiles('#file', DARK);
  await page.waitForFunction(() => !document.querySelector('#msg')?.hidden, null, { timeout: 60000 });
  check((await page.isVisible('#photo-canvas')) && /Blatt/.test(await page.textContent('#msg')), `[de] no sheet in the photo: corners to place by hand (“${await page.textContent('#msg')}”)`);
});
// Phone: the photo insert and the plate drawing.
await session('fr', phone, async (page) => {
  await kind(page, 'insert');
  await page.setInputFiles('#file', PHOTO);
  await page.waitForSelector('#gf-info[data-pockets]', { timeout: 60000 });
  await waitIdle(page);
  await page.screenshot({ path: `${out}/fr-insert-phone.png`, fullPage: true });
  await page.locator('.tool-panel').screenshot({ path: `${out}/fr-insert-phone-panel.png` });
  await page.locator('#gf-photo').screenshot({ path: `${out}/fr-insert-phone-photo.png` });
  await page.locator('#stage').screenshot({ path: `${out}/fr-insert-phone-3d.png` });
  await kind(page, 'plate');
  await page.check('#fit-on');
  await page.selectOption('#printer', 'bambu-a1mini');
  await page.waitForTimeout(400);
  await waitIdle(page);
  await page.screenshot({ path: `${out}/fr-plate-phone.png`, fullPage: true });
  await page.locator('.tool-panel').screenshot({ path: `${out}/fr-plate-phone-panel.png` });
  await page.locator('#stage').screenshot({ path: `${out}/fr-plate-phone-3d.png` });
  check(true, `[fr phone] insert and plate shown: ${await page.textContent('#gf-info')}`);
});
await browser.close();
info(`screenshots and downloads in ${out}/`);
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
