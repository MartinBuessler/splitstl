// Paid AI tools and the Pro-only natural-joint split, on the local Stripe/Auth test server with the GPU stub
// (see e2e-image3d.mjs for the command). node scripts/e2e-ai-tools.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36);
const out = 'dist-server/e2e-ai-tools';
mkdirSync(out, { recursive: true });
const stripe = new Stripe('sk_test_123');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const lookup = async (email) => (await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=k`, { email: [email] }, { Authorization: 'Bearer owner' })).json()).users[0].localId;
async function webhook(object) {
  const payload = JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type: 'checkout.session.completed', data: { object } });
  const sig = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  return fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body: payload });
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
await ctx.route(/https:\/\/(checkout\.stripe\.com|[^/]*\.stripe\.me|billing\.stripe\.com)\/.*/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe (mock)</h1>' }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const save = async (click, name, min = 500) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]);
  const f = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(f);
  check(statSync(f).size > min, `${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
  return f;
};
const credits = async () => Number((/il vous en reste (\d+)/.exec((await page.textContent('#price-line')) || '') || [])[1]);

try {
  // Sign in (email link through the emulator).
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#account:not([hidden])', { timeout: 30000 });
  await page.click('#account-btn');
  await page.waitForSelector('#signin-dialog[open]');
  const email = `ai-${RUN}@example.com`;
  await page.fill('#signin-email', email);
  await page.click('#signin-send');
  await page.waitForSelector('#signin-status:not([hidden])');
  const codes = await (await fetch(`${EMU}/emulator/v1/projects/splitstl-app/oobCodes`)).json();
  const oob = codes.oobCodes.filter((c) => c.email === email).pop();
  const link = new URL(oob.oobLink);
  const finish = new URL(link.searchParams.get('continueUrl'));
  finish.searchParams.set('mode', 'signIn');
  finish.searchParams.set('oobCode', oob.oobCode);
  finish.searchParams.set('apiKey', link.searchParams.get('apiKey') || 'k');
  const tab = await ctx.newPage();
  await tab.goto(finish.toString(), { waitUntil: 'networkidle' });
  await tab.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('ai-'), null, { timeout: 30000 });
  await tab.close();
  const uid = await lookup(email);

  // Natural-joint split without Pro: preview free, export asks for Pro, the API refuses a one-off payment.
  await page.goto(`${base}/app.html?authEmulator=1&mode=natural&printer=bambu-a1mini`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('ai-'), null, { timeout: 30000 });
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  await page.waitForSelector('#export-box:not([hidden])', { timeout: 30000 });
  check(/Pro/.test(await page.textContent('#price')) && /Pro/.test(await page.textContent('#export-btn')), `natural split export for a free account: ${await page.textContent('#price')} · ${await page.textContent('#export-btn')}`);
  check(await page.isHidden('#pass-offer'), 'no one-off offer next to a natural split');

  // Pro subscription (webhook), then 10 credits; a 3-credit premium figure with AMS colours.
  const hook = await webhook({ id: 'cs_test_ai_sub', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 799, subscription: 'sub_ai1', customer: 'cus_ai1', metadata: { kind: 'sub', uid, plan: 'monthly' }, customer_details: { email } });
  check(hook.status === 200, 'Pro subscription webhook accepted');
  await page.waitForTimeout(800);
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /il vous en reste/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  await page.setInputFiles('#file', 'examples-src/image3d/typical_humanoid_dwarf.png');
  const plain = await page.textContent('#generate');
  await page.check('#colors-on');
  await page.selectOption('#colors-n', '4');
  check(/2 crédits/.test(plain) && /3 crédits/.test(await page.textContent('#generate')), `AMS colours switch to the premium price: "${plain}" → "${await page.textContent('#generate')}"`);
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  await page.waitForFunction(() => /il vous en reste 7/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  check(true, `premium figure paid with 3 credits: ${await page.textContent('#price-line')}`);
  check((await page.locator('#palette .swatch').count()) === 4, `palette of 4 filaments shown: ${(await page.textContent('#palette'))?.replace(/\s+/g, ' ')}`);
  const f3 = await save(() => page.click('#dl-3mf'), 'painted AMS 3MF', 100_000);
  const model = strFromU8(unzipSync(new Uint8Array(readFileSync(f3)))['3D/3dmodel.model']);
  check(/paint_color="4"/.test(model) && /paint_color="8"/.test(model) && /slic3rpe:mmu_segmentation/.test(model), 'triangles painted for Bambu/Orca and PrusaSlicer');
  await page.screenshot({ path: `${out}/ams.png` });

  // Text → 3D: no upload, the stub "draws" the picture first; premium price.
  await page.goto(`${base}/tools/text-to-3d.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /il vous en reste 7/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  check(await page.isDisabled('#generate'), 'text → 3D waits for a description');
  await page.click('[data-prompt]');
  check(/3 crédits/.test(await page.textContent('#generate')), `text → 3D price: ${await page.textContent('#generate')}`);
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  await page.waitForFunction(() => /il vous en reste 4/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  check(/IA/.test(await page.textContent('.i3d-example figcaption')), `the drawn picture is shown: ${await page.textContent('.i3d-example figcaption')}`);
  await save(() => page.click('#dl-stl'), 'text → 3D STL', 1e6);
  const refused = await (await post(`${base}/api/image3d/jobs`, {}, {})).status;
  check(refused === 401 || refused === 400, `anonymous job refused (${refused})`);

  // Gift figurine: premium generation, then the base with a name, composed in the browser.
  await page.goto(`${base}/tools/gift-figurine.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /il vous en reste 4/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  await page.setInputFiles('#file', 'examples-src/image3d/typical_humanoid_dwarf.png');
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  await page.waitForFunction(() => !document.querySelector('#gift-stl')?.disabled, null, { timeout: 60000 });
  await page.fill('#gift-name', 'Mamie');
  await page.click('#base-shape button[data-value="oval"]');
  await page.waitForTimeout(2500);
  // 4 - 3 = 1 credit left: not enough for another premium generation, so the unit price shows.
  check(/6,99/.test(await page.textContent('#price-line')), `gift figurine paid with 3 credits, 1 left: ${await page.textContent('#price-line')}`);
  const g = await save(() => page.click('#gift-3mf'), 'gift figurine 3MF', 50_000);
  check((strFromU8(unzipSync(new Uint8Array(readFileSync(g)))['3D/3dmodel.model']).match(/<object /g) || []).length === 3, 'gift 3MF: base, figurine and name');
  await page.screenshot({ path: `${out}/gift.png` });

  // Not enough credits left (1 < 3): the price falls back to money.
  check(/6,99/.test(await page.textContent('#generate')), `premium unit price when credits run out: ${await page.textContent('#generate')}`);

  // Natural split with Pro: exported like any other.
  await page.goto(`${base}/app.html?authEmulator=1&mode=natural&printer=bambu-a1mini`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('ai-'), null, { timeout: 30000 });
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#export-box:not([hidden])', { timeout: 120000 });
  check(/Pro/.test(await page.textContent('#price')) && !/Passer/.test(await page.textContent('#export-btn')), `Pro account exports the natural split: ${await page.textContent('#price')} · ${await page.textContent('#export-btn')}`);
  await page.click('#export-btn');
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 180000 });
  check(true, 'natural split exported with Pro');
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
