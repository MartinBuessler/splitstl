// Photo relief, end to end in a real browser:
// 1. privacy: the depth model and the ONNX runtime come from our own origin (network log: no huggingface.co, no CDN);
// 2. the browser options are free (no Pro gate on high definition or the two-colour 3MF);
// 3. the 16-bit depth map download (PNG structure, size = the mesh grid, values);
// 4. with an API (free-mode test server): the HD depth on the GPU queue, with scripts/depth3-stub.py instead of the GPU,
//    the relief rebuilt from the returned 16-bit PNG, the uploaded photo deleted on the server.
// Also tries WebGPU (--enable-unsafe-webgpu) and reports which backend ran.
//
// Site only (step 4 skipped):  npx vite preview --port 8794   then   node scripts/e2e-relief.mjs http://localhost:8794
// With the HD step:            PORT=8894 DATA_DIR=data-test-relief AUTH_ENABLED=false PAYMENT_MODE=free VRAM_GUARD=false \
//                                RELIEF_HD_SCRIPT=scripts/depth3-stub.py RELIEF_HD_PYTHON=<abs path to gpu python> \
//                                ALLOWED_ORIGINS=http://localhost:8894 node dist-server/server/index.mjs
//                              node scripts/e2e-relief.mjs http://localhost:8894 data-test-relief
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://localhost:8794';
const dataDir = process.argv[3] || '';
const origin = new URL(base).host;
const out = 'dist-server/e2e-relief';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const info = (msg) => console.log(`INFO ${msg}`);
const PHOTO = 'public/showcase/david.webp';

/** Width, height, bit depth, colour type and samples of a greyscale PNG (Node's zlib, any row filter). */
function readPng(file) {
  const b = readFileSync(file);
  let p = 8, w = 0, h = 0, depth = 0, type = -1;
  const idat = [];
  while (p < b.length) {
    const len = b.readUInt32BE(p), kind = b.toString('ascii', p + 4, p + 8);
    if (kind === 'IHDR') [w, h, depth, type] = [b.readUInt32BE(p + 8), b.readUInt32BE(p + 12), b[p + 16], b[p + 17]];
    if (kind === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + len));
    p += 12 + len;
  }
  const z = inflateSync(Buffer.concat(idat)), bpp = depth / 8, stride = w * bpp, rows = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < stride; x++) {
      const f = z[y * (stride + 1)], v = z[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? rows[y * stride + x - bpp] : 0, up = y ? rows[(y - 1) * stride + x] : 0, c = x >= bpp && y ? rows[(y - 1) * stride + x - bpp] : 0;
      const pa = Math.abs(up - c), pb = Math.abs(a - c), pc = Math.abs(a + up - 2 * c);
      rows[y * stride + x] = (v + [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f]) & 0xff;
    }
  const samples = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) samples[i] = depth === 16 ? rows.readUInt16BE(i * 2) : rows[i] * 257;
  return { w, h, depth, type, samples };
}

async function run(label, launchArgs) {
  // PW_CHROMIUM / PW_CHROMIUM_FULL: a Chromium already on disk when the one matching this Playwright version is missing.
  const executablePath = (label === 'webgpu' && process.env.PW_CHROMIUM_FULL) || process.env.PW_CHROMIUM || undefined;
  const browser = await chromium.launch({ args: launchArgs, executablePath });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
  const page = await ctx.newPage();
  const requests = [];
  const errors = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method() }));
  page.on('pageerror', (e) => errors.push(String(e)));
  const save = async (click, name, min = 500) => {
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), click()]);
    const f = `${out}/${label}-${d.suggestedFilename()}`;
    await d.saveAs(f);
    check(statSync(f).size > min, `[${label}] ${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
    return { f, name: d.suggestedFilename() };
  };
  try {
    await page.goto(`${base}/tools/photo-relief.html`, { waitUntil: 'networkidle' });
    const gpuApi = await page.evaluate(async () => {
      const a = await navigator.gpu?.requestAdapter();
      return a ? `adapter ${a.info?.vendor ?? ''} ${a.info?.architecture ?? ''}, shader-f16: ${a.features.has('shader-f16')}` : 'gpu' in navigator ? 'no adapter' : 'no WebGPU';
    });
    const optionTexts = await page.$$eval('#format option, #detail option', (o) => o.map((x) => x.textContent).join(' | '));
    check(!/Pro/.test(optionTexts), `[${label}] no "Pro" on the relief options (${optionTexts})`);
    const before = requests.length;
    await page.setInputFiles('#file', PHOTO);
    await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 240000 });
    const device = await page.evaluate(() => document.documentElement.dataset.depthDevice);
    check(device === 'wasm' || device === 'webgpu', `[${label}] relief computed in the browser with ${device} (navigator.gpu: ${gpuApi}): ${await page.textContent('#out-size')}`);

    // Privacy: what the relief itself fetched after the photo was dropped.
    const relief = requests.slice(before);
    const foreign = relief.filter((r) => !r.url.startsWith('blob:') && !r.url.startsWith('data:') && new URL(r.url).host !== origin);
    check(foreign.length === 0, `[${label}] the relief contacted no other host (${relief.length} requests${foreign.length ? ': ' + foreign.map((r) => r.url).join(', ') : ''})`);
    const modelFiles = relief.filter((r) => /\/models\/depth-anything-v2-small-[0-9a-f]+\//.test(r.url)).map((r) => r.url.replace(/^.*\/models\//, ''));
    check(modelFiles.some((u) => /model_(quantized|fp16)\.onnx$/.test(u)), `[${label}] model served from /models/: ${modelFiles.join(', ')}`);
    const ort = relief.filter((r) => /ort-wasm/.test(r.url)).map((r) => new URL(r.url).pathname);
    check(ort.length > 0 && ort.every((u) => u.startsWith('/assets/')), `[${label}] ONNX runtime served from our /assets/: ${ort.join(', ')}`);
    const everyHost = [...new Set(requests.filter((r) => /^https?:/.test(r.url)).map((r) => new URL(r.url).host))];
    const pageWide = everyHost.filter((h) => h !== origin);
    check(!pageWide.some((h) => /huggingface|jsdelivr|unpkg|cdn/i.test(h)), `[${label}] no Hugging Face or CDN host anywhere on the page`);
    if (pageWide.length) info(`[${label}] other hosts contacted by the page itself (not the relief): ${pageWide.join(', ')}`);

    // Free browser options: high definition and two-colour 3MF, no Pro dialog.
    await page.selectOption('#detail', '0.2');
    await page.selectOption('#format', '3mf');
    await page.waitForTimeout(2500);
    await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
    const proOpen = await page.evaluate(() => !!document.querySelector('dialog[open]'));
    check(!proOpen, `[${label}] high definition + 3MF selected without a Pro dialog`);
    const m = await save(() => page.click('#download'), 'two-colour 3MF in high definition', 50_000);
    const model = strFromU8(unzipSync(new Uint8Array(readFileSync(m.f)))['3D/3dmodel.model']);
    check((model.match(/<object /g) || []).length === 2, `[${label}] 3MF has two bodies (base + relief)`);

    // 16-bit depth map at the mesh resolution (120 mm at 0.2 mm, square photo: 600 × 600).
    const d = await save(() => page.click('#dl-depth'), 'depth map PNG', 10_000);
    const png = readPng(d.f);
    check(png.depth === 16 && png.type === 0, `[${label}] depth PNG is 16-bit greyscale (bit depth ${png.depth}, colour type ${png.type})`);
    check(png.w === 600 && png.h === 600 && d.name.includes(`${png.w}x${png.h}`), `[${label}] depth PNG at the mesh grid: ${png.w} × ${png.h}`);
    let lo = 65535, hi = 0;
    const levels = new Set();
    for (const v of png.samples) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
      levels.add(v);
    }
    check(lo < 2000 && hi > 63000 && levels.size > 1024, `[${label}] depth values span ${lo}…${hi} with ${levels.size} levels (more than 8 bits)`);
    await page.screenshot({ path: `${out}/${label}-relief.png` });

    // HD depth through the API (only when the page found a server with the option).
    const hasHd = await page.evaluate(() => !document.querySelector('#hd-box')?.hidden);
    if (!hasHd) info(`[${label}] no API with HD depth at ${base}: HD step skipped`);
    else {
      const btn = await page.textContent('#hd-go');
      info(`[${label}] HD box: "${await page.textContent('#price-line')}", button "${btn}"`);
      await page.click('#hd-go');
      await page.waitForFunction(() => /HD/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 120000 });
      check(true, `[${label}] relief rebuilt from the HD depth: ${await page.textContent('#out-size')} · ${await page.textContent('#progress-text')}`);
      const post = requests.find((r) => r.method === 'POST' && /\/api\/tools\/depth\/jobs$/.test(r.url));
      const got = requests.find((r) => /\/api\/tools\/jobs\/[\w-]+\/files\/depth\.png$/.test(r.url));
      check(!!post && !!got, `[${label}] HD job created and depth.png downloaded`);
      check((await page.textContent('#hd-go')) !== btn && (await page.isDisabled('#hd-go')), `[${label}] HD button now says "${await page.textContent('#hd-go')}"`);
      const hd = await save(() => page.click('#dl-depth'), 'depth map PNG after HD', 10_000);
      check(readPng(hd.f).w === 600, `[${label}] depth map after HD keeps the mesh grid`);
      // Standard ↔ HD switch, to see what the GPU adds.
      check(await page.isVisible('#compare'), `[${label}] Standard / HD switch shown after the HD depth`);
      await page.click('#depth-src button[data-value="browser"]');
      await page.waitForFunction(() => !/HD/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
      await page.click('#depth-src button[data-value="hd"]');
      await page.waitForFunction(() => /HD/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
      check(true, `[${label}] relief switched to the standard depth and back to HD`);
      if (dataDir) {
        const id = /\/api\/tools\/jobs\/([\w-]+)\/files\//.exec(got.url)[1];
        const dir = join(dataDir, 'tools', id);
        const files = existsSync(dir) ? readdirSync(dir) : [];
        check(files.includes('depth.png') && !files.some((f) => f.startsWith('photo.')), `[${label}] server kept the depth, deleted the photo (${files.join(', ')})`);
        const job = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
        check(job.status === 'done' && job.tool === 'depth', `[${label}] job ${job.status}, ran ${job.result?.device}, ${job.result?.out_size?.join(' × ')}`);
      }
      await page.screenshot({ path: `${out}/${label}-relief-hd.png` });
    }
    // "Make a figurine from this photo": the figure page opens with the photo, carried in session storage, nothing uploaded.
    const hasFig = await page.evaluate(() => !document.querySelector('#fig-box')?.hidden);
    if (!hasFig) info(`[${label}] no image → 3D at ${base}: figurine step skipped`);
    else {
      await Promise.all([page.waitForURL(/\/tools\/image-to-3d\.html\?from=relief$/, { timeout: 30000 }), page.click('#to-figure')]);
      await page.waitForFunction(() => !document.querySelector('#thumb')?.hidden && /\.(jpg|png)$/.test(document.querySelector('#file-name')?.textContent || ''), null, { timeout: 30000 });
      const left = await page.evaluate(() => sessionStorage.getItem('splitstl.photo'));
      check(left === null, `[${label}] figure page opened with the photo (${await page.textContent('#file-name')}), handoff erased from session storage`);
      await page.waitForTimeout(1500); // prices from the server re-translate the page
      const cap = await page.textContent('.i3d-example figcaption');
      check(!/SMK/.test(cap || ''), `[${label}] corner caption names the visitor's image ("${cap}")`);
      const uploads = requests.filter((r) => r.method === 'POST' && /\/api\/image3d/.test(r.url));
      check(uploads.length === 0, `[${label}] nothing uploaded by the handoff`);
      await page.screenshot({ path: `${out}/${label}-figure-handoff.png` });
    }
    check(errors.length === 0, `[${label}] no page errors${errors.length ? ': ' + errors.join(' | ').slice(0, 300) : ''}`);
    return device;
  } finally {
    await browser.close();
  }
}

const wasmRun = await run('default', ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']);
// WebGPU on SwiftShader (CPU, never the real card): needs the full Chromium (PW_CHROMIUM_FULL), not the headless shell.
const gpuRun = await run('webgpu', ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader']).catch((e) => {
  info(`WebGPU run failed to start: ${e.message.slice(0, 200)}`);
  return null;
});
info(`backends used: default launch = ${wasmRun}, WebGPU flags = ${gpuRun}`);
console.log(failed ? '\nsome checks failed' : '\nall relief checks passed');
process.exit(failed ? 1 : 0);
