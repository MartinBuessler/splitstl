// SplitSTL Pro subscription + credits, end to end on the local Stripe/Auth test server (see e2e-image3d.mjs for the
// command; image → 3D uses the stub worker). node scripts/e2e-subscription.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { mkdirSync, statSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36);
const out = 'dist-server/e2e-subscription';
mkdirSync(out, { recursive: true });
const stripe = new Stripe('sk_test_123');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const lookup = async (email) => (await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=k`, { email: [email] }, { Authorization: 'Bearer owner' })).json()).users[0].localId;
async function webhook(object, type = 'checkout.session.completed') {
  const payload = JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type, data: { object } });
  const sig = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  return fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body: payload });
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
let lastStripe = '';
await ctx.route(/https:\/\/(checkout\.stripe\.com|[^/]*\.stripe\.me|billing\.stripe\.com)\/.*/, (r) => {
  lastStripe = r.request().url();
  return r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe (mock)</h1>' });
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const accountText = () => page.evaluate(() => (document.querySelector('#account-pass')?.hidden ? '' : document.querySelector('#account-pass')?.textContent ?? ''));

try {
  // Home: the four offers, credit packs and the data promise.
  await page.goto(`${base}/?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#account:not([hidden])', { timeout: 30000 });
  const cards = (await page.locator('.price-card').allTextContents()).map((c) => c.replace(/\s+/g, ' '));
  check(cards.length === 4 && /Gratuit/.test(cards[0]) && /4,99/.test(cards[1]) && /7,99/.test(cards[2]) && /mois/.test(cards[2]) && /59/.test(cards[3]) && /−38/.test(cards[3]), `pricing cards: ${cards.map((c) => c.slice(0, 34)).join(' | ')}`);
  check(/9,99/.test(await page.textContent('#pricing-credits')) && /24,99/.test(await page.textContent('#pricing-credits')), `credit packs: ${await page.textContent('#pricing-credits')}`);
  check(/revente de vos données/.test(await page.textContent('.promise')), 'data promise shown');
  const biz = (await page.textContent('#pricing-business')).replace(/\s+/g, ' ');
  check(/SplitSTL Business/.test(biz) && /29/.test(biz) && /40 crédits IA/.test(biz) && /prioritaire/.test(biz), `Business band: ${biz.slice(0, 120)}`);

  // "Passer Pro" opens the dialog; buying needs an account and the waiver.
  await page.click('.price-card [data-plan="monthly"]');
  await page.waitForSelector('#pro-dialog[open]');
  check(/7,99/.test(await page.textContent('#pro-monthly-price')) && /59/.test(await page.textContent('#pro-yearly-price')) && /29/.test(await page.textContent('#pro-business-price')), `Pro dialog prices: ${await page.textContent('#pro-monthly-price')} · ${await page.textContent('#pro-yearly-price')} · ${await page.textContent('#pro-business-price')}`);
  await page.click('#pro-monthly');
  await page.waitForSelector('#signin-dialog[open]');
  const email = `sub-${RUN}@example.com`;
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
  // Two home pages render the 3D hero in software here: signing in can take a while.
  await tab.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('sub-'), null, { timeout: 90000 });
  await tab.close();
  await page.waitForSelector('#pro-dialog[open]', { timeout: 90000 });
  await page.click('#pro-monthly');
  await page.waitForSelector('#pro-status:not([hidden])');
  check(/renonciation/.test(await page.textContent('#pro-status')), 'waiver required before subscribing');
  await page.check('#pro-waiver');
  const nav = page.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
  await page.click('#pro-monthly');
  await nav;
  check(true, 'redirected to Stripe Checkout (subscription)');

  // Subscription paid (webhook), then the return page.
  const uid = await lookup(email);
  const hook = await webhook({ id: 'cs_test_sub1', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 799, subscription: 'sub_test1', customer: 'cus_test1', metadata: { kind: 'sub', uid, plan: 'monthly' }, customer_details: { email } });
  check(hook.status === 200, `subscription webhook accepted (${hook.status})`);
  await page.goto(`${base}/?authEmulator=1&sub_session=cs_test_sub1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#toast:not([hidden])', { timeout: 30000 });
  check(/Bienvenue/.test(await page.textContent('#toast')), `return from Stripe: ${await page.textContent('#toast')}`);
  check(!page.url().includes('sub_session'), 'URL cleaned');
  await page.click('#account-btn');
  const line = await accountText();
  check(/Pro mensuel/.test(line) && /10 crédits/.test(line), `account menu: ${line}`);
  check(await page.isVisible('#menu-manage') && !(await page.isVisible('#menu-pro')), 'menu: "Gérer mon abonnement" shown, "Passer Pro" hidden');
  await page.click('#menu-manage');
  await page.waitForURL(/stripe\.me|billing\.stripe\.com/, { timeout: 30000 });
  check(true, 'manage → Stripe customer portal (cancel, card, invoices)');

  // Already Pro: a second subscription is refused.
  const token = await page.evaluate(async () => null);
  void token;

  // Free tool for a subscriber too: cylinder lithophane, no dialog.
  await page.goto(`${base}/tools/lithophane-maker.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('sub-'), null, { timeout: 30000 });
  await page.setInputFiles('#file', 'public/hero/poster.jpg');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await page.click('#shape button[data-value="cylinder"]');
  await page.waitForFunction(() => /Ø/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  const [d1] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#download')]);
  await d1.saveAs(`${out}/${d1.suggestedFilename()}`);
  check(!(await page.isVisible('#pro-dialog')), 'cylinder lithophane downloads directly for a subscriber');

  // Image → 3D paid with included credits.
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /crédits/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  await page.setInputFiles('#file', 'examples-src/image3d/typical_humanoid_dwarf.png');
  check(/il vous en reste 10/.test(await page.textContent('#price-line')) && /2 crédits/.test(await page.textContent('#generate')), `credits shown: ${await page.textContent('#price-line')} · ${await page.textContent('#generate')}`);
  await page.click('#generate');
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  await page.waitForFunction(() => /il vous en reste 8/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  check(true, `figure generated with credits, balance now: ${await page.textContent('#price-line')}`);

  // Buy a credit pack.
  await page.click('[data-credits="10"]');
  await page.waitForFunction(() => /renonciation/.test(document.querySelector('#msg')?.textContent || ''), null, { timeout: 10000 });
  check(true, 'credit pack needs the waiver');
  await page.check('#waiver');
  const nav2 = page.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
  await page.click('[data-credits="10"]');
  await nav2;
  const hook2 = await webhook({ id: 'cs_test_cred1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', amount_total: 999, metadata: { kind: 'credits', uid, credits: '10' }, customer_details: { email } });
  check(hook2.status === 200, 'credits webhook accepted');
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1&credits_session=cs_test_cred1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#toast:not([hidden])', { timeout: 30000 });
  await page.waitForFunction(() => /il vous en reste 18/.test(document.querySelector('#price-line')?.textContent || ''), null, { timeout: 30000 });
  check(true, `credits added: ${await page.textContent('#toast')} · ${await page.textContent('#price-line')}`);

  // API: no second subscription; admin sees revenue.
  const signIn = await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=k`, { email: `api-${RUN}@example.com`, password: 'secret123', returnSecureToken: true })).json();
  const apiUid = await lookup(`api-${RUN}@example.com`);
  await webhook({ id: 'cs_test_sub2', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 5900, subscription: 'sub_test2', customer: 'cus_test2', metadata: { kind: 'sub', uid: apiUid, plan: 'yearly' }, customer_details: { email: `api-${RUN}@example.com` } });
  await new Promise((r) => setTimeout(r, 800));
  const auth = { Authorization: `Bearer ${signIn.idToken}` };
  const again = await post(`${base}/api/pro/checkout`, { plan: 'yearly', origin: base, locale: 'fr', acceptWaiver: true, returnPath: '/' }, auth);
  check(again.status === 409, `same plan twice refused (${again.status})`);
  const me = await (await fetch(`${base}/api/me`, { headers: auth })).json();
  check(me.pro?.plan === 'yearly' && me.credits.total === 10 && me.canManage === true, `yearly subscriber /me: ${JSON.stringify({ pro: me.pro?.plan, credits: me.credits, canManage: me.canManage })}`);

  // Upgrade to SplitSTL Business: allowed, 40 credits, the yearly subscription is cancelled (prorated).
  const up = await post(`${base}/api/pro/checkout`, { plan: 'business', origin: base, locale: 'fr', acceptWaiver: true, returnPath: '/' }, auth);
  check(up.status === 200 && /stripe|checkout/.test((await up.json()).url || ''), `upgrade to Business opens Checkout (${up.status})`);
  await webhook({ id: 'cs_test_biz1', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 2900, subscription: 'sub_test3', customer: 'cus_test2', metadata: { kind: 'sub', uid: apiUid, plan: 'business' }, customer_details: { email: `api-${RUN}@example.com` } });
  await new Promise((r) => setTimeout(r, 1200));
  const me2 = await (await fetch(`${base}/api/me`, { headers: auth })).json();
  check(me2.pro?.plan === 'business' && me2.credits.included === 40 && me2.switchPending === false, `Business subscriber /me: ${JSON.stringify({ pro: me2.pro?.plan, credits: me2.credits, switchPending: me2.switchPending })}`);
  const twice = await post(`${base}/api/pro/checkout`, { plan: 'business', origin: base, locale: 'fr', acceptWaiver: true, returnPath: '/' }, auth);
  check(twice.status === 409, `Business twice refused (${twice.status})`);
  await page.screenshot({ path: `${out}/final.png` });
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
