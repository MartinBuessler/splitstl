// Surface texture page, end to end in a real browser, on a local static build only (no API needed, never production):
//   npm run pages && npx vite build
//   node <static server> dist 8803        (answers /api/* with 404; never `vite preview`, it proxies /api to production)
//   PW_CHROMIUM=<headless shell> node scripts/e2e-texture.mjs [http://127.0.0.1:8803]
// FR / EN / DE pages, a cube (knurling, STL then 3MF), a cylinder (cylindrical projection, hexagons), your own image,
// cancel, a box without a lid refused; every download parsed (closed, oriented, size, flat bed face); no page error, no
// request to another host; screenshots on desktop and phone in dist-server/e2e-texture/.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://127.0.0.1:8803';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base)) throw new Error('local test server only');
const host = new URL(base).host;
const out = 'dist-server/e2e-texture';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

// ---------------------------------------------------------------- test models

function stl(tris, file) {
  const b = Buffer.alloc(84 + tris.length * 50);
  b.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.flat().forEach((v, k) => b.writeFloatLE(v, 84 + i * 50 + 12 + k * 4)));
  writeFileSync(file, b);
  return file;
}
function cube(s) {
  const p = (x, y, z) => [x * s, y * s, z * s];
  const q = (a, b, c, d) => [[a, b, c], [a, c, d]];
  return [
    ...q(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)),
    ...q(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)),
    ...q(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)),
    ...q(p(1, 1, 0), p(0, 1, 0), p(0, 1, 1), p(1, 1, 1)),
    ...q(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)),
    ...q(p(0, 1, 0), p(0, 0, 0), p(0, 0, 1), p(0, 1, 1)),
  ];
}
function cylinder(r, h, n) {
  const tris = [];
  const pt = (i, z) => [r * Math.cos((2 * Math.PI * (i % n)) / n), r * Math.sin((2 * Math.PI * (i % n)) / n), z];
  for (let i = 0; i < n; i++) {
    const a0 = pt(i, 0), a1 = pt(i + 1, 0), b0 = pt(i, h), b1 = pt(i + 1, h);
    tris.push([a0, a1, b1], [a0, b1, b0], [[0, 0, 0], a1, a0], [[0, 0, h], b0, b1]);
  }
  return tris;
}
const CUBE = stl(cube(40), `${out}/cube40.stl`);
const CYL = stl(cylinder(20, 50, 72), `${out}/cylinder.stl`);
// A box without its lid: one face of six missing, too large a hole to close.
const OPEN_BOX = stl(cube(30).slice(0, 2).concat(cube(30).slice(4)), `${out}/open-box.stl`);
// A greyscale picture for "your image": concentric rings.
function png(file, w, h, f) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = f(x, y);
  const crc = (b) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  return file;
}
const RINGS = png(`${out}/rings.png`, 128, 128, (x, y) => Math.round(127.5 + 127.5 * Math.cos(Math.hypot(x - 64, y - 64) / 4)));

// ---------------------------------------------------------------- file checks

/** Welded edge check: every edge used exactly twice, in opposite directions (closed and consistently oriented). */
function closed(verts, tris) {
  const edges = new Map();
  let bad = 0;
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const e = edges.get(key) ?? [0, 0];
      e[a < b ? 0 : 1]++;
      edges.set(key, e);
    }
  for (const [f, r] of edges.values()) if (f !== 1 || r !== 1) bad++;
  let vol = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]].map((i) => verts.slice(i * 3, i * 3 + 3));
    vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i += 3)
    for (let r = 0; r < 3; r++) {
      lo[r] = Math.min(lo[r], verts[i + r]);
      hi[r] = Math.max(hi[r], verts[i + r]);
    }
  // Bed face: area of the triangles lying in the lowest plane, and how many of them face up.
  let bed = 0, up = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]].map((i) => verts.slice(i * 3, i * 3 + 3));
    if (Math.abs(a[2] - lo[2]) > 1e-3 || Math.abs(b[2] - lo[2]) > 1e-3 || Math.abs(c[2] - lo[2]) > 1e-3) continue;
    const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    bed += Math.abs(nz) / 2;
    if (nz > 1e-9) up++;
  }
  return { tris: tris.length / 3, bad, vol, size: hi.map((v, i) => v - lo[i]), min: lo, bed, up };
}

function readStl(file) {
  const b = readFileSync(file);
  const n = b.readUInt32LE(80);
  if (84 + n * 50 !== b.length) throw new Error('not a binary STL');
  const ids = new Map(), verts = [], tris = [];
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const o = 84 + t * 50 + 12 + k * 12;
      const key = b.toString('hex', o, o + 12);
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
        verts.push(b.readFloatLE(o), b.readFloatLE(o + 4), b.readFloatLE(o + 8));
      }
      tris.push(id);
    }
  return closed(verts, tris);
}

function read3mf(file) {
  const files = unzipSync(new Uint8Array(readFileSync(file)));
  const xml = strFromU8(files['3D/3dmodel.model']);
  const verts = [], tris = [];
  for (const m of xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)) verts.push(+m[1], +m[2], +m[3]);
  for (const m of xml.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)) tris.push(+m[1], +m[2], +m[3]);
  return { ...closed(verts, tris), parts: Object.keys(files), unit: /unit="millimeter"/.test(xml) };
}

const mm = (v) => v.map((x) => x.toFixed(1)).join(' × ');

// ---------------------------------------------------------------- browser

const browser = await chromium.launch({
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  executablePath: process.env.PW_CHROMIUM || undefined,
});
const foreign = new Set();
const errors = [];

async function newPage(locale, viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale, acceptDownloads: true, deviceScaleFactor: 1 });
  // Anonymous counters: never sent anywhere, even locally.
  await ctx.route('**/api/events**', (r) => r.fulfill({ status: 204, body: '' }));
  const page = await ctx.newPage();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!/^(data|blob):/.test(u.protocol) && u.host !== host) foreign.add(u.host);
  });
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|404/.test(m.text()) && errors.push(`${locale}: ${m.text()}`));
  return page;
}

/** Waits for a preview made after `since` (the badge shows triangles, not "computing"). */
async function preview(page, label) {
  await page.waitForFunction(() => {
    const b = document.querySelector('#badge');
    const o = document.querySelector('#out-info')?.textContent || '';
    return b && !b.hidden && /\d/.test(b.textContent || '') && /·/.test(b.textContent || '') && o.length > 10;
  }, null, { timeout: 120000 });
  await page.waitForTimeout(300);
  return page.textContent('#badge');
}

async function save(page, label) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.click('#download')]);
  const f = `${out}/${label}-${d.suggestedFilename()}`;
  await d.saveAs(f);
  return { f, name: d.suggestedFilename(), kb: Math.round(statSync(f).size / 1024) };
}

/** Viewport screenshot from the top of the page (the tool panel and the stage side by side). */
async function shot(page, name) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png` });
}

/** Visible text with no raw key and no unfilled placeholder. */
async function texts(page, label) {
  const raw = await page.evaluate(() => {
    const txt = document.body.innerText;
    const keys = txt.match(/\b(tsx|tools|plans|cat)\.[a-zA-Z.]+\b/g) || [];
    const holes = txt.match(/\{[a-zA-Z]+\}/g) || [];
    return [...keys, ...holes];
  });
  check(raw.length === 0, `${label}: every text translated${raw.length ? ` (raw: ${raw.slice(0, 5).join(', ')})` : ''}`);
}

try {
  // ---- English: cube, knurling (default), STL then 3MF; then hexagons engraved.
  const page = await newPage('en-GB');
  await page.goto(`${base}/en/tools/stl-surface-texture.html`, { waitUntil: 'networkidle' });
  check((await page.title()).startsWith('Add texture to STL'), `EN title: ${await page.title()}`);
  check((await page.locator('.tool-seo details').count()) === 5, 'EN page: 5 FAQ entries');
  check((await page.locator('.tsx-pat').count()) === 10, 'EN page: 9 patterns + your image');
  const swatchInk = await page.$$eval('.tsx-pat canvas', (cs) => cs.every((c) => c.getContext('2d').getImageData(32, 32, 1, 1).data[3] === 255));
  check(swatchInk, 'pattern buttons drawn');
  const ld = await page.$$eval('script[type="application/ld+json"]', (s) => s.map((x) => x.textContent).join(''));
  check(/"FAQPage"/.test(ld) && /"isAccessibleForFree":true/.test(ld), 'EN page: JSON-LD with the FAQ, free web application');
  await page.setInputFiles('#file', CUBE);
  let badge = await preview(page, 'cube');
  check(/12 triangles, 40 × 40 × 40 mm/.test(await page.textContent('#model-info')), `cube loaded: ${await page.textContent('#model-info')}`);
  check(/41[.,]2 × 41[.,]2 × 40[.,]6 mm/.test(badge), `cube preview, 0.6 mm raised knurling: ${badge}`);
  const outInfo = await page.textContent('#out-info');
  check(outInfo.includes(badge.match(/· ([\d,.]+) triangles/)[1]), `download size announced exactly when the preview has the download's detail: ${outInfo}`);
  await shot(page, 'en-cube-knurl');
  await texts(page, 'EN with a model');
  let d = await save(page, 'en');
  let r = readStl(d.f);
  check(d.name === 'cube40_knurl.stl', `STL name ${d.name} (${d.kb} KB)`);
  check(r.bad === 0 && r.vol > 64000 && r.vol < 70000, `knurled cube STL closed and oriented: ${r.tris} triangles, ${r.bad} bad edges, volume ${(r.vol / 1000).toFixed(2)} cm³`);
  check(Math.abs(r.min[2]) < 1e-4 && Math.abs(r.bed - 1600) < 0.5 && r.up === 0 && r.size[0] > 40.9 && r.size[0] <= 41.21 && Math.abs(r.size[2] - 40.6) < 0.01, `bed face flat at z=0 (${r.bed.toFixed(1)} mm²), size ${mm(r.size)} (0.6 mm raised on the sides and top)`);
  const results = await page.$$eval('#results dt, #results dd', (els) => els.map((e) => e.textContent).join(' | '));
  check(/Triangles \| [\d,]+/.test(results) && /0[.,]6\d? mm/.test(results), `results shown: ${results}`);
  check(!(await page.isHidden('#split-it')), 'link to the splitter after the download');
  await page.selectOption('#format', '3mf');
  d = await save(page, 'en');
  r = read3mf(d.f);
  check(d.name.endsWith('.3mf') && r.unit && r.bad === 0 && r.tris > 10000 && Math.abs(r.bed - 1600) < 0.5, `3MF ${d.name} (${d.kb} KB): ${r.tris} triangles, closed, millimetres, bed face flat`);

  // Hexagons engraved, rotated, top kept flat too.
  await page.click('.tsx-pat[data-pattern="hex"]');
  await page.fill('#depth', '-0.8');
  await page.dispatchEvent('#depth', 'change');
  await page.fill('#rotation', '30');
  await page.dispatchEvent('#rotation', 'change');
  await page.check('#flat-top');
  await page.waitForTimeout(600);
  badge = await preview(page, 'hex');
  await shot(page, `en-cube-hex-engraved`);
  await page.selectOption('#format', 'stl');
  d = await save(page, 'en-hex');
  r = readStl(d.f);
  check(r.bad === 0 && r.vol < 64000 && r.vol > 58000 && Math.abs(r.size[2] - 40) < 1e-3 && Math.abs(r.size[0] - 40) < 1e-3, `engraved hexagons: closed, volume ${(r.vol / 1000).toFixed(2)} cm³ < 64, size ${mm(r.size)} (top and bottom stay)`);

  // ---- Cylinder, cylindrical projection, bricks, fine detail; cancel once, then finish.
  await page.setInputFiles('#file', CYL);
  await preview(page, 'cylinder');
  await page.selectOption('#projection', 'cylinder');
  await page.click('.tsx-pat[data-pattern="brick"]');
  await page.uncheck('#flat-top');
  await page.fill('#depth', '0.7');
  await page.dispatchEvent('#depth', 'change');
  await page.fill('#rotation', '0');
  await page.dispatchEvent('#rotation', 'change');
  // 1 mm tiles in fine detail: over a million triangles, long enough to cancel.
  await page.fill('#scale', '1');
  await page.dispatchEvent('#scale', 'change');
  await page.selectOption('#detail', 'fine');
  await page.waitForTimeout(600);
  await preview(page, 'cylinder bricks');
  await page.click('#download');
  await page.waitForSelector('#progress:not([hidden])', { timeout: 10000 });
  await page.click('#cancel');
  await page.waitForFunction(() => /cancel/i.test(document.querySelector('#msg')?.textContent || ''), null, { timeout: 20000 });
  check(true, `cancel: ${await page.textContent('#msg')}`);
  await preview(page, 'after cancel');
  await page.fill('#scale', '5');
  await page.dispatchEvent('#scale', 'change');
  await page.selectOption('#detail', 'normal');
  await page.waitForTimeout(600);
  await preview(page, 'cylinder normal');
  await shot(page, `en-cylinder-bricks`);
  d = await save(page, 'en-cyl');
  r = readStl(d.f);
  check(r.bad === 0 && Math.abs(r.min[2]) < 1e-4 && r.up === 0 && r.size[0] > 41 && r.size[0] < 41.45 && r.bed > 1200, `cylinder with bricks: ${r.tris} triangles, closed, Ø ${r.size[0].toFixed(2)} mm, bed face ${r.bed.toFixed(0)} mm² flat`);

  // ---- Your own image on the cube.
  await page.setInputFiles('#file', CUBE);
  await preview(page, 'cube again');
  await page.selectOption('#projection', 'triplanar');
  await page.click('.tsx-pat[data-pattern="image"]');
  await page.setInputFiles('#image', RINGS);
  await page.waitForFunction(() => document.querySelector('.tsx-pat[data-pattern="image"]')?.getAttribute('aria-pressed') === 'true', null, { timeout: 10000 });
  await page.waitForTimeout(600);
  await preview(page, 'image');
  check(/rings\.png/.test(await page.textContent('#image-name')), `image chosen: ${await page.textContent('#image-name')}`);
  await shot(page, `en-cube-image`);
  d = await save(page, 'en-image');
  r = readStl(d.f);
  check(d.name === 'cube40_image.stl' && r.bad === 0 && Math.abs(r.bed - 1600) < 0.5, `image texture STL closed, bed face flat (${r.tris} triangles)`);

  // ---- A box without its lid is refused with a clear message.
  await page.setInputFiles('#file', OPEN_BOX);
  await page.waitForFunction(() => !document.querySelector('#msg')?.hidden, null, { timeout: 20000 });
  const msg = await page.textContent('#msg');
  check(/not closed \(4 open edges\)/.test(msg) && (await page.isDisabled('#download')), `box without a lid refused: ${msg}`);
  check(!(await page.textContent('#model-info')) && (await page.isHidden('#badge')), 'no stale model facts or preview badge left from the previous model');
  await shot(page, 'en-open-box-refused');
  await page.close();

  // ---- French and German pages, phone layout.
  for (const [lang, locale, title] of [['fr', 'fr-FR', 'Texture STL'], ['de', 'de-DE', 'STL Textur hinzufügen']]) {
    const p = await newPage(locale);
    const path = lang === 'fr' ? '/tools/stl-surface-texture.html' : `/${lang}/tools/stl-surface-texture.html`;
    await p.goto(`${base}${path}`, { waitUntil: 'networkidle' });
    check((await p.title()).startsWith(title), `${lang.toUpperCase()} title: ${await p.title()}`);
    await texts(p, `${lang.toUpperCase()} empty page`);
    await p.setInputFiles('#file', CUBE);
    await preview(p, lang);
    await p.click('.tsx-pat[data-pattern="wood"]');
    await p.selectOption('#detail', 'fast');
    await p.waitForTimeout(600);
    await preview(p, `${lang} wood`);
    await texts(p, `${lang.toUpperCase()} with a model`);
    await shot(p, `${lang}-cube-wood`);
    const dl = await save(p, lang);
    const rr = readStl(dl.f);
    check(rr.bad === 0 && Math.abs(rr.bed - 1600) < 0.5, `${lang.toUpperCase()} download ${dl.name}: closed, bed face flat (${rr.tris} triangles)`);
    await texts(p, `${lang.toUpperCase()} after the download`);
    await p.screenshot({ path: `${out}/${lang}-done.png`, fullPage: true });
    await p.close();
  }
  const phone = await newPage('fr-FR', { width: 390, height: 844 });
  await phone.goto(`${base}/tools/stl-surface-texture.html`, { waitUntil: 'networkidle' });
  await phone.setInputFiles('#file', CUBE);
  await preview(phone, 'phone');
  await phone.screenshot({ path: `${out}/phone-fr.png`, fullPage: true });
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 0, `phone: no horizontal scroll (${overflow} px)`);
  await phone.close();
} catch (e) {
  check(false, `exception: ${e?.stack || e}`);
} finally {
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.slice(0, 4).join(' / ')}` : ''}`);
  check(foreign.size === 0, `no request to another host${foreign.size ? `: ${[...foreign].join(', ')}` : ''}`);
  await browser.close();
}
console.log(failed ? 'e2e-texture: FAILED' : 'e2e-texture: all checks passed');
process.exit(failed ? 1 : 0);
