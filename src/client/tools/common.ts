// Shared set-up for the free tool pages: language, prices in the Pro band, file drop, downloads.
import { api, initApi, track, type Health } from '../api';
import { initAccount, isSignedIn, loadMe, onAuthChange, openProDialog, setAccountPricing, showEntitlements } from '../account';
import { applyI18n, bindLangToggle, getLang, locale, onLangChange, setPricing, t } from '../i18n';
import { DEFAULT_PRICING, formatPrice, type Pricing } from '../../shared/pricing';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Number from an input, or `fallback` when empty or invalid. */
export function num(id: string, fallback = 0): number {
  const v = parseFloat(($(id) as HTMLInputElement).value.replace(',', '.'));
  return Number.isFinite(v) ? v : fallback;
}

export function fmt(v: number, digits = 1): string {
  return v.toLocaleString(locale(), { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function money(v: number): string {
  return v.toLocaleString(locale(), { style: 'currency', currency: 'EUR' });
}

let pricing: Pricing = DEFAULT_PRICING;
let health: Health | null = null;
const healthListeners: ((h: Health) => void)[] = [];
/** Runs once the API answered (immediately if it already did). */
export function onHealth(f: (h: Health) => void) {
  if (health) f(health);
  else healthListeners.push(f);
}
export const currentPricing = () => pricing;

function renderPrices() {
  const p = (cents: number) => formatPrice(cents, locale(), pricing.currency);
  document.querySelectorAll<HTMLElement>('[data-price]').forEach((el) => {
    const k = el.dataset.price;
    el.textContent =
      k === 'export' ? p(pricing.exportSmall) : k === 'proMonthly' ? t('plan.perMonth', { price: p(pricing.proMonthly) }) : k === 'proYearly' ? t('plan.perYear', { price: p(pricing.proYearly) }) : '';
  });
}

/** Call once per tool page. `render` runs again when the language changes. */
export function initToolPage(tool: string, render?: () => void) {
  applyI18n();
  bindLangToggle();
  renderPrices();
  onLangChange(() => {
    renderPrices();
    render?.();
  });
  initApi()
    .then(async () => {
      track('visit');
      try {
        const h = await api.health();
        health = h;
        if (h.pricing) pricing = { ...DEFAULT_PRICING, ...h.pricing };
        // Texts may quote prices: fill them with the server's prices, then let the tool redraw its own texts.
        setPricing(pricing);
        applyI18n();
        renderPrices();
        render?.();
        setAccountPricing(pricing);
        onAuthChange(() => showEntitlements());
        await initAccount(!!h.authEnabled).catch(() => {});
        showEntitlements();
        for (const f of healthListeners) f(h);
      } catch {
        /* default prices */
      }
    })
    .catch(() => {});
  document.documentElement.dataset.tool = tool;
  document.querySelectorAll('[data-open-pro]').forEach((b) => b.addEventListener('click', () => openProDialog()));
}

// ---------- Pro options ----------
/** Pro options need SplitSTL Pro (free while the site is in beta). Opens the Pro dialog otherwise; true when allowed. */
export async function requirePro(feature: string): Promise<boolean> {
  if (!health || health.paymentMode !== 'stripe' || !health.authEnabled) return true;
  if (isSignedIn() && (await loadMe())?.pro) return true;
  openProDialog(t('pro.why.' + feature));
  return false;
}

/** Counts one use of a tool (anonymous) — at most once per page view. */
let used = false;
export function trackUse(tool: string) {
  if (used) return;
  used = true;
  track('tool', tool);
}

const steps = new Set<string>();
/** A step of a tool's flow (offer shown, button clicked), counted once per page view. */
export function trackStep(step: string) {
  if (steps.has(step)) return;
  steps.add(step);
  track('tool', step);
}

/** Wires a file input and a drop zone. */
export function onFile(input: HTMLInputElement, zone: HTMLElement, cb: (f: File) => void) {
  input.addEventListener('change', () => input.files?.[0] && cb(input.files[0]));
  zone.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    input.click();
  });
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('drag');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('drag');
    const f = e.dataTransfer?.files?.[0];
    if (f) cb(f);
  });
}

export function download(data: Uint8Array | ArrayBuffer | Blob, name: string, mime = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function baseName(file: string) {
  return file.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_').slice(0, 40) || 'model';
}

export function notice(el: HTMLElement, msg: string | null, kind: 'err' | 'ok' | 'info' = 'err') {
  el.hidden = !msg;
  el.className = 'notice' + (kind === 'err' ? '' : ' ' + kind);
  el.textContent = msg ?? '';
}

export { getLang, t };
