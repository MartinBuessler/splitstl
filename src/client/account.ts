// Account UI: sign-in dialog (Google or email link), account menu and "My exports".
import { api, ApiError, setTokenProvider, type JobView, type Me } from './api';
import { getLang, locale, t } from './i18n';
import { DEFAULT_PRICING, formatPrice, type Pricing } from '../shared/pricing';

type Fb = typeof import('./firebase');

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

let fb: Fb | null = null;
let user: { uid: string; email: string | null; displayName: string | null } | null = null;
let signInWaiters: ((ok: boolean) => void)[] = [];

export const isSignedIn = () => !!user;
const authListeners: ((signedIn: boolean) => void)[] = [];
/** Called whenever the user signs in or out. */
export function onAuthChange(f: (signedIn: boolean) => void) {
  authListeners.push(f);
}

/** Sets up accounts when the server enables them; resolves once the sign-in state is known. */
export async function initAccount(enabled: boolean): Promise<void> {
  const box = $('account');
  if (!enabled) {
    box.hidden = true;
    return;
  }
  fb = await import('./firebase');
  fb.auth.languageCode = getLang();
  setTokenProvider(() => fb!.idToken());
  box.hidden = false;
  bindUi();

  let first: () => void;
  const ready = new Promise<void>((r) => (first = r));
  fb.watchUser((u) => {
    user = u ? { uid: u.uid, email: u.email, displayName: u.displayName } : null;
    renderButton();
    authListeners.forEach((f) => f(!!user));
    if (user) {
      const waiters = signInWaiters;
      signInWaiters = [];
      waiters.forEach((w) => w(true));
      const dlg = $<HTMLDialogElement>('signin-dialog');
      if (dlg.open) dlg.close('signed-in');
    }
    first();
  });
  await ready;
  await completeEmailLinkIfAny();
  await handleBillingReturn();
}

function bindUi() {
  $('account-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    if (user) $('account-menu').hidden = !$('account-menu').hidden;
    else openSignIn(false);
  });
  document.addEventListener('click', () => ($('account-menu').hidden = true));
  $('menu-exports').addEventListener('click', () => openExports());
  document.getElementById('menu-pro')?.addEventListener('click', () => {
    $('account-menu').hidden = true;
    openProDialog();
  });
  document.getElementById('menu-manage')?.addEventListener('click', () => openPortal());
  bindProDialog();
  $('menu-signout').addEventListener('click', async () => {
    $('account-menu').hidden = true;
    await fb?.logout();
  });
  $('signin-google').addEventListener('click', async () => {
    setStatus(null);
    try {
      await fb!.signInGoogle();
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'error';
      if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') setStatus(t('signin.error', { code }), 'err');
    }
  });
  $('signin-send').addEventListener('click', async () => {
    const input = $<HTMLInputElement>('signin-email');
    const email = input.value.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      input.focus();
      setStatus(t('signin.badEmail'), 'err');
      return;
    }
    const btn = $<HTMLButtonElement>('signin-send');
    btn.disabled = true;
    try {
      await fb!.sendEmailLink(email, location.pathname);
      setStatus(t('signin.linkSent', { email }), 'ok');
    } catch (e) {
      setStatus(t('signin.error', { code: (e as { code?: string }).code ?? 'error' }), 'err');
    } finally {
      btn.disabled = false;
    }
  });
  $<HTMLDialogElement>('signin-dialog').addEventListener('close', () => {
    if (user) return;
    const waiters = signInWaiters;
    signInWaiters = [];
    waiters.forEach((w) => w(false));
  });
}

function renderButton() {
  const btn = $('account-btn');
  if (user) {
    const label = user.displayName || user.email || '';
    btn.innerHTML = `<span class="avatar">${escapeHtml((label[0] || '?').toUpperCase())}</span><span class="who-short"></span>`;
    btn.querySelector('.who-short')!.textContent = user.email ?? label;
    btn.title = user.email ?? label;
    $('account-email').textContent = user.email ?? label;
  } else {
    btn.textContent = t('account.signin');
    btn.removeAttribute('title');
    $('account-menu').hidden = true;
  }
}

function setStatus(msg: string | null, kind: 'ok' | 'err' = 'ok') {
  const el = $('signin-status');
  el.hidden = !msg;
  el.className = 'notice ' + (kind === 'ok' ? 'ok' : '');
  el.textContent = msg ?? '';
}

function openSignIn(required: boolean) {
  setStatus(null);
  $('signin-reason').textContent = t(required ? 'signin.required' : 'signin.sub');
  const dlg = $<HTMLDialogElement>('signin-dialog');
  if (!dlg.open) dlg.showModal();
}

/** Asks the user to sign in; resolves true once signed in (also from another tab), false if dismissed. */
export function requireSignIn(): Promise<boolean> {
  if (user) return Promise.resolve(true);
  openSignIn(true);
  return new Promise((resolve) => signInWaiters.push(resolve));
}

/** Completes a sign-in started from an emailed link (the link opens /app.html?finishSignIn=1…). */
async function completeEmailLinkIfAny() {
  if (!fb || !fb.isEmailLink(location.href)) return;
  let email = fb.storedEmail();
  if (!email) email = window.prompt(t('signin.confirmEmail')) || '';
  const clean = () => {
    const u = new URL(location.href);
    for (const k of ['apiKey', 'oobCode', 'mode', 'continueUrl', 'lang', 'finishSignIn', 'tenantId']) u.searchParams.delete(k);
    history.replaceState(null, '', u.pathname + (u.search ? u.search : ''));
  };
  try {
    if (!email) throw new Error('no email');
    await fb.finishEmailLink(email, location.href);
    clean();
    notice(t('signin.done'), 'ok');
  } catch (e) {
    clean();
    notice(t('signin.error', { code: (e as { code?: string }).code ?? 'link' }), 'err');
  }
}

function notice(msg: string, kind: 'ok' | 'err') {
  const el = $('notice');
  if (!el) return;
  el.hidden = false;
  el.className = 'notice ' + (kind === 'ok' ? 'ok' : '');
  el.textContent = msg;
}

// ---------------------------------------------------------------- My exports
export async function openExports() {
  $('account-menu').hidden = true;
  const dlg = $<HTMLDialogElement>('exports-dialog');
  const list = $('exports-list');
  list.innerHTML = `<p class="hint">${escapeHtml(t('exports.loading'))}</p>`;
  if (!dlg.open) dlg.showModal();
  try {
    const { jobs } = await api.myJobs();
    renderExports(jobs);
  } catch (e) {
    list.innerHTML = `<p class="notice">${escapeHtml(t('err.' + (e instanceof ApiError ? e.code : 'network')))}</p>`;
  }
}

function renderExports(jobs: JobView[]) {
  const list = $('exports-list');
  if (!jobs.length) {
    list.innerHTML = `<p class="hint">${escapeHtml(t('exports.empty'))}</p>`;
    return;
  }
  list.innerHTML = '';
  for (const j of jobs) {
    const row = document.createElement('div');
    row.className = 'exp-item';
    const date = new Date(j.createdAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
    const expired = Date.now() > j.expiresAt;
    const parts = j.summary ? t('exports.parts', { n: j.summary.parts }) : '';
    const status = expired
      ? ['', t('exports.expired')]
      : j.paid
        ? ['ok', t('exports.paid')]
        : j.status === 'done'
          ? ['warn', t('exports.unpaid')]
          : j.status === 'error'
            ? ['err', t('exports.error')]
            : ['', t('exports.processing')];
    row.innerHTML = `
      <div class="exp-main"><strong></strong><span class="hint"></span></div>
      <span class="pill ${status[0]}"><span class="dot"></span>${escapeHtml(status[1])}</span>
      <div class="exp-actions"></div>`;
    row.querySelector('strong')!.textContent = j.name;
    row.querySelector('.hint')!.textContent = [date, parts].filter(Boolean).join(' · ');
    const actions = row.querySelector('.exp-actions')!;
    if (!expired && j.paid) {
      for (const kind of ['zip', '3mf'] as const) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-sm' + (kind === 'zip' ? ' btn-primary' : '');
        b.textContent = kind.toUpperCase();
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            await api.download(j.id, kind, `${j.name}_SplitSTL.${kind}`);
          } finally {
            b.disabled = false;
          }
        });
        actions.appendChild(b);
      }
    } else if (!expired && j.status === 'done' && j.paymentMode === 'stripe') {
      const a = document.createElement('a');
      a.className = 'btn btn-sm btn-primary';
      a.href = `/app.html?job=${encodeURIComponent(j.id)}`;
      a.textContent = t('exports.pay', { price: formatPrice(j.priceCents ?? 0, locale(), j.currency) });
      actions.appendChild(a);
    }
    list.appendChild(row);
  }
}

// ---------- plan, Pro and credits ----------
let pricing: Pricing = DEFAULT_PRICING;
/** Prices from the API (for the Pro dialog). */
export function setAccountPricing(p: Pricing) {
  pricing = p;
  renderProPrices();
}
const money = (c: number) => formatPrice(c, locale(), pricing.currency);
const longDate = (t: number) => new Date(t).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });

let me: Me | null = null;
/** The signed-in account's plan and credits (null when signed out). */
export async function loadMe(force = false): Promise<Me | null> {
  if (!user) return (me = null);
  if (me && !force) return me;
  try {
    me = await api.me();
  } catch {
    me = null;
  }
  return me;
}
onAuthChange(() => (me = null));

/** One line for the account menu: plan, credits or the free first export. */
export function planLine(m: Me | null): string {
  if (!m) return '';
  const credits = m.credits?.total ? t('plan.credits', { n: m.credits.total }) : '';
  if (m.pro?.source === 'sub') {
    const plan = t(m.pro.plan === 'yearly' ? 'plan.yearly' : m.pro.plan === 'business' ? 'plan.business' : 'plan.monthly');
    const end = m.pro.periodEnd ? t(m.pro.cancelAtPeriodEnd ? 'plan.endsOn' : 'plan.renewsOn', { date: longDate(m.pro.periodEnd) }) : '';
    return [plan, credits, end, m.switchPending ? t('plan.switchPending') : ''].filter(Boolean).join(' · ');
  }
  if (m.pro) return [t('export.passUntil', { date: longDate(m.pro.periodEnd ?? Date.now()) }), credits].filter(Boolean).join(' · ');
  if (credits) return credits;
  return m.freeExportAvailable ? t('export.firstFreeHint', { n: pricing.smallMaxParts }) : '';
}

/** Account menu: plan line, "Go Pro" or "Manage my subscription". */
export async function showEntitlements() {
  const line = document.getElementById('account-pass');
  const pro = document.getElementById('menu-pro');
  const manage = document.getElementById('menu-manage');
  if (!line) return;
  const m = await loadMe(true);
  const text = planLine(m);
  line.textContent = text;
  line.hidden = !text;
  if (pro) pro.hidden = !m || !!m.pro;
  if (manage) manage.hidden = !m?.canManage;
  const admin = document.getElementById('menu-admin');
  if (admin) admin.hidden = !m?.admin;
}

// Pro dialog (present on the home page, the editor and the tool pages).
function renderProPrices() {
  const m = document.getElementById('pro-monthly-price');
  const y = document.getElementById('pro-yearly-price');
  if (m) m.textContent = t('plan.perMonth', { price: money(pricing.proMonthly) });
  if (y) y.textContent = t('plan.perYear', { price: money(pricing.proYearly) });
  const b = document.getElementById('pro-business-price');
  if (b) b.textContent = t('plan.perMonth', { price: money(pricing.businessMonthly) });
}

/** Opens the SplitSTL Pro dialog; `reason` explains which option needs Pro. */
export function openProDialog(reason?: string) {
  const dlg = document.getElementById('pro-dialog') as HTMLDialogElement | null;
  if (!dlg) {
    location.href = '/#pricing';
    return;
  }
  renderProPrices();
  $('pro-reason').textContent = reason ?? t('pro.why.default');
  $('pro-status').hidden = true;
  if (!dlg.open) dlg.showModal();
}

function bindProDialog() {
  document.getElementById('pro-monthly')?.addEventListener('click', () => subscribe('monthly'));
  document.getElementById('pro-yearly')?.addEventListener('click', () => subscribe('yearly'));
  document.getElementById('pro-business')?.addEventListener('click', () => subscribe('business'));
}

/** Starts a Pro subscription (sign-in first, waiver required), then Stripe Checkout. */
export async function subscribe(plan: 'monthly' | 'yearly' | 'business', opts: { jobId?: string; returnPath?: string; waiverChecked?: boolean } = {}) {
  const dlg = document.getElementById('pro-dialog') as HTMLDialogElement | null;
  const status = document.getElementById('pro-status');
  const say = (msg: string) => {
    if (!status) return alert(msg);
    status.hidden = false;
    status.textContent = msg;
  };
  if (!user) {
    dlg?.close();
    if (!(await requireSignIn())) return;
    const m = await loadMe(true);
    // Already Pro: only an upgrade to Business goes on (the server ends the Pro subscription, prorated).
    if (m?.pro && (plan !== 'business' || m.pro.plan === 'business')) return;
    dlg?.showModal();
  }
  const waiver = document.getElementById('pro-waiver') as HTMLInputElement | null;
  if (!(opts.waiverChecked ?? waiver?.checked)) return say(t('err.waiver_required'));
  try {
    const r = await api.proCheckout({ plan, origin: location.origin, locale: getLang(), acceptWaiver: true, returnPath: opts.returnPath ?? location.pathname, jobId: opts.jobId });
    location.href = r.url;
  } catch (e) {
    say(t('err.' + (e instanceof ApiError ? e.code : 'network')));
  }
}

/** Buys a credit pack (the waiver checkbox of the page must be ticked). */
export async function buyCredits(credits: number, waiverChecked: boolean): Promise<string | null> {
  if (!user && !(await requireSignIn())) return null;
  if (!waiverChecked) return t('err.waiver_required');
  try {
    const r = await api.creditsCheckout({ credits, origin: location.origin, locale: getLang(), acceptWaiver: true, returnPath: location.pathname });
    location.href = r.url;
    return null;
  } catch (e) {
    return t('err.' + (e instanceof ApiError ? e.code : 'network'));
  }
}

/** Stripe's customer portal: cancel, change card, invoices. */
export async function openPortal() {
  try {
    const r = await api.proPortal({ origin: location.origin, locale: getLang(), returnPath: location.pathname });
    location.href = r.url;
  } catch (e) {
    toast(t('err.' + (e instanceof ApiError ? e.code : 'network')), 'err');
  }
}

/** Back from Stripe after subscribing or buying credits (?sub_session / ?credits_session). */
async function handleBillingReturn() {
  const q = new URLSearchParams(location.search);
  const sub = q.get('sub_session'), credits = q.get('credits_session');
  if ((!sub && !credits) || !user) {
    if (q.get('canceled') && (sub || credits)) toast(t('billing.canceled'), 'info');
    return;
  }
  toast(t('billing.verifying'), 'info');
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    try {
      if (sub) await api.proConfirm(sub, q.get('job') ?? undefined);
      else await api.creditsConfirm(credits!);
      ok = true;
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'payment_pending')) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const u = new URL(location.href);
  u.searchParams.delete('sub_session');
  u.searchParams.delete('credits_session');
  history.replaceState(null, '', u.pathname + u.search);
  me = null;
  await showEntitlements();
  toast(ok ? t(sub ? 'billing.proThanks' : 'billing.creditsThanks') : t('billing.pending'), ok ? 'ok' : 'info');
}

/** Small message at the top of the page (uses the editor's notice when there is one). */
export function toast(msg: string, kind: 'ok' | 'err' | 'info' = 'ok') {
  const editor = document.getElementById('notice');
  if (editor) {
    editor.hidden = false;
    editor.className = 'notice ' + (kind === 'err' ? '' : kind);
    editor.textContent = msg;
    return;
  }
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.className = 'toast ' + kind;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout((el as HTMLElement & { _t?: number })._t);
  (el as HTMLElement & { _t?: number })._t = window.setTimeout(() => (el!.hidden = true), kind === 'info' ? 8000 : 6000);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
