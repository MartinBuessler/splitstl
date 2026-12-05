// Showcase of the text → 3D page: the AI drawing and the printable model of one real run, no GPU here.
//   1. The run (GPU, once, 5 Dec 2026): gpu/image3d.py --prompt-file (the sentence in tx.quote) --seed 7 --draw-only
//      drew the figure with Z-Image-Turbo; gpu/image3d.py on that drawing (--quality standard --size 120 --seed 42, the
//      same steps a text job runs after drawing) wrote preview.stl. The drawing was resized to
//      public/showcase/text-example.webp (440 px, WEBP q86).
//   2. This script: gzips preview.stl to public/showcase/text-example-preview.stl.gz (the page's viewer and free STL)
//      and renders the model in the STL viewer tool to public/showcase/text-example-3d.webp.
//   Serve the build first (never the production API): node scripts/static-serve.mjs dist 8795
//   node scripts/museum/text3d-showcase.mjs <run dir with preview.stl> [baseUrl]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const run = process.argv[2];
const base = process.argv[3] || 'http://127.0.0.1:8795';
if (!run) throw new Error('usage: text3d-showcase.mjs <run dir> [baseUrl]');
const stl = join(run, 'preview.stl');
const gz = gzipSync(readFileSync(stl), { level: 9 });
writeFileSync('public/showcase/text-example-preview.stl.gz', gz);
console.log('wrote public/showcase/text-example-preview.stl.gz', Math.round(gz.length / 1024), 'KB');

const args = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
// Playwright's own Chromium if it is installed, else the Edge of this PC (no download).
const browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: 'msedge' }));
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'fr-FR', deviceScaleFactor: 1 });
await page.goto(`${base}/tools/stl-viewer.html`, { waitUntil: 'networkidle' });
await page.setInputFiles('#file', stl);
await page.waitForFunction(() => document.querySelector('#results')?.textContent?.includes('mm'), null, { timeout: 60000 });
await page.evaluate(() => document.querySelector('#badge')?.setAttribute('hidden', ''));
await page.waitForTimeout(800);
const png = await (await page.$('#stage')).screenshot();
const data = await page.evaluate(
  async ({ b64, size }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const s = Math.min(img.width, img.height);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/webp', 0.86).split(',')[1];
  },
  { b64: png.toString('base64'), size: 440 },
);
writeFileSync('public/showcase/text-example-3d.webp', Buffer.from(data, 'base64'));
console.log('wrote public/showcase/text-example-3d.webp', Math.round(Buffer.from(data, 'base64').length / 1024), 'KB');
await browser.close();
