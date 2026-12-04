// Records the short looping clips shown on the home page (one per tool). CPU only (SwiftShader), no GPU.
//   1. local free-mode server serving dist/ with the image → 3D stub:
//      PORT=8791 DATA_DIR=data-demo AUTH_ENABLED=false PAYMENT_MODE=free ALLOWED_ORIGINS=http://localhost:8791 \
//      IMAGE3D_PYTHON=gpu/.venv/Scripts/python.exe IMAGE3D_SCRIPT=scripts/image3d-stub.py IMAGE3D_ENGINE_DIR=. \
//      COMFY_HEALTH_URL=https://splitstl.com/ node dist-server/server/index.mjs
//   2. node scripts/record-demos.mjs [only-this-clip]
// Output: public/demos/<name>.mp4 + <name>.webp (poster)
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const base = 'http://localhost:8791';
const only = process.argv[2];
const OUT = 'public/demos';
const TMP = 'dist-server/demo-raw';
mkdirSync(OUT, { recursive: true });
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const W = 1280, H = 800;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Scroll the tool area to the top of the window and return its box (the crop). */
async function focus(page, selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    // Leave room for the sticky header.
    const header = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 60;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - header - 12);
  }, selector);
  await wait(300);
  return page.evaluate((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    const top = Math.max(r.top, (document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0) + 4);
    return { x: Math.max(0, r.left), y: top, w: Math.min(innerWidth, r.right) - Math.max(0, r.left), h: Math.min(innerHeight, r.bottom) - top };
  }, selector);
}

/** Taller windows for tools whose panel grows during the demo. */
const VIEWPORT = { image3d: 1120 };

const SCENES = {
  async image3d(page, mark) {
    await page.goto(`${base}/tools/image-to-3d.html?demo=1`, { waitUntil: 'networkidle' });
    // The local demo server is in beta mode: hide its 'free' price line.
    await page.addStyleTag({ content: '#price-line, .hint[data-i18n="ti.tips"] { display: none !important; }' });
    await page.waitForFunction(() => !document.querySelector('#badge')?.hidden, null, { timeout: 60000 });
    const box = await focus(page, '.tool-layout');
    await wait(500);
    mark('start');
    await wait(1500);
    await page.setInputFiles('#file', 'examples-src/image3d/typical_creature_dragon.png');
    await wait(1200);
    await page.fill('#size', '150');
    await page.click('#generate');
    await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
    await wait(5000);
    mark('end');
    return box;
  },
  async splitter(page, mark) {
    await page.goto(`${base}/app.html?demo=1`, { waitUntil: 'networkidle' });
    await page.selectOption('#printer', 'bambu-a1mini');
    // Only the 3D view (the local demo server shows its beta 'free export' button in the panel).
    const box = await page.evaluate(() => {
      const r = document.querySelector('#stage').getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    });
    mark('start');
    await page.setInputFiles('#file-input', 'examples-src/image3d/dragon_figure_150mm.stl');
    await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
    await wait(800);
    await page.fill('#scale-pct', '300');
    await page.dispatchEvent('#scale-pct', 'change');
    await wait(4500);
    for (let i = 0; i <= 20; i++) {
      await page.evaluate((v) => {
        const el = document.querySelector('#explode');
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }, (i / 20) * 0.9);
      await wait(90);
    }
    await page.click('#recenter');
    await wait(3500);
    mark('end');
    return box;
  },
  async lithophane(page, mark) {
    await page.goto(`${base}/tools/lithophane-maker.html?demo=1`, { waitUntil: 'networkidle' });
    await page.selectOption('#detail', '0.4');
    const box = await focus(page, '#stage');
    mark('start');
    await wait(800);
    await page.setInputFiles('#file', 'examples-src/image3d/typical_building_castle.png');
    await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
    await wait(2500);
    await page.click('#shape button[data-value="cylinder"]');
    await page.waitForFunction(() => /Ø/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
    await wait(4000);
    mark('end');
    return box;
  },
  async text(page, mark) {
    await page.goto(`${base}/tools/3d-text-generator.html?demo=1`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => /mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 30000 });
    const box = await focus(page, '#stage');
    await page.fill('#text', '');
    await wait(400);
    mark('start');
    await page.type('#text', 'Martin', { delay: 220 });
    await wait(900);
    await page.click('#style button[data-value="keychain"]');
    await wait(1500);
    await page.selectOption('#font', 'Pacifico-Regular.ttf');
    await page.dispatchEvent('#font', 'change');
    await wait(2500);
    mark('end');
    return box;
  },
  async tolerance(page, mark) {
    await page.goto(`${base}/tools/tolerance-test.html?demo=1`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelectorAll('#results dt').length > 3, null, { timeout: 30000 });
    const box = await focus(page, '#stage');
    mark('start');
    await wait(1800);
    await page.click('#shape button[data-value="square"]');
    await wait(1800);
    await page.click('#shape button[data-value="hex"]');
    await wait(2200);
    mark('end');
    return box;
  },
  async viewer(page, mark) {
    await page.goto(`${base}/tools/stl-viewer.html?demo=1`, { waitUntil: 'networkidle' });
    const box = await focus(page, '#stage');
    mark('start');
    await wait(600);
    await page.setInputFiles('#file', 'examples-src/image3d/dragon_figure_150mm.stl');
    await page.waitForFunction(() => document.querySelector('#results')?.textContent?.includes('mm'), null, { timeout: 60000 });
    await wait(2500);
    await page.selectOption('#units', '10');
    await page.dispatchEvent('#units', 'change');
    await wait(3000);
    mark('end');
    return box;
  },
  async converter(page, mark) {
    await page.goto(`${base}/tools/stl-converter.html?demo=1`, { waitUntil: 'networkidle' });
    const box = await focus(page, '#stage');
    mark('start');
    await wait(600);
    await page.setInputFiles('#file', 'examples-src/image3d/dragon_figure_150mm.stl');
    await page.waitForFunction(() => /mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
    await wait(1200);
    await page.click('[data-rot="0"]');
    await wait(1000);
    await page.click('[data-rot="2"]');
    await wait(1000);
    await page.click('#size-mode button[data-value="target"]');
    await page.fill('#target', '300');
    await page.dispatchEvent('#target', 'change');
    await wait(2200);
    mark('end');
    return box;
  },
  async calculators(page, mark) {
    await page.goto(`${base}/tools/3d-print-calculators.html?demo=1`, { waitUntil: 'networkidle' });
    const box = await focus(page, '.calc-grid');
    mark('start');
    await wait(600);
    for (const [id, v] of [['c-grams', '480'], ['c-hours', '14'], ['c-margin', '80'], ['f-len', '250'], ['e-meas', '94.5']]) {
      await page.fill(`#${id}`, '');
      await page.type(`#${id}`, v, { delay: 160 });
      await page.dispatchEvent(`#${id}`, 'input');
      await wait(500);
    }
    await wait(1500);
    mark('end');
    return box;
  },
};

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, scene] of Object.entries(SCENES)) {
  if (only && only !== name) continue;
  const dir = join(TMP, name);
  mkdirSync(dir, { recursive: true });
  const vh = VIEWPORT[name] ?? H;
  const ctx = await browser.newContext({ viewport: { width: W, height: vh }, locale: 'fr-FR', recordVideo: { dir, size: { width: W, height: vh } } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  const marks = {};
  const box = await scene(page, (k) => (marks[k] = (Date.now() - t0) / 1000));
  await ctx.close();
  const raw = join(dir, readdirSync(dir).find((f) => f.endsWith('.webm')));
  // Crop to the tool, 16:10-ish, scaled to 720 px wide, H.264 for every browser.
  const even = (v) => Math.max(2, Math.floor(v / 2) * 2);
  const crop = `crop=${even(box.w)}:${even(box.h)}:${even(box.x)}:${even(box.y)}`;
  const start = Math.max(0, marks.start - 0.1), dur = marks.end - marks.start;
  const mp4 = join(OUT, `${name}.mp4`), poster = join(OUT, `${name}.webp`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(start), '-i', raw, '-t', String(dur), '-vf', `${crop},scale=720:-2:flags=lanczos,fps=25`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-sseof', '-0.6', '-i', mp4, '-frames:v', '1', '-vf', 'scale=720:-2', '-quality', '82', poster]);
  console.log(`${name}: ${dur.toFixed(1)} s, ${Math.round(statSync(mp4).size / 1024)} KB mp4, crop ${crop}`);
}
await browser.close();
