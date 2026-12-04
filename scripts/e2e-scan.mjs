// Photo scan (tools/photo-scan.html + POST /api/tools/scan/jobs) on a local free-mode server with the no-GPU stub:
//   PORT=8792 DATA_DIR=data-test-scan AUTH_ENABLED=false PAYMENT_MODE=free VRAM_GUARD=false \
//   SCAN_SCRIPT=scripts/scan-stub.py SCAN_PYTHON=gpu/.venv/Scripts/python.exe ALLOWED_ORIGINS=http://localhost:8792 \
//   node dist-server/server/index.mjs
//   node scripts/e2e-scan.mjs [http://localhost:8792]
// Never point it at splitstl.com (visits and tool uses would reach the owner's stats) and never at a server running the
// real gpu/scan.py (GPU courtesy rule).
import { chromium } from 'playwright';
import { zipSync } from 'fflate';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] || 'http://localhost:8792';
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base)) throw new Error('local test server only');
const dataDir = process.env.DATA_DIR || 'data-test-scan';
const out = 'dist-server/e2e-scan';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const post = (body, params = {}) =>
  fetch(`${base}/api/tools/scan/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Params': b64(params) }, body });

/** APP1 EXIF (little-endian TIFF: Make "Apple", Model "iPhone 7", FocalLength 3.99, FocalLengthIn35mmFilm 28) after SOI. */
function withExif(jpeg) {
  const t = Buffer.alloc(140);
  t.write('II', 0, 'latin1');
  t.writeUInt16LE(42, 2);
  t.writeUInt32LE(8, 4);
  const entry = (at, tag, type, count, value) => {
    t.writeUInt16LE(tag, at);
    t.writeUInt16LE(type, at + 2);
    t.writeUInt32LE(count, at + 4);
    t.writeUInt32LE(value, at + 8);
  };
  t.writeUInt16LE(3, 8);
  entry(10, 0x010f, 2, 6, 100);
  entry(22, 0x0110, 2, 9, 110);
  entry(34, 0x8769, 4, 1, 50);
  t.writeUInt16LE(2, 50);
  entry(52, 0x920a, 5, 1, 130);
  entry(64, 0xa405, 3, 1, 28);
  t.write('Apple\0', 100, 'latin1');
  t.write('iPhone 7\0', 110, 'latin1');
  t.writeUInt32LE(399, 130);
  t.writeUInt32LE(100, 134);
  const len = 2 + 6 + t.length;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, len >> 8, len & 255]), Buffer.from('Exif\0\0', 'latin1'), t]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'en-GB', acceptDownloads: true });
// Keep every call on the local server (dist/config.json may hold the live tunnel after a deploy build).
await ctx.route((u) => u.origin === new URL(base).origin && u.pathname === '/config.json', (r) => r.fulfill({ contentType: 'application/json', body: '{"apiBase":""}' }));
await ctx.route(/trycloudflare\.com|splitstl\.com|splitstl-app/, (r) => r.abort());
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
try {
  // ---------------------------------------------------------------- API checks (no browser)
  const webp = readFileSync('public/showcase/scan-buddha.webp');
  const photos = (n, ext = 'webp') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${String(i).padStart(3, '0')}.${ext}`, [webp, { level: 0 }]]));
  let r = await post(Buffer.from('this is not a zip archive at all, sorry. '.repeat(8)));
  check(r.status === 400 && (await r.json()).error === 'bad_upload', `not a zip → 400 bad_upload (${r.status})`);
  r = await post(zipSync({ ...photos(24), 'notes.txt': [Buffer.from('hello'), { level: 0 }] }));
  check(r.status === 400 && (await r.json()).error === 'bad_image', `zip with a text file → 400 bad_image (${r.status})`);
  r = await post(zipSync({ ...photos(23), 'fake.jpg': [Buffer.from('not really a jpeg, only its name says so'), { level: 0 }] }));
  check(r.status === 400 && (await r.json()).error === 'bad_image', `non-image named .jpg → 400 bad_image (${r.status})`);
  r = await post(zipSync({ ...photos(24), '../evil.jpg': [webp, { level: 0 }] }));
  check(r.status === 400 && (await r.json()).error === 'bad_image', `path in a file name → 400 bad_image (${r.status})`);
  r = await post(zipSync(photos(10)));
  check(r.status === 400 && (await r.json()).error === 'too_few_images', `10 photos → 400 too_few_images (${r.status})`);
  r = await post(zipSync(photos(101)));
  check(r.status === 400 && (await r.json()).error === 'too_many_images', `101 photos → 400 too_many_images (${r.status})`);
  r = await post(zipSync(photos(24)), { sizeMm: 5 });
  check(r.status === 400 && (await r.json()).error === 'bad_params', `size 5 mm → 400 bad_params (${r.status})`);
  const health = await (await fetch(`${base}/api/health`)).json();
  check(health.scan?.available === true && health.pricing?.scanCredits > 0, `health: scan available, scanCredits ${health.pricing?.scanCredits}`);

  // ---------------------------------------------------------------- page
  await page.goto(`${base}/en/tools/photo-scan.html`, { waitUntil: 'networkidle' });
  check(/Photo to 3D scan online/.test(await page.title()), `EN title: ${await page.title()}`);
  check((await page.locator('.tool-seo details').count()) === 6, 'six FAQ entries');
  check(/Buddha dataset by AliceVision, CC BY 4.0/.test((await page.textContent('.i3d-showcase')).replace(/\s+/g, ' ')), 'attribution of the example photos');
  await page.waitForFunction(() => /Example/.test(document.querySelector('#badge')?.textContent || ''), null, { timeout: 30000 });
  check(true, `example scan shown: ${await page.textContent('#badge')}`);
  const [sample] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#dl-sample')]);
  check(/Buddha_photo_scan_SplitSTL\.stl$/.test(sample.suggestedFilename()), `example STL downloads: ${sample.suggestedFilename()}`);

  // 24 synthetic photos (textured canvas, 1024 × 768 JPEG), with an EXIF block added on disk.
  const shots = await page.evaluate(async () => {
    const list = [];
    for (let i = 0; i < 24; i++) {
      const c = document.createElement('canvas');
      c.width = 1024;
      c.height = 768;
      const g = c.getContext('2d');
      g.fillStyle = `hsl(${(i * 15) % 360} 30% 60%)`;
      g.fillRect(0, 0, c.width, c.height);
      for (let k = 0; k < 400; k++) {
        g.fillStyle = `hsl(${(k * 37 + i * 11) % 360} 50% ${30 + (k % 40)}%)`;
        g.fillRect((k * 97 + i * 13) % 1000, (k * 53 + i * 7) % 740, 6 + (k % 30), 6 + (k % 20));
      }
      list.push(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    }
    return list;
  });
  const files = shots.map((s, i) => {
    const f = join(out, `IMG_${String(i + 1).padStart(4, '0')}.jpg`);
    writeFileSync(f, withExif(Buffer.from(s, 'base64')));
    return f;
  });

  // Too few photos: refused with an explanation.
  await page.setInputFiles('#file', files.slice(0, 10));
  check(await page.isDisabled('#generate'), '10 photos → scan button disabled');
  check(/at least 20/.test(await page.textContent('#photo-warn')), `10 photos → ${await page.textContent('#photo-warn')}`);
  // More than 100: an even subset of 100.
  const many = [];
  for (let i = 0; i < 105; i++) {
    const f = join(out, `many_${String(i).padStart(3, '0')}.jpg`);
    if (!existsSync(f)) writeFileSync(f, readFileSync(files[i % files.length]));
    many.push(f);
  }
  await page.setInputFiles('#file', many);
  check(/100 photos ready/.test(await page.textContent('#file-name')) && /keep 100/.test(await page.textContent('#photo-warn')), `105 photos → ${await page.textContent('#file-name')} · ${await page.textContent('#photo-warn')}`);

  // 24 photos: scan at 120 mm high.
  await page.setInputFiles('#file', files);
  check(/24 photos ready/.test(await page.textContent('#file-name')), `24 photos → ${await page.textContent('#file-name')}`);
  check(!(await page.isDisabled('#generate')), 'scan button enabled');
  check((await page.locator('#thumbs img').count()) === 11 && /\+13/.test(await page.textContent('#thumbs')), 'thumbnails: 11 shown, +13');
  await page.fill('#size', '120');
  await page.selectOption('#axis', 'z');
  await page.evaluate(() => {
    window.__lines = [];
    new MutationObserver(() => window.__lines.push(document.querySelector('#progress-text')?.textContent || '')).observe(document.querySelector('#progress-text'), { childList: true, characterData: true, subtree: true });
  });
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  const lines = [...new Set(await page.evaluate(() => window.__lines))];
  check(lines.some((l) => /Preparing photo/.test(l)) && lines.some((l) => /Uploading/.test(l)), `photos prepared and uploaded: ${lines.filter((l) => /Preparing|Uploading/.test(l)).slice(-2).join(' | ')}`);
  check(lines.some((l) => /features|Matching|cameras|depth|mesh|ground|Closing/i.test(l)), `scan stages shown: ${lines.filter((l) => / %/.test(l) && !/Upload/.test(l)).slice(0, 4).join(' | ')}`);
  const res = (await page.textContent('#results')).replace(/\s+/g, ' ');
  check(/× 120 mm/.test(res) && /23 \/ 24/.test(res) && /✓/.test(res), `result: ${res}`);
  check(/mm/.test(await page.textContent('#badge')), `viewer badge: ${await page.textContent('#badge')}`);
  const [stl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('#dl-stl')]);
  const stlPath = join(out, 'scan.stl');
  await stl.saveAs(stlPath);
  const buf = readFileSync(stlPath);
  check(buf.length === 84 + 50 * buf.readUInt32LE(80) && buf.readUInt32LE(80) > 10000, `STL downloads: ${stl.suggestedFilename()}, ${buf.readUInt32LE(80)} triangles`);
  const href = await page.getAttribute('#split-it', 'href');
  const id = /tooljob=([\w-]{16})/.exec(href)?.[1];
  check(!!id && /file=scan\.stl/.test(href), `split link: ${href}`);
  const job = await (await fetch(`${base}/api/tools/jobs/${id}`)).json();
  check(job.status === 'done' && job.result?.exif_photos === 24 && job.paidVia === 'free', `camera.json reached the tool (${job.result?.exif_photos} photos with EXIF), paid via ${job.paidVia}`);
  check(!existsSync(join(dataDir, 'tools', id, 'images')), 'photos deleted from the server after the scan');
  check((await page.locator('#history-list .exp-item').count()) >= 1, 'scan listed in the history');

  // The editor opens the scan ready to split.
  await page.goto(`${base}${href}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
  check(true, `editor opened the scan: ${(await page.textContent('#summary')).replace(/\s+/g, ' ').slice(0, 100)}`);

  // German page.
  await page.goto(`${base}/de/tools/photo-scan.html`, { waitUntil: 'networkidle' });
  check(/3D-Scan aus Fotos/.test(await page.title()) && /Fotos hierher ziehen/.test(await page.textContent('#drop')), `DE page: ${await page.title()}`);
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} catch (e) {
  check(false, String(e?.stack || e));
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
