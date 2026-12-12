import { DEFAULT_PRICING, formatPrice, type Pricing } from '../shared/pricing';
import { api, initApi, track } from './api';
import { cdnUrl } from './cdn';
import { initAccount, onAuthChange, openProDialog, setAccountPricing, showEntitlements } from './account';
import { applyI18n, bindLangToggle, locale, onLangChange, setPricing, t } from './i18n';
import { autoGrid, effectiveBed, PRINTERS } from '../shared/plan';
import type { Vec3 } from '../shared/types';

let pricing: Pricing = DEFAULT_PRICING;

function renderPricing() {
  const host = document.getElementById('pricing-cards')!;
  const p = pricing;
  const money = (c: number) => formatPrice(c, locale(), p.currency);
  const save = Math.round((1 - p.proYearly / (p.proMonthly * 12)) * 100);
  const card = (o: { title: string; amount: string; per?: string; sub?: string; items: string[]; featured?: boolean; badge?: string; cta: string; plan?: string }) => `
    <article class="price-card${o.featured ? ' featured' : ''}">
      ${o.badge ? `<span class="pill accent price-badge">${o.badge}</span>` : ''}
      <h3>${o.title}</h3>
      <div class="amount">${o.amount}${o.per ? ` <small class="per">${o.per}</small>` : ''}</div>
      <div class="range">${o.sub ?? '&nbsp;'}</div>
      <ul>${o.items.map((i) => `<li>${i}</li>`).join('')}</ul>
      ${o.plan ? `<button type="button" class="btn ${o.featured ? 'btn-primary' : ''}" data-plan="${o.plan}">${o.cta}</button>` : `<a class="btn" href="/app.html">${o.cta}</a>`}
    </article>`;
  const proItems = [t('price.pro.b1'), t('price.pro.b2'), t('price.pro.b3', { n: p.proCredits }), t('price.pro.b4')];
  host.innerHTML = [
    card({ title: t('price.free.title'), amount: t('price.free.amount'), items: [t('price.free.b1'), t('price.free.b2', { n: p.smallMaxParts }), t('price.free.b4'), t('price.free.b3')], cta: t('price.cta') }),
    card({
      title: t('price.unit.title'),
      amount: money(p.exportSmall),
      sub: t('price.unit.sub'),
      items: [t('price.export.b1'), t('price.export.b2'), t('price.export.b3', { days: p.reexportDays })],
      cta: t('price.cta'),
    }),
    card({ title: t('plan.monthly'), amount: money(p.proMonthly), per: t('plan.month'), sub: t('price.pro.noCommit'), items: proItems, featured: true, badge: t('price.pro.popular'), cta: t('price.pro.cta'), plan: 'monthly' }),
    card({
      title: t('plan.yearly'),
      amount: money(p.proYearly),
      per: t('plan.year'),
      sub: t('price.pro.yearSub', { price: money(Math.round(p.proYearly / 12)) }),
      items: proItems,
      badge: save > 0 ? t('price.pro.save', { n: save }) : undefined,
      cta: t('price.pro.cta'),
      plan: 'yearly',
    }),
  ].join('');
  host.querySelectorAll<HTMLButtonElement>('[data-plan]').forEach((b) => b.addEventListener('click', () => openProDialog()));
  // SplitSTL Business: print farms and sellers.
  const biz = document.getElementById('pricing-business');
  if (biz) {
    const items = [t('price.biz.b1', { n: p.businessCredits }), t('price.biz.b2'), t('price.biz.b3'), t('price.biz.b4')];
    biz.innerHTML = `
    <article class="biz-band">
      <div class="biz-head"><span class="pill">${t('price.biz.kicker')}</span><h3>${t('plan.business')}</h3><p>${t('price.biz.sub')}</p></div>
      <ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>
      <div class="biz-cta">
        <div class="amount">${money(p.businessMonthly)} <small class="per">${t('plan.month')}</small></div>
        <button type="button" class="btn btn-primary" data-business>${t('price.biz.cta')}</button>
        <small>${t('price.pro.noCommit')}</small>
      </div>
    </article>
    <p class="biz-note">${t('price.biz.note')}</p>`;
    biz.querySelector('[data-business]')!.addEventListener('click', () => openProDialog(t('pro.why.business')));
  }
  const credits = document.getElementById('pricing-credits');
  if (credits)
    credits.innerHTML = t('price.credits', {
      cost: p.figureCredits.standard,
      packs: p.packs.map((x) => `<b>${t('plan.pack', { n: x.credits, price: money(x.cents) })}</b>`).join(' · '),
    });
  const foot = document.getElementById('pricing-fairuse');
  if (foot) foot.textContent = t('price.fairuse', { n: p.fairUse });
}

function refreshTexts() {
  setPricing(pricing);
  applyI18n();
  renderPricing();
  updateFit();
}

/** Hero calculator: parts needed for a model size on a printer (same grid as the editor, 5 mm margin). */
function initFit() {
  const sel = document.getElementById('fit-printer') as HTMLSelectElement | null;
  if (!sel) return;
  sel.innerHTML = PRINTERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  let printer = 'bambu-a1mini';
  try {
    // The visitor's last printer in the editor, if any.
    const saved = JSON.parse(localStorage.getItem('splitstl.settings.v1') || 'null');
    if (saved?.printer && PRINTERS.some((p) => p.id === saved.printer)) printer = saved.printer;
  } catch {
    /* storage blocked */
  }
  sel.value = printer;
  for (const id of ['fit-w', 'fit-d', 'fit-h']) document.getElementById(id)!.addEventListener('input', updateFit);
  sel.addEventListener('change', updateFit);
}

function updateFit() {
  const sel = document.getElementById('fit-printer') as HTMLSelectElement | null;
  const p = PRINTERS.find((x) => x.id === sel?.value);
  if (!sel || !p) return;
  const cm = (id: string) => Math.max(0.1, Number((document.getElementById(id) as HTMLInputElement).value.replace(',', '.')) || 0.1);
  const size = [cm('fit-w') * 10, cm('fit-d') * 10, cm('fit-h') * 10] as Vec3;
  const n = autoGrid(size, effectiveBed(p.bed, 5), true).reduce((a, b) => a * b, 1);
  document.getElementById('fit-n')!.textContent = n <= 1 ? t('home.fit.one') : t('home.fit.result', { n });
  document.getElementById('fit-on')!.textContent = n <= 1 ? t('home.fit.oneOn', { printer: p.name }) : t('home.fit.on', { printer: p.name, bed: p.bed.join(' × ') });
  (document.getElementById('fit-go') as HTMLAnchorElement).href = `/app.html?printer=${p.id}`;
}

/** Figure videos: play only on screen, and not at all for visitors who prefer reduced motion. */
function initFigures() {
  const videos = [...document.querySelectorAll<HTMLVideoElement>('.m-fig video')];
  // The files come from the backend PC when it answers, else from the site (src/client/cdn.ts); the poster shows meanwhile.
  for (const v of videos) {
    const source = v.querySelector<HTMLSourceElement>('source[data-src]');
    if (!source) continue;
    const local = source.dataset.src!;
    void cdnUrl(local).then((url) => {
      if (url !== new URL(local, location.href).href) {
        source.addEventListener('error', () => {
          source.src = local;
          v.load();
        }, { once: true });
      }
      source.src = url;
      v.load();
    });
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const v of videos) {
      v.removeAttribute('autoplay');
      v.pause();
      v.controls = true;
    }
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target as HTMLVideoElement;
      if (e.isIntersecting) v.play().catch(() => {});
      else v.pause();
    }
  });
  videos.forEach((v) => io.observe(v));
}

/** Split cards: switch each model between its grid and its natural-joint split. */
function initSplitToggles() {
  for (const card of document.querySelectorAll<HTMLElement>('.h-split-card')) {
    const buttons = [...card.querySelectorAll<HTMLButtonElement>('.h-seg button')];
    for (const b of buttons) {
      b.addEventListener('click', () => {
        card.dataset.show = b.dataset.show;
        for (const o of buttons) o.setAttribute('aria-pressed', String(o === b));
      });
    }
  }
}

async function main() {
  initFit();
  initSplitToggles();
  applyI18n();
  bindLangToggle();
  onLangChange(refreshTexts);
  refreshTexts();
  initFigures();
  await initApi();
  track('visit');
  try {
    const h = await api.health();
    pricing = { ...DEFAULT_PRICING, ...(h.pricing ?? {}) };
    setAccountPricing(pricing);
    refreshTexts();
    onAuthChange(() => showEntitlements());
    initAccount(!!h.authEnabled).then(() => showEntitlements()).catch(() => {});
  } catch {
    /* default prices */
  }
}

main();
