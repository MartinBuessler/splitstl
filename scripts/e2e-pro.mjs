// Pro options in the free tools + visit analytics, on the local Stripe/Auth test server (see e2e-image3d.mjs),
// started with ADMIN_EMAILS=admin-test@example.com. node scripts/e2e-pro.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { mkdirSync, statSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36);
const out = 'dist-server/e2e-pro';
mkdirSync(out, { recursive: true });
const stripe = new Stripe('sk_test_123');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const lookup = async (email) => (await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=k`, { email: [email] }, { Authorization: 'Bearer owner' })).json()).users[0].localId;

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
await ctx.route('https://checkout.stripe.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe Checkout (mock)</h1>' }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
const dl = async (click, name) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), click()]);
  const f = `${out}/${d.suggestedFilename()}`;
  await d.saveAs(f);
  check(statSync(f).size > 200, `${name}: ${d.suggestedFilename()} (${Math.round(statSync(f).size / 1024)} KB)`);
};

try {
  // Free: every lithophane shape runs in the browser, no account needed (flat, then the cylinder lamp).
  await page.goto(`${base}/tools/lithophane-maker.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.setInputFiles('#file', 'public/hero/poster.jpg');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await dl(() => page.click('#download'), 'free flat lithophane, signed out');
  await page.click('#shape button[data-value="cylinder"]');
  await page.waitForFunction(() => /Ø/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await dl(() => page.click('#download'), 'free cylinder lithophane, signed out');
  check(!(await page.isVisible('#pro-dialog')), 'no Pro dialog for a lithophane lamp');

  // Pro: the Pro band of a tool page opens the Pro dialog.
  await page.click('.pro-band [data-open-pro]');
  await page.waitForSelector('#pro-dialog[open]', { timeout: 10000 });
  check(/7,99/.test(await page.textContent('#pro-monthly')), `Pro dialog: ${(await page.textContent('#pro-monthly')).trim()}`);
  await page.screenshot({ path: `${out}/pro-dialog.png` });

  // Buying needs an account: sign in with the email link.
  await page.click('#pro-monthly');
  await page.waitForSelector('#signin-dialog[open]', { timeout: 10000 });
  const email = `pro-${RUN}@example.com`;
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
  await tab.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('pro-'), null, { timeout: 30000 });
  await tab.close();
  await page.waitForSelector('#pro-dialog[open]', { timeout: 30000 });
  await page.click('#pro-monthly');
  await page.waitForSelector('#pro-status:not([hidden])');
  check(/renonciation/.test(await page.textContent('#pro-status')), 'waiver required before subscribing');
  await page.check('#pro-waiver');
  const nav = page.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
  await page.click('#pro-monthly');
  await nav;
  check(true, 'redirected to Stripe Checkout for SplitSTL Pro');

  // Pass paid (webhook), back on the tool page.
  const uid = await lookup(email);
  const sig = (payload) => stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  const payload = JSON.stringify({ id: 'evt_pro', object: 'event', type: 'checkout.session.completed', data: { object: { id: 'cs_test_pro', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 799, subscription: 'sub_pro1', customer: 'cus_pro1', metadata: { kind: 'sub', uid, plan: 'monthly' }, customer_details: { email } } } });
  const hook = await fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig(payload) }, body: payload });
  check(hook.status === 200, `subscription webhook accepted (${hook.status})`);
  await page.goto(`${base}/tools/lithophane-maker.html?authEmulator=1&sub_session=cs_test_pro`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#toast:not([hidden])', { timeout: 30000 });
  check(!page.url().includes('sub_session') && /Bienvenue/.test(await page.textContent('#toast')), `welcome shown, URL cleaned (${new URL(page.url()).search || 'no query'})`);
  await page.setInputFiles('#file', 'public/hero/poster.jpg');
  await page.waitForFunction(() => /triangles/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await page.click('#shape button[data-value="cylinder"]');
  await page.waitForFunction(() => /Ø/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 60000 });
  await dl(() => page.click('#download'), 'Pro cylinder lamp for a subscriber');

  // Other tools: 3MF two colours, 3MF conversion.
  await page.goto(`${base}/tools/3d-text-generator.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => /mm/.test(document.querySelector('#out-size')?.textContent || ''), null, { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('pro-'), null, { timeout: 30000 });
  await dl(() => page.click('#download'), 'Pro two-colour 3MF text');
  await page.goto(`${base}/tools/stl-converter.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('pro-'), null, { timeout: 30000 });
  await page.setInputFiles('#file', 'dist-server/zipcheck/sample-knot_P01.stl');
  await page.selectOption('#format', '3mf');
  await dl(() => page.click('#download'), '3MF conversion');
  check(!/Pro/.test(await page.textContent('#format')), 'converter formats are all free (browser conversions, 3 Dec 2026)');

  // Hub: the free / Pro table.
  await page.goto(`${base}/tools/`, { waitUntil: 'networkidle' });
  check((await page.locator('.plans tr').count()) === 20, `hub Free/Pro table (${await page.locator('.plans tr').count() - 1} tools)`);
  await page.screenshot({ path: `${out}/hub-plans.png`, fullPage: true });

  // Analytics: robots apart, pages and sources for real browsers.
  const human = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130 Safari/537.36' };
  await post(`${base}/api/events`, { type: 'visit', path: '/tools/lithophane-maker.html', ref: 'www.google.com' }, human);
  await post(`${base}/api/events`, { type: 'visit', path: '/tools/', ref: 'reddit.com' }, { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' });
  const admin = await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=k`, { email: 'admin-test@example.com', password: 'secret123', returnSecureToken: true })).json();
  let token = admin.idToken;
  if (admin.error) token = (await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=k`, { email: 'admin-test@example.com', password: 'secret123', returnSecureToken: true })).json()).idToken;
  const adminUid = await lookup('admin-test@example.com');
  await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:update?key=k`, { localId: adminUid, emailVerified: true }, { Authorization: 'Bearer owner' });
  token = (await (await post(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=k`, { email: 'admin-test@example.com', password: 'secret123', returnSecureToken: true })).json()).idToken;
  const ov = await (await fetch(`${base}/api/admin/overview`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const google = (ov.refs || []).find((r) => r.key === 'google.com');
  const litho = (ov.pages || []).find((r) => r.key === '/tools/lithophane-maker.html');
  check(!!google && !!litho, `admin sees sources and pages: ${JSON.stringify(ov.refs)} · ${JSON.stringify(ov.pages)}`);
  check(ov.totals.bots >= 1 && !(ov.refs || []).some((r) => r.key === 'reddit.com'), `robots kept out of visits (bots=${ov.totals.bots}, headless test browser included)`);
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
