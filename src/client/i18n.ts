import { DEFAULT_PRICING, type Pricing, priceVars } from '../shared/pricing';
import { de, en, fr, type Dict } from './strings';

export type Lang = 'fr' | 'en' | 'de';
export const LANGS: Lang[] = ['fr', 'en', 'de'];

const dicts: Record<Lang, Dict> = { fr, en, de };
const isLang = (l: unknown): l is Lang => l === 'fr' || l === 'en' || l === 'de';

/** Landing, tool and guide pages carry their language in the URL (/… = fr, /en/… = en, /de/… = de). */
export const pageLang = (document.documentElement.dataset.pageLang as Lang | undefined) || null;

function detect(): Lang {
  if (pageLang) return pageLang;
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (isLang(q)) return q;
    const s = localStorage.getItem('lang');
    if (isLang(s)) return s;
  } catch {
    /* storage may be blocked */
  }
  const nav = navigator.language?.toLowerCase() ?? '';
  return nav.startsWith('fr') ? 'fr' : nav.startsWith('de') ? 'de' : 'en';
}

let lang: Lang = detect();
const listeners: (() => void)[] = [];

export const getLang = () => lang;
export const locale = () => (lang === 'fr' ? 'fr-FR' : lang === 'de' ? 'de-DE' : 'en-US');

/** Prices any text may reference by name ({proMonthly}, {proCredits}…), see priceVars(). */
let pricing: Pricing = DEFAULT_PRICING;
let vars = priceVars(pricing, locale());

/** Uses the server's prices for every text, then refreshes the page. */
export function setPricing(p: Pricing) {
  pricing = p;
  vars = priceVars(p, locale());
}

export function setLang(l: Lang) {
  lang = l;
  vars = priceVars(pricing, locale());
  try {
    localStorage.setItem('lang', l);
  } catch {
    /* ignore */
  }
  applyI18n();
  for (const f of listeners) f();
}

export function onLangChange(f: () => void) {
  listeners.push(f);
}

/** Count parameters: when the first one present equals 1, a `<key>.one` text is used if the dictionary has one. */
const COUNTS = ['n', 'count', 'holes', 'plates'];

export function t(key: string, params: Record<string, string | number> = {}): string {
  const c = COUNTS.find((p) => p in params);
  const one = c !== undefined && Number(params[c]) === 1;
  const pick = (d: Dict) => (one ? d[key + '.one'] : undefined) ?? d[key];
  const s = pick(dicts[lang]) ?? pick(dicts.en) ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in params ? String(params[k]) : k in vars ? vars[k] : `{${k}}`));
}

/** Fills every [data-i18n] element; [data-i18n-html] allows inline markup from the dictionary. */
export function applyI18n(root: ParentNode = document) {
  document.documentElement.lang = lang;
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n!);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml!);
  });
  root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder!);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle!);
    el.setAttribute('aria-label', el.title);
  });
  root.querySelectorAll<HTMLElement>('.lang-toggle button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
}

/** Same page in another language: /… (fr), /en/…, /de/…. */
export function localizedPath(path: string, l: Lang): string {
  const bare = path.replace(/^\/(en|de)(\/|$)/, '/');
  return l === 'fr' ? bare : '/' + l + bare;
}

export function bindLangToggle() {
  document.querySelectorAll<HTMLButtonElement>('.lang-toggle button').forEach((b) =>
    b.addEventListener('click', () => {
      const l = b.dataset.lang as Lang;
      if (pageLang && l !== pageLang) {
        // Each language of a public page has its own URL for search engines.
        try {
          localStorage.setItem('lang', l);
        } catch {
          /* ignore */
        }
        location.href = localizedPath(location.pathname, l) + location.hash;
        return;
      }
      setLang(l);
    }),
  );
  if (pageLang) {
    try {
      localStorage.setItem('lang', pageLang);
    } catch {
      /* ignore */
    }
  }
}
