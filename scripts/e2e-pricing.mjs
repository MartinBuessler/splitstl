// Pricing journeys against a local backend wired to the Firebase Auth emulator and stripe-mock
// (same setup as e2e-accounts.mjs): free first export, paid export + 30-day pass, export with the pass,
// free re-export of a paid model. node scripts/e2e-pricing.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36); // the Auth emulator keeps accounts between runs
const stripe = new Stripe('sk_test_123');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function webhook(object) {
  const payload = JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type: 'checkout.session.completed', data: { object } });
  const sig = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  return fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body: payload });
}
async function emailLinkSignIn(context, page, email) {
  await page.fill('#signin-email', email);
  await page.click('#signin-send');
  await page.waitForSelector('#signin-status:not([hidden])');
  const codes = await (await fetch(`${EMU}/emulator/v1/projects/splitstl-app/oobCodes`)).json();
  const oob = codes.oobCodes.filter((c) => c.email === email && c.requestType === 'EMAIL_SIGNIN').pop();
  const link = new URL(oob.oobLink);
  const finish = new URL(link.searchParams.get('continueUrl'));
  finish.searchParams.set('mode', 'signIn');
  finish.searchParams.set('oobCode', oob.oobCode);
  finish.searchParams.set('apiKey', link.searchParams.get('apiKey') || 'fake-api-key');
  const tab = await context.newPage();
  await tab.goto(finish.toString(), { waitUntil: 'networkidle' });
  await tab.waitForSelector('#notice.ok', { timeout: 30000 });
  await tab.close();
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
let lastCheckout = null;
await context.route('https://checkout.stripe.com/**', (r) => {
  lastCheckout = r.request().url();
  return r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe Checkout (mock)</h1>' });
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

try {
  // Landing: the new pricing cards.
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  const cards = await page.locator('.price-card').allTextContents();
  check(cards.length === 4 && /Gratuit/.test(cards[0]) && /4,99/.test(cards[1]) && /7,99/.test(cards[2]) && /59/.test(cards[3]), `landing shows 4 offers (${cards.map((c) => c.replace(/\s+/g, ' ').slice(0, 40)).join(' | ')})`);

  // 1. First export is free (8 parts on a P1S).
  await page.goto(`${base}/app.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.selectOption('#printer', 'bambu-p1s');
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  check((await page.textContent('#export-btn')) === 'Se connecter et exporter', `signed out: "${await page.textContent('#export-btn')}" · ${await page.textContent('#offer-hint')}`);
  await page.click('#export-btn');
  await page.waitForSelector('#signin-dialog[open]');
  await emailLinkSignIn(context, page, `carol-${RUN}@example.com`);
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 300000 });
  check((await page.textContent('#notice'))?.includes('offert'), `first export free: ${await page.textContent('#notice')}`);

  // 2. Next export (32 parts on an A1 mini) is paid; buy the 30-day pass instead.
  await page.click('#new-export');
  await page.selectOption('#printer', 'bambu-a1mini');
  await page.waitForFunction(() => Number(document.querySelector('#sum-parts')?.textContent) > 12 && !document.querySelector('#export-box')?.hidden, null, { timeout: 120000 });
  check((await page.textContent('#export-btn'))?.includes('4,99'), `now paid: "${await page.textContent('#export-btn')}"`);
  check(await page.isVisible('#pass-offer'), `pass offered: ${await page.textContent('#pass-offer-text')}`);
  await page.click('#buy-pass');
  check((await page.textContent('#notice'))?.includes('renonciation'), 'pass purchase requires the withdrawal waiver');
  await page.check('#waiver');
  await page.click('#buy-pass');
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 300000 });
  check(true, 'redirected to Stripe Checkout for the pass');
  const uid = await (await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=fake-api-key`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ email: [`carol-${RUN}@example.com`] }) })).json();
  const carolUid = uid.users?.[0]?.localId;
  // Find the job waiting for the pass (latest job of Carol).
  await page.goto(`${base}/app.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('carol'), null, { timeout: 30000 });
  await page.click('#account-btn');
  await page.click('#menu-exports');
  await page.waitForSelector('#exports-list .exp-item a.btn', { timeout: 30000 });
  const jobId = new URL(await page.getAttribute('#exports-list .exp-item a.btn', 'href'), base).searchParams.get('job');
  await page.keyboard.press('Escape');
  const hook = await webhook({ id: 'cs_test_pass1', object: 'checkout.session', payment_status: 'paid', amount_total: 999, metadata: { kind: 'pass30', uid: carolUid, jobId }, customer_details: { email: `carol-${RUN}@example.com` } });
  check(hook.status === 200, `pass webhook accepted (${hook.status})`);
  await page.goto(`${base}/app.html?authEmulator=1&job=${jobId}&pass_session=cs_test_pass1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 60000 });
  check(true, 'export bought with the pass is ready');
  await page.click('#account-btn');
  check((await page.textContent('#account-pass'))?.includes('Pass actif'), `account menu: ${await page.textContent('#account-pass')}`);
  await page.keyboard.press('Escape');

  // 3. With the pass, the next export is included.
  await page.click('[data-sample="vase"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  check((await page.textContent('#price')) === 'Inclus dans Pro', `with the pass: "${await page.textContent('#price')}" / "${await page.textContent('#export-btn')}"`);
  await page.click('#export-btn');
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 300000 });
  check((await page.textContent('#notice'))?.includes('Pro'), `export via Pro: ${await page.textContent('#notice')}`);

  // 4. API: free re-export of a model paid through Stripe (another account, no pass).
  const dave = await (await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `dave-${RUN}@example.com`, password: 'secret123', returnSecureToken: true }) })).json();
  const auth = { Authorization: `Bearer ${dave.idToken}` };
  const stl = readFileSync('dist-server/zipcheck/sample-knot_P01.stl');
  const params = { rotation: [0, 0, 0], scale: 1, bed: [256, 256, 256], margin: 5, cuts: [[], [], []], connector: { type: 'pins', diameter: 6, depth: 10, clearance: 0.15 }, orient: true, labels: true };
  const xparams = Buffer.from(JSON.stringify(params)).toString('base64url');
  const newJob = async () => {
    const r = await fetch(`${base}/api/jobs`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'X-Params': xparams, 'X-File-Name': 'part.stl' }, body: gzipSync(stl) });
    const j = await r.json();
    for (let i = 0; i < 60; i++) {
      const s = await (await fetch(`${base}/api/jobs/${j.id}`, { headers: auth })).json();
      if (s.status === 'done') return s;
      await sleep(500);
    }
    throw new Error('job timeout');
  };
  const checkout = async (id) =>
    (await fetch(`${base}/api/jobs/${id}/checkout`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ origin: base, locale: 'fr', acceptWaiver: true }) })).json();
  const j1 = await newJob();
  check((await checkout(j1.id)).via === 'free_first', 'API: first export of a new account is free');
  const j2 = await newJob();
  const c2 = await checkout(j2.id);
  check(!!c2.url, 'API: second export goes to Stripe');
  await webhook({ id: 'cs_test_exp2', object: 'checkout.session', payment_status: 'paid', amount_total: 499, metadata: { jobId: j2.id }, customer_details: { email: `dave-${RUN}@example.com` } });
  const j3 = await newJob();
  check((await checkout(j3.id)).via === 'reexport', 'API: re-exporting the paid model is free');
  const me = await (await fetch(`${base}/api/me`, { headers: auth })).json();
  check(me.freeExportAvailable === false && me.pass === null, `API /me for dave: ${JSON.stringify(me)}`);
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: 'dist-server/e2e-accounts/pricing-failure.png' }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
