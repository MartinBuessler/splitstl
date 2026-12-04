// Renders the "Photo scan" figure (scan-page.html) in headless Chromium (three.js on SwiftShader, no GPU).
// usage: node scripts/museum/scan-render.mjs ASSET_DIR FRAME_DIR [--fps 15] [--dpr 2] [--only t1,t2,…] [--az deg]
//        [--stills-only] [--no-stills] [--port 8824]
// ASSET_DIR comes from scan-assets.mjs (see its header for the whole regeneration chain).
// Writes FRAME_DIR/text/f0000.png… and FRAME_DIR/notext/f0000.png… (same frame, captions hidden),
// FRAME_DIR/model.png (scan.stl, 3/4 view) and FRAME_DIR/print.png (on a 180 mm bed, dimensions).
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const argv = process.argv.slice(2);
const flags = new Set(['stills-only', 'no-stills']);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [assets, frames] = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !flags.has(argv[i - 1].slice(2))));
const fps = Number(opt('fps', 15));
const dpr = Number(opt('dpr', 2));
const port = Number(opt('port', 8824));
const only = opt('only', '');
const az = opt('az', '');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.stl': 'application/octet-stream' };

const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file;
  if (url === '/' || url === '/index.html') file = join(here, 'scan-page.html');
  else if (url.startsWith('/three/')) file = join(repo, 'node_modules', url.slice(1));
  else file = join(resolve(assets), url.slice(1));
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end();
  }
});
await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
const cfg = JSON.parse(await readFile(join(assets, 'config.json'), 'utf8'));
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const azq = az ? `&az=${az}` : '';

async function open(mode, w, h) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  page.on('pageerror', (e) => console.log('pageerror', String(e)));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
  await page.goto(`http://127.0.0.1:${port}/?mode=${mode}&dpr=${dpr}&w=${w}&h=${h}${azq}`);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 240000 });
  return page;
}

await mkdir(frames, { recursive: true });
if (!argv.includes('--no-stills')) {
  for (const [mode, w, h] of [['model', 600, 600], ['print', 800, 600]]) {
    const page = await open(mode, w, h);
    await page.evaluate(() => window.frame(0));
    await page.locator('#stage').screenshot({ path: join(frames, `${mode}.png`) });
    await page.close();
    console.log(`${mode}.png`);
  }
}
if (!argv.includes('--stills-only')) {
  const page = await open('anim', 800, 500);
  const stage = page.locator('#stage');
  await mkdir(join(frames, 'text'), { recursive: true });
  await mkdir(join(frames, 'notext'), { recursive: true });
  const n = Math.round(cfg.duration * fps);
  const list = only ? only.split(',').map(Number).map((t) => Math.round(t * fps)) : [...Array(n).keys()];
  const t0 = Date.now();
  for (const i of list) {
    const name = `f${String(i).padStart(4, '0')}.png`;
    await page.evaluate((t) => window.frame(t), i / fps);
    await stage.screenshot({ path: join(frames, 'text', name) });
    await page.evaluate(() => document.body.classList.add('notext'));
    await stage.screenshot({ path: join(frames, 'notext', name) });
    if (i % 15 === 0) console.log(`frame ${i}/${n} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
await browser.close();
server.close();
