// Image → 3D end to end, without the GPU (stub worker), on the local Stripe/Auth test server:
//   PORT=8790 ... IMAGE3D_PYTHON=gpu/.venv/Scripts/python.exe IMAGE3D_SCRIPT=scripts/image3d-stub.py
//   IMAGE3D_ENGINE_DIR=. COMFY_HEALTH_URL=http://127.0.0.1:9099/ node dist-server/server/index.mjs
//   node scripts/e2e-image3d.mjs
import { chromium } from 'playwright';
import Stripe from 'stripe';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:8790';
const EMU = 'http://127.0.0.1:9099';
const RUN = Date.now().toString(36);
const out = 'dist-server/e2e-image3d';
mkdirSync(out, { recursive: true });
const IMG = 'examples-src/image3d/typical_humanoid_dwarf.png';
const stripe = new Stripe('sk_test_123');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
async function webhook(object) {
  const payload = JSON.stringify({ id: 'evt_' + Math.random().toString(36).slice(2), object: 'event', type: 'checkout.session.completed', data: { object } });
  const sig = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
  return fetch(`${base}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body: payload });
}
async function signUp(email) {
  const r = await (await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=k`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }) })).json();
  return r;
}

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'fr-FR', acceptDownloads: true });
await ctx.route('https://checkout.stripe.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Stripe Checkout (mock)</h1>' }));
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
let jobId = null;
page.on('request', (r) => {
  const m = /\/api\/image3d\/jobs\/([^/]+)\/start$/.exec(r.url());
  if (m) jobId = m[1];
});

try {
  // Home page: tools link and sign-in button in the header.
  await page.goto(`${base}/?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#account:not([hidden])', { timeout: 30000 });
  check((await page.textContent('#account-btn'))?.includes('Se connecter') && (await page.locator('.topnav .nav-tools-btn[href="/tools/"]').count()) === 1, 'home header: Tools link + sign-in button');

  // Tool page, signed out: the dragon example is shown.
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('#badge')?.hidden, null, { timeout: 30000 });
  check((await page.textContent('#badge'))?.includes('dragon'), `example shown: ${await page.textContent('#badge')}`);
  check(/2,99/.test(await page.textContent('#price-line')), `price: ${await page.textContent('#price-line')}`);
  await page.setInputFiles('#file', IMG);
  check((await page.textContent('#generate')) === 'Se connecter et générer', 'signed out: "Se connecter et générer"');

  // Sign in through the email link.
  await page.click('#generate');
  await page.waitForSelector('#signin-dialog[open]');
  const email = `fig-${RUN}@example.com`;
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
  check(finish.pathname === '/tools/image-to-3d.html', `email link comes back to the tool page (${finish.pathname})`);
  const tab = await ctx.newPage();
  await tab.goto(finish.toString(), { waitUntil: 'networkidle' });
  await tab.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('fig-'), null, { timeout: 30000 });
  await tab.close();

  // Paying user: the waiver is required, then Stripe Checkout.
  await page.waitForFunction(() => document.querySelector('#account-btn')?.textContent?.includes('fig-'), null, { timeout: 30000 });
  await page.waitForSelector('#waiver-row:not([hidden])', { timeout: 10000 });
  await page.click('#generate');
  await page.waitForFunction(() => /renonciation/.test(document.querySelector('#msg')?.textContent || ''), null, { timeout: 15000 });
  check(true, 'waiver required before paying');
  await page.check('#waiver');
  await page.click('#generate');
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60000 });
  check(!!jobId, `redirected to Stripe Checkout for job ${jobId}`);

  // Stripe webhook, then the return page follows the generation.
  const uid = (await (await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=k`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ email: [email] }) })).json()).users[0].localId;
  const hook = await webhook({ id: 'cs_test_i3d', object: 'checkout.session', payment_status: 'paid', amount_total: 499, metadata: { kind: 'image3d', image3dJobId: jobId, uid }, customer_details: { email } });
  check(hook.status === 200, `image3d webhook accepted (${hook.status})`);
  await page.goto(`${base}/tools/image-to-3d.html?authEmulator=1&job=${jobId}&session_id=cs_test_i3d`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#result:not([hidden])', { timeout: 120000 });
  check(/150/.test(await page.textContent('#results')), `result: ${(await page.textContent('#results')).replace(/\s+/g, ' ')}`);
  await page.screenshot({ path: `${out}/result.png` });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#dl-stl')]);
  const file = `${out}/${dl.suggestedFilename()}`;
  await dl.saveAs(file);
  check(statSync(file).size > 1e6, `STL downloaded (${(statSync(file).size / 1e6).toFixed(1)} MB)`);
  check((await page.locator('#history-list .exp-item').count()) >= 1, 'history lists the figure');

  // Hand-off to the splitter.
  await page.goto(`${base}/app.html?authEmulator=1&image3d=${jobId}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#summary:not([hidden])', { timeout: 180000 });
  check(true, `editor opened the figure: ${await page.textContent('#sum-parts')} parts`);

  // API protections.
  const other = await signUp(`other-${RUN}@example.com`);
  const r403 = await fetch(`${base}/api/image3d/jobs/${jobId}`, { headers: { Authorization: `Bearer ${other.idToken}` } });
  check(r403.status === 403, `another account cannot read the job (${r403.status})`);
  const r401 = await fetch(`${base}/api/image3d/jobs/${jobId}/file/stl`);
  check(r401.status === 401, `anonymous download refused (${r401.status})`);
  const bad = await fetch(`${base}/api/image3d/jobs`, { method: 'POST', headers: { Authorization: `Bearer ${other.idToken}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(5000, 7) });
  check(bad.status === 400, `non-image upload refused (${bad.status})`);
  const png = readFileSync(IMG);
  const bomb = Buffer.from(png);
  bomb.writeUInt32BE(50000, 16);
  bomb.writeUInt32BE(50000, 20);
  const r400 = await fetch(`${base}/api/image3d/jobs`, { method: 'POST', headers: { Authorization: `Bearer ${other.idToken}`, 'Content-Type': 'application/octet-stream' }, body: bomb });
  check(r400.status === 400, `50 000 × 50 000 px image refused (${r400.status})`);
  const badId = await fetch(`${base}/api/image3d/jobs/..%2F..%2Fsecret`, { headers: { Authorization: `Bearer ${other.idToken}` } });
  check(badId.status === 404, `malformed job id refused (${badId.status})`);
  const headers = (await fetch(`${base}/api/health`)).headers;
  check(headers.get('x-frame-options') === 'DENY' && /default-src 'none'/.test(headers.get('content-security-policy') || '') && headers.get('x-content-type-options') === 'nosniff', 'API security headers present');

  // Subscriber: figure paid with the credits included in Pro, no Stripe.
  await webhook({ id: 'cs_test_sub_o', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'paid', amount_total: 799, subscription: 'sub_o1', customer: 'cus_o1', metadata: { kind: 'sub', plan: 'monthly', uid: (await (await fetch(`${EMU}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=k`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ email: [`other-${RUN}@example.com`] }) })).json()).users[0].localId }, customer_details: { email: `other-${RUN}@example.com` } });
  await new Promise((r) => setTimeout(r, 800));
  const created = await (await fetch(`${base}/api/image3d/jobs`, { method: 'POST', headers: { Authorization: `Bearer ${other.idToken}`, 'Content-Type': 'application/octet-stream', 'X-File-Name': 'dwarf.png' }, body: png })).json();
  const started = await (await fetch(`${base}/api/image3d/jobs/${created.id}/start`, { method: 'POST', headers: { Authorization: `Bearer ${other.idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ origin: base, locale: 'fr', acceptWaiver: false }) })).json();
  check(started.via === 'credits' && started.credits?.total === 8, `subscriber: figure paid with credits, 8 left (${JSON.stringify({ via: started.via, credits: started.credits })})`);
} catch (e) {
  failed = true;
  console.log('FAIL exception', e);
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await browser.close();
  process.exit(failed ? 1 : 0);
}
