// Renders the "image -> 3D reconstruction" animation frame by frame (three.js in headless Chromium, SwiftShader).
// usage: node scripts/museum/recon-render.mjs ASSET_DIR FRAME_DIR [--fps 15] [--only t1,t2,…] [--dpr 2] [--port 8823]
// ASSET_DIR holds photo.jpg, scan.stl, recon.stl, wire.stl, points.bin (float32 xyz) and config.json (see recon-page.html).
// Writes FRAME_DIR/text/f0000.png… and FRAME_DIR/notext/f0000.png… (same frame, captions hidden).
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [assets, frames] = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const fps = Number(opt('fps', 15));
const dpr = Number(opt('dpr', 2));
const port = Number(opt('port', 8823));
const only = opt('only', '');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.stl': 'application/octet-stream', '.bin': 'application/octet-stream' };

const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file;
  if (url === '/' || url === '/index.html') file = join(here, 'recon-page.html');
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
const page = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: dpr });
page.on('pageerror', (e) => console.log('pageerror', String(e)));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
await page.goto(`http://127.0.0.1:${port}/?dpr=${dpr}`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 180000 });
const stage = page.locator('#stage');
await mkdir(join(frames, 'text'), { recursive: true });
await mkdir(join(frames, 'notext'), { recursive: true });
const n = Math.round(cfg.duration * fps);
const list = only ? only.split(',').map(Number).map((t) => Math.round(t * fps)) : [...Array(n).keys()];
const t0 = Date.now();
for (const i of list) {
  const t = i / fps;
  const name = `f${String(i).padStart(4, '0')}.png`;
  await page.evaluate((t) => window.frame(t, false), t);
  await stage.screenshot({ path: join(frames, 'text', name) });
  await page.evaluate(() => document.body.classList.add('notext'));
  await stage.screenshot({ path: join(frames, 'notext', name) });
  if (i % 15 === 0) console.log(`frame ${i}/${n} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
server.close();
