// Renders the image → 3D showcase pictures (no GPU: headless Chromium with SwiftShader).
//   needs a local server serving dist/ (e.g. the free-mode test server on :8791)
//   node scripts/showcase-images.mjs [baseUrl]
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8791';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'fr-FR', deviceScaleFactor: 1 });

/** Crops a page region to a square WEBP via a canvas in the page. */
async function webp(png, out, size = 440) {
  const data = await page.evaluate(
    async ({ b64, size }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      const g = c.getContext('2d');
      g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      return c.toDataURL('image/webp', 0.86).split(',')[1];
    },
    { b64: png.toString('base64'), size },
  );
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log('wrote', out, Math.round(Buffer.from(data, 'base64').length / 1024), 'KB');
}

// 1. The source image.
await page.goto(`${base}/tools/`, { waitUntil: 'networkidle' });
const { readFileSync } = await import('node:fs');
await webp(readFileSync('examples-src/image3d/typical_creature_dragon.png'), 'public/showcase/dragon.webp', 440);

// 2. The generated 3D model, shown in the STL viewer tool.
await page.goto(`${base}/tools/stl-viewer.html`, { waitUntil: 'networkidle' });
await page.setInputFiles('#file', 'data/image3d-test/dragon/preview.stl');
await page.waitForFunction(() => document.querySelector('#results')?.textContent?.includes('mm'), null, { timeout: 60000 });
await page.evaluate(() => {
  for (const sel of ['#badge']) document.querySelector(sel)?.setAttribute('hidden', '');
});
await page.waitForTimeout(800);
const stage = await page.$('#stage');
await webp(await stage.screenshot(), 'public/showcase/dragon-3d.webp', 440);

// 3. The same dragon scaled to 400 mm and split for a Bambu P1S in the editor.
await page.goto(`${base}/app.html`, { waitUntil: 'networkidle' });
await page.selectOption('#printer', 'bambu-p1s');
await page.setInputFiles('#file-input', 'examples-src/image3d/dragon_figure_150mm.stl');
await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
const sizeInput = await page.$('#scale-pct'); // 150 mm -> 400 mm
if (sizeInput) {
  await sizeInput.fill('267');
  await sizeInput.dispatchEvent('change');
  await page.waitForTimeout(400);
  await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
}
await page.waitForTimeout(3000);
await page.evaluate(() => document.querySelectorAll('.stage > :not(#viewer)').forEach((e) => ((e).style.visibility = 'hidden')));
console.log('split:', await page.textContent('#sum-parts'), 'parts');
const viewer = await page.$('#viewer');
await webp(await viewer.screenshot(), 'public/showcase/dragon-split.webp', 440);
await browser.close();
