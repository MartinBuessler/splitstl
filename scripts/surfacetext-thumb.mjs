// Tool picture of "text on a model" (public/thumbs/surfacetext.webp, 800 × 600): the tool's own output, an amphora with
// its name raised and wrapped around the belly, in two colours, on the museum stage colour. The amphora is the lathe
// profile of scripts/make-colorsplit-sample.mjs (made by this repo, CC0), revolved here in millimetres.
// Local static build only, never production:
//   npx vite build && node <static server of dist/ on 127.0.0.1:8806>
//   node scripts/surfacetext-thumb.mjs [http://127.0.0.1:8806]
import { chromium } from 'playwright';
import Module from 'manifold-3d';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const base = process.argv[2] || process.env.THUMB_BASE || 'http://127.0.0.1:8806';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base)) throw new Error('local test server only');
const STAGE_BG = '#f4f3ef';

// ---- The amphora (radius, height in mm; 1 = hard edge), smoothed like make-colorsplit-sample.mjs, as a binary STL.
const KEYS = [
  [0, 0, 1], [27, 0, 1], [27, 6, 1], [21, 10, 1], [22, 13, 0], [33, 24, 0], [45, 44, 0], [47, 60, 0], [44, 78, 0], [36, 94, 0],
  [24, 106, 0], [17, 116, 0], [16, 128, 0], [19, 137, 1], [25, 141, 1], [25, 147, 1], [0, 147, 1],
];
function profile() {
  const pts = [];
  for (let i = 0; i < KEYS.length - 1; i++) {
    const [r0, y0, hard0] = KEYS[i], [r1, y1] = KEYS[i + 1];
    const p = KEYS[Math.max(0, i - 1)], n = KEYS[Math.min(KEYS.length - 1, i + 2)];
    const steps = Math.max(1, Math.round(Math.hypot(r1 - r0, y1 - y0) / 1.5));
    const smooth = !hard0 || !KEYS[i + 1][2];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      if (!smooth || i === 0 || i === KEYS.length - 2) pts.push([r0 + (r1 - r0) * t, y0 + (y1 - y0) * t]);
      else {
        const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
        pts.push([Math.max(0, cr(p[0], r0, r1, n[0])), cr(p[1], y0, y1, n[1])]);
      }
    }
  }
  pts.push([KEYS[KEYS.length - 1][0], KEYS[KEYS.length - 1][1]]);
  return pts;
}
const wasm = await Module();
wasm.setup();
const amphora = new wasm.CrossSection([profile()], 'NonZero').revolve(192);
const mesh = amphora.getMesh();
const tv = mesh.triVerts, vp = mesh.vertProperties, np = mesh.numProp, nt = tv.length / 3;
const stl = Buffer.alloc(84 + nt * 50);
stl.writeUInt32LE(nt, 80);
for (let t = 0; t < nt; t++)
  for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) stl.writeFloatLE(vp[tv[t * 3 + k] * np + a], 84 + t * 50 + 12 + k * 12 + a * 4);
mkdirSync('dist-server/surfacetext-thumb', { recursive: true });
const STL = 'dist-server/surfacetext-thumb/amphora.stl';
writeFileSync(STL, stl);

async function launch() {
  const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  const executablePath = process.env.PW_CHROMIUM || undefined;
  try {
    return await chromium.launch({ args, executablePath });
  } catch (e) {
    const root = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
    if (!/Executable doesn't exist/.test(String(e)) || !existsSync(root)) throw e;
    for (const d of readdirSync(root).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse()) {
      const exe = join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
      if (existsSync(exe)) return chromium.launch({ args, executablePath: exe });
    }
    throw e;
  }
}
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2, locale: 'en-GB' });
await ctx.route((u) => u.pathname === '/config.json', (r) => r.fulfill({ contentType: 'application/json', body: '{"apiBase":""}' }));
await ctx.route(/trycloudflare\.com|splitstl\.com|splitstl-app|googleapis|gstatic|firebase/, (r) => r.abort());
await ctx.route('**/api/**', (r) => r.fulfill({ status: 204, body: '' }));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
const state = (v) => page.waitForFunction((s) => document.documentElement.dataset.surfaceText === s, v, { timeout: 180000 });
const set = async (sel, v, ev = 'change') => {
  await page.fill(sel, String(v));
  await page.dispatchEvent(sel, ev);
};

await page.goto(`${base}/en/tools/add-text-to-stl.html`, { waitUntil: 'networkidle' });
await page.setInputFiles('#file', STL);
await state('ready');
await page.fill('#text', process.env.TEXT ?? 'AMPHORA');
await page.dispatchEvent('#text', 'input');
await page.selectOption('#font', 'BebasNeue-Regular.ttf');
await page.dispatchEvent('#font', 'change');
await set('#size', Number(process.env.SIZE ?? 18));
await set('#depth', 1.6);

// Look at the belly from the side, slightly from above (a drag turns the view).
const b = await page.locator('#stage canvas').boundingBox();
const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
await page.mouse.move(cx, cy);
await page.mouse.down();
for (let i = 1; i <= 20; i++) await page.mouse.move(cx + (Number(process.env.DX ?? 0) * i) / 20, cy + (Number(process.env.DY ?? -60) * i) / 20);
await page.mouse.up();
await page.waitForTimeout(1500);

// Aim at the widest part of the belly (z ≈ 60 mm), up the middle of the view.
const pickAt = async (fx, fy) => {
  await page.evaluate(() => delete document.documentElement.dataset.surfacePick);
  await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
  const p = (await page.evaluate(() => document.documentElement.dataset.surfacePick || '')).split(',').map(Number);
  return p.length === 6 ? p : null;
};
let best = null;
for (let fy = 0.3; fy < 0.8; fy += 0.01) {
  const p = await pickAt(0.5, fy);
  if (p && (!best || Math.abs(p[2] - 60) < Math.abs(best.p[2] - 60))) best = { fy, p };
}
if (!best) throw new Error('belly not found');
await pickAt(0.5, best.fy);
console.log('label at', best.p.slice(0, 3).map((v) => v.toFixed(1)).join(', '));
await page.waitForTimeout(1500);
await page.click('#apply');
await state('applied');
// Then turn a little, so the letters are seen curving around the belly.
await page.mouse.move(cx, cy);
await page.mouse.down();
for (let i = 1; i <= 20; i++) await page.mouse.move(cx + (Number(process.env.TURN ?? -32) * i) / 20, cy);
await page.mouse.up();
await page.waitForTimeout(1500);
await page.addStyleTag({ content: `#stage,#stage canvas{background:${STAGE_BG}!important;background-image:none!important}.stage-badge,.empty,.se-stage-hint{visibility:hidden!important}` });
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(2500);
const shot = await page.locator('#stage canvas').screenshot();
await browser.close();

// Crop to the amphora with a margin, at 4:3, the stage colour filling the sides (like make-thumbs.py framed()).
const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const bg = [0xf4, 0xf3, 0xef], edge = 12;
let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0;
for (let y = edge; y < info.height - edge; y++)
  for (let x = edge; x < info.width - edge; x++) {
    const o = (y * info.width + x) * 3;
    if (Math.max(Math.abs(data[o] - bg[0]), Math.abs(data[o + 1] - bg[1]), Math.abs(data[o + 2] - bg[2])) > 14) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
if (x1 <= x0) throw new Error('model not visible');
const pad = Math.round(0.07 * Math.max(x1 - x0, y1 - y0));
const sw = x1 - x0 + 2 * pad, sh = y1 - y0 + 2 * pad;
const H = Math.max(sh, Math.ceil((sw * 3) / 4)), W = Math.max(sw, Math.ceil((H * 4) / 3));
const subject = await sharp(shot).extract({ left: Math.max(0, x0 - pad), top: Math.max(0, y0 - pad), width: Math.min(info.width, x1 + pad) - Math.max(0, x0 - pad), height: Math.min(info.height, y1 + pad) - Math.max(0, y0 - pad) }).png().toBuffer();
const meta = await sharp(subject).metadata();
// sharp resizes before it composites: compose first, then resize.
const card = await sharp({ create: { width: W, height: H, channels: 3, background: STAGE_BG } })
  .composite([{ input: subject, left: Math.round((W - meta.width) / 2), top: Math.round((H - meta.height) / 2) }])
  .png()
  .toBuffer();
await sharp(card).resize(800, 600).webp({ quality: 86 }).toFile('public/thumbs/surfacetext.webp');
console.log(`public/thumbs/surfacetext.webp (subject ${meta.width}×${meta.height} in ${W}×${H})`);
