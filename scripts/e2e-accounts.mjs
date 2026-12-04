// Accounts + Stripe end-to-end test against a local backend wired to the Firebase Auth emulator and stripe-mock:
//   firebase emulators:start --only auth   ·   tools/stripe-mock/stripe-mock.exe -http-port 12111
//   PORT=8790 DATA_DIR=data-test AUTH_ENABLED=true FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 PAYMENT_MODE=stripe \
//   STRIPE_SECRET_KEY=sk_test_123 STRIPE_API_BASE=http://localhost:12111 STRIPE_WEBHOOK_SECRET=whsec_test_secret \
//   ALLOWED_ORIGINS=http://localhost:8790 node dist-server/server/index.mjs
//   node scripts/e2e-accounts.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { mkdirSync, statSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36); // the Auth emulator keeps accounts between runs
const WEBHOOK_SECRET = 'whsec_test_secret';
const out = 'dist-server/e2e-accounts';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
// stripe-mock returns real-looking Checkout URLs: answer them locally.
await context.route('https://checkout.stripe.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe Checkout (mock)</h1>' }));
const errors = [];
const page = await context.newPage();
page.on('pageerror', (e) => errors.push(String(e)));

try {
  await page.goto(`${base}/app.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#account:not([hidden])', { timeout: 30000 });
  check((await page.textContent('#account-btn'))?.includes('Se connecter'), 'account button shown, signed out');

  // 32 parts on an A1 mini: above the free first export, so this one goes through Stripe.
  await page.selectOption('#printer', 'bambu-a1mini');
  await page.click('[data-sample="knot"]');
  await page.waitForSelector('#summary:not([hidden])', { timeout: 120000 });
  check(Number(await page.textContent('#sum-parts')) > 12, `anonymous preview works (${await page.textContent('#sum-parts')} parts)`);

  await page.click('#export-btn');
  await page.waitForSelector('#signin-dialog[open]', { timeout: 10000 });
  check((await page.textContent('#signin-reason'))?.includes('Connectez-vous pour exporter'), 'export asks to sign in first');

  await page.fill('#signin-email', `alice-${RUN}@example.com`);
  await page.click('#signin-send');
  await page.waitForSelector('#signin-status:not([hidden])');
  check((await page.textContent('#signin-status'))?.includes(`alice-${RUN}@example.com`), 'sign-in link sent');

  const codes = await (await fetch(`${EMU}/emulator/v1/projects/splitstl-app/oobCodes`)).json();
  const oob = codes.oobCodes.filter((c) => c.email === `alice-${RUN}@example.com` && c.requestType === 'EMAIL_SIGNIN').pop();
  const link = new URL(oob.oobLink);
  const finish = new URL(link.searchParams.get('continueUrl'));
  finish.searchParams.set('mode', 'signIn');
  finish.searchParams.set('oobCode', oob.oobCode);
  finish.searchParams.set('apiKey', link.searchParams.get('apiKey') || 'fake-api-key');
  const tab2 = await context.newPage();
  await tab2.goto(finish.toString(), { waitUntil: 'networkidle' });
  await tab2.waitForSelector('#notice.ok', { timeout: 30000 });
  check((await tab2.textContent('#notice'))?.includes('connecté'), 'email link signs in (second tab)');

  // First tab: the dialog closes on its own; a paid export then asks for the withdrawal waiver.
  await page.waitForSelector('#waiver-row:not([hidden])', { timeout: 60000 });
  check((await page.textContent('#notice'))?.includes('renonciation'), 'paid export asks for the withdrawal waiver after sign-in');
  await page.check('#waiver');
  await page.click('#export-btn');
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 300000 });
  check(true, 'first tab picked up the sign-in, exported and redirected to Stripe Checkout');

  // Find the job from "My exports" in the signed-in tab.
  await tab2.click('#account-btn');
  await tab2.click('#menu-exports');
  await tab2.waitForSelector('#exports-list .exp-item', { timeout: 30000 });
  const payHref = await tab2.getAttribute('#exports-list .exp-item a.btn', 'href');
  const jobId = new URL(payHref, base).searchParams.get('job');
  check(!!jobId && (await tab2.textContent('#exports-list'))?.includes('En attente de paiement'), `My exports lists the unpaid job ${jobId}`);
  await tab2.keyboard.press('Escape');

  // Access control: anonymous and another account are refused.
  const anon = await fetch(`${base}/api/jobs/${jobId}`);
  check(anon.status === 401, `anonymous access to the job refused (${anon.status})`);
  const bob = await (
    await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `bob-${RUN}@example.com`, password: 'secret123', returnSecureToken: true }),
    })
  ).json();
  const asBob = await fetch(`${base}/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${bob.idToken}` } });
  check(asBob.status === 403, `another account is refused (${asBob.status})`);
  const bobDl = await fetch(`${base}/api/jobs/${jobId}/download/zip`, { headers: { Authorization: `Bearer ${bob.idToken}` } });
  check(bobDl.status === 403, `another account cannot download (${bobDl.status})`);
  const anonJob = await fetch(`${base}/api/jobs`, { method: 'POST', body: 'x'.repeat(200), headers: { 'Content-Type': 'application/octet-stream' } });
  check(anonJob.status === 401, `anonymous export refused when login is required (${anonJob.status})`);

  // Stripe webhook: a forged signature is rejected, a valid one marks the job paid.
  const event = JSON.stringify({
    id: 'evt_test_1', object: 'event', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_paid', object: 'checkout.session', payment_status: 'paid', amount_total: 799, metadata: { jobId }, customer_details: { email: `alice-${RUN}@example.com` } } },
  });
  const forged = await fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1,v1=deadbeef' }, body: event });
  check(forged.status === 400, `webhook with a forged signature rejected (${forged.status})`);
  const sig = new Stripe('sk_test_123').webhooks.generateTestHeaderString({ payload: event, secret: WEBHOOK_SECRET });
  const hook = await fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body: event });
  check(hook.status === 200, `signed checkout.session.completed webhook accepted (${hook.status})`);

  // Return from Stripe: the export is ready; download it.
  await page.goto(`${base}/app.html?authEmulator=1&job=${jobId}&session_id=cs_test_paid`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#ready-box:not([hidden])', { timeout: 60000 });
  check(true, 'return from Stripe shows the download box');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#dl-zip')]);
  const zip = `${out}/${await dl.suggestedFilename()}`;
  await dl.saveAs(zip);
  check(statSync(zip).size > 10000, `paid ZIP downloaded by its owner (${(statSync(zip).size / 1e6).toFixed(2)} MB)`);

  await page.click('#account-btn');
  await page.click('#menu-exports');
  await page.waitForSelector('#exports-list .exp-item .btn-primary', { timeout: 30000 });
  check((await page.textContent('#exports-list'))?.includes('Payé'), 'My exports shows the job as paid with download buttons');
  await page.screenshot({ path: `${out}/my-exports.png` });
  await page.keyboard.press('Escape');

  await page.click('#account-btn');
  await page.click('#menu-signout');
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('Se connecter'), null, { timeout: 10000 });
  check(true, 'sign out works');
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
