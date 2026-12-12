import { defineConfig, type Plugin } from 'vite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { de, en, fr } from './src/client/strings';
import { DEFAULT_PRICING, formatPrice, priceVars } from './src/shared/pricing';
import { FOOTER, GH_LINK, ICON, MOBILE_LINKS, SOURCE_URL, WORDMARK } from './scripts/partials.mjs';
import { mobileMenu, museumTools, toolIcon, toolsMenu, TOOLS } from './scripts/tool-catalog.mjs';
import { PRINTERS } from './src/shared/plan';

const root = fileURLToPath(new URL('.', import.meta.url));
// Public address of the website; set SITE_URL=https://your-domain when building for a custom domain.
const SITE_URL = (process.env.SITE_URL || 'https://splitstl.com').replace(/\/+$/, '');

type Lang = 'fr' | 'en' | 'de';
const DICTS: Record<Lang, Record<string, string>> = { fr, en, de };
const LOCALES: Record<Lang, string> = { fr: 'fr-FR', en: 'en-US', de: 'de-DE' };
/** Language prefix in URLs: French at the root, /en/ and /de/ for the others. */
const prefix = (lang: Lang) => (lang === 'fr' ? '' : lang + '/');

/** Free tool pages, prerendered in FR (/tools/…), EN (/en/tools/…) and DE (/de/tools/…). */
const TODAY = new Date().toISOString().slice(0, 10);
const TOOL_PAGES = ["index","image-to-3d","gift-figurine","text-to-3d","photo-scan","photo-relief","stl-viewer","stl-converter","split-stl-by-color","lithophane-maker","gridfinity-generator","logo-to-3d","parametric-parts","resin-hollowing","3d-text-generator","tolerance-test","print-quote","3d-print-calculators","stl-surface-texture","add-text-to-stl","3d-qr-code-generator","gcode-viewer","openscad-customizer"].filter((n) =>
  existsSync(join(root, 'tools', n + '.html')),
);

/** Guides, printer pages and the about page: one source file per language, written by scripts/content-pages.mjs. */
interface ContentPage {
  file: string;
  url: string;
  lang: Lang;
  priority: string;
}
const CONTENT: ContentPage[] = existsSync(join(root, 'content-pages.json')) ? JSON.parse(readFileSync(join(root, 'content-pages.json'), 'utf8')) : [];

/** Facts about the home page figures, written by the scripts in scripts/museum/ next to the media. */
function museumSnippet(kind: string): string {
  const read = (n: string) => (existsSync(join(root, 'public/museum', n)) ? JSON.parse(readFileSync(join(root, 'public/museum', n), 'utf8')) : null);
  if (kind === 'RECON-SOURCE') return read('recon-metrics.json')?.sourceHtml ?? '';
  if (kind === 'SCAN-METRICS') {
    const p = join(root, 'public/scan/scan-metrics.json');
    const m = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
    if (!m) return '';
    const rows: [string, string][] = [
      ['hm.sm.photos', `${m.aligned} / ${m.photos}`],
      ['hm.sm.size', `${m.widthMm} × ${m.depthMm} × ${m.heightMm} mm`],
      ['hm.sm.solid', m.watertight ? '✓' : '–'],
      ['hm.sm.faces', String(m.faces).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f')],
      ['hm.sm.time', `${Math.round(m.seconds)} s`],
    ];
    return `<table class="m-table m-table-sm"><caption data-i18n="hm.sm.h">Mesuré sur ce scan</caption><tbody>${rows.map(([k, v]) => `<tr><td data-i18n="${k}"></td><td>${v}</td></tr>`).join('')}</tbody></table>`;
  }
  const m = read('recon-metrics.json');
  if (!m?.rows?.length) return '';
  return `<table class="m-table m-table-sm"><caption data-i18n="mh.s1.m.h">Mesuré par rapport au scan du musée</caption><thead><tr><th data-i18n="mh.s1.m.metric">Mesure</th><th data-i18n="mh.s1.m.value">Valeur</th></tr></thead><tbody>${m.rows
    .map((r: { key: string; value: string }) => `<tr><td data-i18n="${r.key}"></td><td>${r.value}</td></tr>`)
    .join('')}</tbody></table><p class="m-note" data-i18n="mh.m.note"></p>`;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unresolved = new Set<string>();

/**
 * Fills every [data-i18n] text, [data-i18n-html] markup, [data-i18n-content] attribute and [data-price] value
 * from a dictionary, with prices from DEFAULT_PRICING. A text whose placeholders can only be filled by the page's
 * script ({n}, {date}…) is left as it was, so raw placeholders never reach search engines.
 */
function translate(html: string, lang: Lang, rewriteLinks: boolean): string {
  const dict = DICTS[lang];
  const vars = priceVars(DEFAULT_PRICING, LOCALES[lang]);
  const fill = (key: string): string | null => {
    const out = dict[key].replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    if (/\{\w+\}/.test(out)) {
      unresolved.add(key);
      return null;
    }
    return out;
  };
  let out = html.replace(/(<([a-z0-9]+)\b[^>]*?\sdata-i18n="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g, (m, open, _tag, key, _inner, close) => {
    const v = key in dict ? fill(key) : null;
    return v === null ? m : open + escapeHtml(v) + close;
  });
  out = out.replace(/(<([a-z0-9]+)\b[^>]*?\sdata-i18n-html="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/g, (m, open, _tag, key, _inner, close) => {
    const v = key in dict ? fill(key) : null;
    return v === null ? m : open + v + close;
  });
  out = out.replace(/(<meta\b[^>]*?\sdata-i18n-content="([^"]+)"[^>]*?\scontent=")([^"]*)(")/g, (m, head, key, _old, tail) => {
    const v = key in dict ? fill(key) : null;
    return v === null ? m : head + escapeHtml(v) + tail;
  });
  out = out.replace(/data-i18n-placeholder="([^"]+)"/g, (m, key) => (key in dict ? `${m} placeholder="${escapeHtml(dict[key])}"` : m));
  const money = (c: number) => formatPrice(c, LOCALES[lang], DEFAULT_PRICING.currency);
  const priceText: Record<string, string> = {
    export: money(DEFAULT_PRICING.exportSmall),
    proMonthly: dict['plan.perMonth'].replace('{price}', money(DEFAULT_PRICING.proMonthly)),
    proYearly: dict['plan.perYear'].replace('{price}', money(DEFAULT_PRICING.proYearly)),
  };
  out = out.replace(/(<([a-z0-9]+)\b[^>]*?\sdata-price="(\w+)"[^>]*>)([\s\S]*?)(<\/\2>)/g, (m, open, _tag, k, _inner, close) =>
    k in priceText ? open + escapeHtml(priceText[k]) + close : m,
  );
  out = out.replace(/<html lang="[a-z]+" data-page-lang="[a-z]+">/, `<html lang="${lang}" data-page-lang="${lang}">`);
  if (rewriteLinks && lang !== 'fr') {
    out = out
      .replace(`<link rel="canonical" href="${SITE_URL}/`, `<link rel="canonical" href="${SITE_URL}/${lang}/`)
      .replace(`<meta property="og:url" content="${SITE_URL}/`, `<meta property="og:url" content="${SITE_URL}/${lang}/`)
      .replace('/og/home-fr.jpg', `/og/home-${lang}.jpg`)
      .replace(/href="\/"/g, `href="/${lang}/"`)
      .replace(/href="\/#/g, `href="/${lang}/#`)
      .replace(/href="\/(tools|guides|printers)\//g, `href="/${lang}/$1/`)
      .replace(/href="\/about\.html/g, `href="/${lang}/about.html`)
      .replace(/href="\/research\.html/g, `href="/${lang}/research.html`);
  }
  return out;
}

const ld = (graph: unknown) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...(graph as object) }).replace(/</g, '\\u003c')}</script>`;
const fillVars = (s: string, lang: Lang) => {
  const vars = priceVars(DEFAULT_PRICING, LOCALES[lang]);
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
};

/** The offers, as structured data: free, pay per use, Pro monthly and yearly. */
function offers(lang: Lang) {
  const p = DEFAULT_PRICING;
  const eur = (c: number) => (c / 100).toFixed(2);
  return [
    { '@type': 'Offer', name: 'Free', price: '0', priceCurrency: 'EUR' },
    { '@type': 'Offer', name: lang === 'fr' ? 'À l’unité' : lang === 'de' ? 'Einzeln' : 'Pay per use', price: eur(p.exportSmall), priceCurrency: 'EUR' },
    { '@type': 'Offer', name: 'SplitSTL Pro', price: eur(p.proMonthly), priceCurrency: 'EUR', priceSpecification: { '@type': 'UnitPriceSpecification', price: eur(p.proMonthly), priceCurrency: 'EUR', billingDuration: 'P1M' } },
    { '@type': 'Offer', name: 'SplitSTL Pro', price: eur(p.proYearly), priceCurrency: 'EUR', priceSpecification: { '@type': 'UnitPriceSpecification', price: eur(p.proYearly), priceCurrency: 'EUR', billingDuration: 'P1Y' } },
  ];
}

/** JSON-LD for a tool page in one language: the app, its breadcrumb and its FAQ. */
function toolLd(p: string, path: string, kind: string, lang: Lang): string {
  const dict = DICTS[lang];
  const url = `${SITE_URL}/${prefix(lang)}${path}`;
  const home = `${SITE_URL}/${prefix(lang)}`;
  const graph: Record<string, unknown>[] = [
    {
      '@type': kind === 'hub' ? 'CollectionPage' : 'WebApplication',
      name: dict[p + '.h1'],
      description: fillVars(dict[p + '.desc'], lang),
      url,
      inLanguage: lang,
      ...(kind === 'hub'
        ? {}
        : {
            applicationCategory: 'DesignApplication',
            operatingSystem: 'Web browser',
            isAccessibleForFree: kind !== 'paid',
            offers: kind === 'free' ? { '@type': 'Offer', price: '0', priceCurrency: 'EUR' } : offers(lang),
          }),
      publisher: { '@type': 'Organization', name: 'SplitSTL', url: home },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'SplitSTL', item: home },
        { '@type': 'ListItem', position: 2, name: dict['tools.crumb'], item: `${home}tools/` },
        ...(kind === 'hub' ? [] : [{ '@type': 'ListItem', position: 3, name: dict[p + '.short'], item: url }]),
      ],
    },
  ];
  if (dict[p + '.q1'])
    graph.push({
      '@type': 'FAQPage',
      mainEntity: [1, 2, 3, 4, 5, 6, 7, 8]
        .filter((i) => dict[`${p}.q${i}`])
        .map((i) => ({ '@type': 'Question', name: dict[`${p}.q${i}`], acceptedAnswer: { '@type': 'Answer', text: fillVars(dict[`${p}.a${i}`], lang) } })),
    });
  return ld({ '@graph': graph });
}

/** Home page: the web app with its offers, and the FAQ. */
function homeLd(lang: Lang): string {
  const dict = DICTS[lang];
  const keys = Array.from({ length: 12 }, (_, i) => `hm.faq.%${i + 1}`);
  const items = keys
    .filter((k) => dict[k.replace('%', 'q')] && dict[k.replace('%', 'a')])
    .map((k) => ({ '@type': 'Question', name: dict[k.replace('%', 'q')], acceptedAnswer: { '@type': 'Answer', text: fillVars(dict[k.replace('%', 'a')], lang) } }));
  return ld({
    '@graph': [
      {
        '@type': 'WebApplication',
        name: 'SplitSTL',
        url: `${SITE_URL}/${prefix(lang)}`,
        inLanguage: lang,
        applicationCategory: 'DesignApplication',
        operatingSystem: 'Web browser',
        description: dict['meta.description'],
        offers: offers(lang),
        publisher: { '@type': 'Organization', name: 'SplitSTL', url: `${SITE_URL}/` },
      },
      { '@type': 'FAQPage', mainEntity: items },
      {
        '@type': 'SoftwareSourceCode',
        name: 'SplitSTL',
        codeRepository: SOURCE_URL,
        license: 'https://www.gnu.org/licenses/agpl-3.0.html',
        programmingLanguage: ['TypeScript', 'Python'],
        author: { '@type': 'Person', name: 'Martin Buessler' },
        targetProduct: { '@type': 'WebApplication', name: 'SplitSTL', url: `${SITE_URL}/` },
      },
    ],
  });
}

const fillLd = (html: string, lang: Lang) =>
  html.replace(/<!--LD:(\w+):([^:]+):(\w+)-->/, (_m, p, path, kind) => toolLd(p, path, kind, lang)).replace('<!--LD:home-->', homeLd(lang));

function siteUrl(): Plugin {
  let outDir = 'dist';
  return {
    name: 'site-url',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      // Static, fully translated pages for search engines: French at the root, /en/ and /de/ copies.
      const prerender = (rel: string) => {
        const file = join(outDir, rel);
        if (!existsSync(file)) return;
        const html = readFileSync(file, 'utf8');
        for (const lang of ['fr', 'en', 'de'] as Lang[]) {
          const target = join(outDir, prefix(lang), rel);
          mkdirSync(join(target, '..'), { recursive: true });
          writeFileSync(target, fillLd(translate(html, lang, true), lang));
        }
      };
      prerender('index.html');
      for (const name of TOOL_PAGES) prerender(join('tools', name + '.html'));
      // Content pages already carry their language and links; only the shared header and footer need texts.
      for (const c of CONTENT) {
        const file = join(outDir, c.file);
        if (existsSync(file)) writeFileSync(file, translate(readFileSync(file, 'utf8'), c.lang, false));
      }
      if (unresolved.size) console.log(`prerender: texts left to the page script (placeholders): ${[...unresolved].sort().join(', ')}`);
    },
    // Hand-written pages (home, editor) get the shared tools menu, phone menu, footer and tool icons.
    transformIndexHtml: (html) =>
      html
        .replaceAll('__SITE_URL__', SITE_URL)
        .replace('<!--TOOLS-MENU-->', toolsMenu)
        .replace('<!--MOBILE-MENU-->', () => mobileMenu(MOBILE_LINKS))
        .replace('<!--BRAND-->', () => ICON + WORDMARK)
        .replace('<!--GH-LINK-->', () => GH_LINK)
        .replace('<!--MUSEUM-TOOLS-->', museumTools)
        .replace('<!--PRINTER-COUNT-->', String(PRINTERS.filter((p) => p.id !== 'custom').length))
        .replace('<!--TOOL-COUNT-->', String(Object.keys(TOOLS).length))
        .replace(/<!--(RECON-METRICS|RECON-SOURCE|SCAN-METRICS)-->/g, (_m, k: string) => museumSnippet(k))
        .replace('<!--FOOTER-->', () => FOOTER)
        .replaceAll('<!--BIZ-ICON-->', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V9l9-6 9 6v12M9 21v-6h6v6M3 21h18" /></svg>')
        .replace(/<!--TOOL-ICON:(\w+)-->/g, (_m, id: string) => toolIcon(id)),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\nDisallow: /legal.html\nDisallow: /admin.html\nDisallow: /app.html\n# Large files (models, engines, GIF downloads, example meshes): page assets only, not for crawling.\nDisallow: /models/\nDisallow: /openscad/\nDisallow: /kiri/\nDisallow: /samples/\nDisallow: /*.gif$\nDisallow: /*.stl.gz$\nDisallow: /*.wasm$\n\nSitemap: ${SITE_URL}/sitemap.xml\n` });
      // Every page exists in fr (root), en (/en/) and de (/de/): each <url> lists its language variants (hreflang).
      const langs: Lang[] = ['fr', 'en', 'de'];
      const href = (base: string, l: Lang) => `${SITE_URL}/${prefix(l)}${base}`;
      const url = (base: string, lang: Lang, priority: string, freq = 'monthly') =>
        `  <url><loc>${href(base, lang)}</loc>` +
        langs.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${href(base, l)}"/>`).join('') +
        `<xhtml:link rel="alternate" hreflang="x-default" href="${href(base, 'en')}"/>` +
        `<lastmod>${TODAY}</lastmod><changefreq>${freq}</changefreq><priority>${priority}</priority></url>\n`;
      const baseOf = (u: string) => u.replace(/^(en|de)\//, '');
      this.emitFile({
        type: 'asset',
        fileName: 'sitemap.xml',
        source:
          '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
          langs.map((l) => url('', l, '1.0', 'weekly')).join('') +
          TOOL_PAGES.flatMap((n) => {
            const p = n === 'index' ? 'tools/' : `tools/${n}.html`;
            const pr = ['index', 'image-to-3d', 'gift-figurine', 'photo-relief'].includes(n) ? '0.9' : '0.7';
            return langs.map((l) => url(p, l, pr));
          }).join('') +
          CONTENT.map((c) => url(baseOf(c.url), c.lang as Lang, c.priority)).join('') +
          '</urlset>\n',
      });
    },
  };
}

export default defineConfig({
  plugins: [siteUrl()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        index: root + 'index.html',
        app: root + 'app.html',
        legal: root + 'legal.html',
        admin: root + 'admin.html',
        ...Object.fromEntries(TOOL_PAGES.map((n) => ['tools-' + n, root + 'tools/' + n + '.html'])),
        ...Object.fromEntries(CONTENT.map((c) => ['content-' + c.file.replace(/[\\/.]/g, '-'), root + c.file])),
      },
    },
  },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['manifold-3d'] },
  server: { proxy: { '/api': 'http://localhost:8787' } },
  preview: { proxy: { '/api': 'http://localhost:8787' } },
});
