// Editor repair label (local repair vs voxel rebuild) in FR, EN and DE. No GPU needed: Playwright answers
// /api/health and /api/repair itself, so any local server of dist/ works (the free-mode test server on 8791,
// or a static server).
//   PORT=8791 DATA_DIR=data-test2 AUTH_ENABLED=false PAYMENT_MODE=free node dist-server/server/index.mjs
//   PW_CHROMIUM=... node scripts/e2e-repair.mjs [http://localhost:8791]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const base = process.argv[2] || 'http://localhost:8791';
const out = 'dist-server/e2e-repair';
mkdirSync(out, { recursive: true });

/** Binary STL of an axis-aligned box made of 12 triangles, optionally without `skip` triangles. */
function boxStl(size, skip = 0) {
  const s = size;
  const v = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].slice(skip);
  const buf = Buffer.alloc(84 + f.length * 50);
  buf.write('e2e repair', 0);
  buf.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => {
    const o = 84 + i * 50 + 12;
    t.forEach((vi, k) => v[vi].forEach((c, a) => buf.writeFloatLE(c, o + k * 12 + a * 4)));
  });
  return buf;
}

const broken = join(out, 'box-with-hole.stl');
writeFileSync(broken, boxStl(20, 1)); // one bottom triangle missing: the browser fixes it, the repair box stays offered
const repaired = gzipSync(boxStl(20));
const health = {
  ok: true, version: 'e2e', paymentMode: 'free', authEnabled: false, currency: 'eur', pricing: {},
  gpuRepair: true, gpu: 'Test GPU', queue: 0, maxUploadMB: 95, maxTriangles: 4_000_000,
};
// Pill label after the repair, and the start of its tooltip.
const expected = {
  fr: { local: ['Réparé, arêtes conservées', 'Réparé sans reconstruction'], remesh: ['Reconstruit en voxels', 'Modèle reconstruit en voxels'] },
  en: { local: ['Repaired, edges kept', 'Repaired without rebuilding'], remesh: ['Rebuilt from voxels', 'Rebuilt from voxels to make'] },
  de: { local: ['Repariert, Kanten erhalten', 'Ohne Neuaufbau repariert'], remesh: ['Aus Voxeln neu aufgebaut', 'Aus Voxeln neu aufgebaut, damit'] },
};

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM || undefined,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let pass = 0, fail = 0;
const check = (ok, msg) => {
  console.log(ok ? 'PASS' : 'FAIL', msg);
  ok ? pass++ : fail++;
};
for (const [lang, texts] of Object.entries(expected)) {
  for (const method of ['local', 'remesh']) {
    for (const vp of [{ width: 1366, height: 900, tag: 'desktop' }, { width: 390, height: 844, tag: 'phone' }]) {
      if (vp.tag === 'phone' && method === 'remesh') continue;
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: lang });
      const page = await ctx.newPage();
      const errors = [], foreign = [];
      let repairCalls = 0;
      page.on('pageerror', (e) => errors.push(String(e)));
      page.on('request', (r) => {
        const host = new URL(r.url()).hostname;
        if (!['127.0.0.1', 'localhost'].includes(host) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) foreign.push(r.url());
      });
      await page.route('**/api/health', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(health) }));
      await page.route('**/api/repair', (r) => {
        repairCalls++;
        return r.fulfill({
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream', 'X-Repair-Stats': JSON.stringify({ method, device: 'Test GPU', cuda: true }) },
          body: repaired,
        });
      });
      await page.goto(`${base}/app.html?lang=${lang}`, { waitUntil: 'networkidle' });
      await page.setInputFiles('#file-input', broken);
      await page.waitForSelector('#check-status.ok, #check-status.err', { timeout: 120000 });
      await page.waitForSelector('#repair-box:not([hidden])', { timeout: 30000 });
      await page.click('#repair-btn');
      await page.waitForFunction((want) => document.querySelector('#check-status')?.textContent?.includes(want), texts[method][0], { timeout: 60000 });
      const pill = ((await page.textContent('#check-status')) ?? '').trim();
      const tip = (await page.getAttribute('#check-status', 'title')) ?? '';
      const shot = join(out, `${lang}-${method}-${vp.tag}.png`);
      await page.screenshot({ path: shot });
      const tag = `${lang} ${method} ${vp.tag}`;
      check(repairCalls === 1, `${tag}: one repair request`);
      check(pill === texts[method][0], `${tag}: pill "${pill}"`);
      check(tip.startsWith(texts[method][1]), `${tag}: tooltip "${tip}"`);
      check(!/repair\.(done|method)|\{/.test(pill + tip), `${tag}: no raw key or placeholder`);
      check(await page.isHidden('#repair-box'), `${tag}: repair box closed after the repair`);
      check(errors.length === 0, `${tag}: no page errors ${errors.slice(0, 3).join(' | ')}`);
      check(foreign.length === 0, `${tag}: no request outside localhost ${foreign.slice(0, 3).join(' ')}`);
      console.log('   screenshot', shot);
      await ctx.close();
    }
  }
}
await browser.close();
console.log(`${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
