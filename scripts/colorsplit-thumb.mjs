// Tool picture of the colour split (public/thumbs/colorsplit.webp, 800 × 600): the tool's own output on its sample
// amphora (painted with 4 filaments in the page's viewer) beside the palette it found, on the museum stage colour.
// Local static build only, never production:
//   npx vite build && npx vite preview --port 8795 --strictPort
//   node scripts/colorsplit-thumb.mjs [http://localhost:8795]
import { chromium } from 'playwright';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const base = process.argv[2] || process.env.THUMB_BASE || 'http://localhost:8795';
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(base)) throw new Error('local test server only');
const STAGE_BG = '#f4f3ef';

async function launch() {
  const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  try {
    return await chromium.launch({ args });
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
await page.goto(`${base}/en/tools/split-stl-by-color.html`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
await page.click('#sample');
await page.waitForFunction(() => document.querySelectorAll('#palette .cs-row').length === 4, null, { timeout: 180000 });
await page.addStyleTag({ content: `#stage,#stage canvas{background:${STAGE_BG}!important;background-image:none!important}.stage-badge,.empty{visibility:hidden!important}` });
await page.waitForTimeout(2500);
const palette = await page.$$eval('#palette .cs-row code', (els) => els.map((e) => e.textContent));
const shot = await page.locator('#stage canvas').screenshot();
// Crop to the model: pixels clearly off the stage colour, away from the stage's edge.
const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const bg = [0xf4, 0xf3, 0xef], edge = 12;
let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0;
for (let y = edge; y < info.height - edge; y++)
  for (let x = edge; x < info.width - edge; x++) {
    const o = (y * info.width + x) * 3;
    if (Math.max(Math.abs(data[o] - bg[0]), Math.abs(data[o + 1] - bg[1]), Math.abs(data[o + 2] - bg[2])) > 30) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
const pad = 6;
const subject = await sharp(shot).extract({ left: Math.max(0, x0 - pad), top: Math.max(0, y0 - pad), width: Math.min(info.width, x1 + pad) - Math.max(0, x0 - pad), height: Math.min(info.height, y1 + pad) - Math.max(0, y0 - pad) }).png().toBuffer();

// Compose: the painted amphora, and the four filaments it was reduced to.
const swatches = palette
  .map((h, i) => `<li><i style="background:${h}"></i><b>${i + 1}</b><span>${h}</span></li>`)
  .join('');
await page.setViewportSize({ width: 800, height: 600 });
await page.setContent(
  `<!doctype html><html><head><style>
  *{margin:0;box-sizing:border-box}
  body{width:800px;height:600px;background:${STAGE_BG};display:flex;align-items:center;justify-content:center;gap:56px;font-family:'IBM Plex Mono',Consolas,monospace}
  img{height:540px;width:auto}
  ul{list-style:none;display:grid;gap:18px;padding:0}
  li{display:flex;align-items:center;gap:14px;font-size:19px;color:#50555d}
  li i{width:52px;height:52px;border-radius:8px;border:1px solid rgba(0,0,0,.18);box-shadow:0 1px 2px rgba(0,0,0,.08)}
  li b{font-weight:600;color:#1d3f72;width:14px}
  </style></head><body><img src="data:image/png;base64,${subject.toString('base64')}"><ul>${swatches}</ul></body></html>`,
  { waitUntil: 'load' },
);
const card = await page.screenshot({ type: 'png' });
await browser.close();
await sharp(card).resize(800, 600).webp({ quality: 86 }).toFile('public/thumbs/colorsplit.webp');
console.log(`public/thumbs/colorsplit.webp (palette ${palette.join(' ')})`);
