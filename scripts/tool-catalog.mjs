// Every SplitSTL tool, by category: one list for the header menu, the footer, the tools hub, the home page and the
// "same family" cards of each tool page. Names and card texts are the `<key>.short` / `<key>.card` strings.
//   tag:   free = everything free, freePro = free with Pro options, credits = paid GPU generation, pro = Pro only
//   where: browser = runs in the browser (no upload), gpu = on our GPU, server = on our server (CPU)
//   img:   4:3 picture in public/thumbs/ (scripts/make-thumbs.py), or null for an icon card
//   icon:  SVG path(s) for the menu and icon cards (24 × 24, stroke)

export const TOOLS = {
  split: { href: '/app.html', key: 'th.split', tag: 'freePro', where: 'browser', img: 'split', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  natural: { href: '/app.html?mode=natural', key: 'th.natural', tag: 'pro', where: 'browser', img: 'natural', icon: 'M6 4h5v6H6zM13 8h5v5h-5zM6 14h5v6H6zM11 7h2M8.5 10v4' },
  repair: { href: '/app.html', key: 'th.repair', tag: 'freePro', where: 'gpu', img: null, icon: 'M14.7 6.3a4 4 0 0 0-5.4 5.2L3 17.8 6.2 21l6.3-6.3a4 4 0 0 0 5.2-5.4l-2.5 2.5-2.5-.5-.5-2.5z' },
  hollow: { href: '/tools/resin-hollowing.html', key: 'trh', tag: 'freePro', where: 'server', img: 'hollow', isNew: true, icon: 'M12 3c4 0 7 3.5 7 8.5S16 21 12 21s-7-4.5-7-9.5S8 3 12 3zM12 7c2 0 3.5 2 3.5 4.8S14 17 12 17s-3.5-2.4-3.5-5.2S10 7 12 7zM12 17v4' },
  converter: { href: '/tools/stl-converter.html', key: 'tc', tag: 'freePro', where: 'browser', img: null, icon: 'M4 7h13l-3-3M20 17H7l3 3' },
  colorsplit: { href: '/tools/split-stl-by-color.html', key: 'tcs', tag: 'free', where: 'browser', img: 'colorsplit', isNew: true, icon: 'M12 3l9 16H3zM7.5 11h9L12 19z' },
  viewer: { href: '/tools/stl-viewer.html', key: 'tv', tag: 'free', where: 'browser', img: 'viewer', icon: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z' },
  image3d: { href: '/tools/image-to-3d.html', key: 'ti', tag: 'credits', where: 'gpu', img: 'image3d', icon: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01' },
  gift: { href: '/tools/gift-figurine.html', key: 'tg', tag: 'credits', where: 'gpu', img: 'gift', icon: 'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7S10 3 7.5 4 9 7 12 7zM12 7s2-4 4.5-3S15 7 12 7z' },
  text3d: { href: '/tools/text-to-3d.html', key: 'tx', tag: 'credits', where: 'gpu', img: 'text3d', icon: 'M4 6V4h16v2M12 4v16M9 20h6' },
  scan: { href: '/tools/photo-scan.html', key: 'tsc', tag: 'credits', where: 'gpu', img: 'scan', isNew: true, icon: 'M3 8h4l2-3h6l2 3h4v12H3zM12 10l3.5 1.8v3.9L12 17.5l-3.5-1.8v-3.9zM8.5 11.8l3.5 1.8 3.5-1.8M12 13.6v3.9' },
  relief: { href: '/tools/photo-relief.html', key: 'tr', tag: 'free', where: 'browser', img: 'relief', icon: 'M3 18c3-6 5-9 9-9s6 3 9 9M3 18h18M12 9V5' },
  gridfinity: { href: '/tools/gridfinity-generator.html', key: 'tgf', tag: 'free', where: 'browser', img: 'gridfinity', isNew: true, icon: 'M3 8h18v12H3zM3 8l2-4h14l2 4M9 8v12M15 8v12' },
  logo: { href: '/tools/logo-to-3d.html', key: 'tlg', tag: 'free', where: 'browser', img: 'logo', isNew: true, icon: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z' },
  parts: { href: '/tools/parametric-parts.html', key: 'tpp', tag: 'freePro', where: 'server', img: 'parts', isNew: true, icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1' },
  lithophane: { href: '/tools/lithophane-maker.html', key: 'tl', tag: 'free', where: 'browser', img: 'lithophane', icon: 'M9 21h6M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3z' },
  text: { href: '/tools/3d-text-generator.html', key: 'tt', tag: 'free', where: 'browser', img: 'text', icon: 'M3 8h18v8H3zM7 10.5v3M9.5 10.5h-5M13 10.5v3M15.5 10.5h-5M18 10.5v3' },
  tolerance: { href: '/tools/tolerance-test.html', key: 'tf', tag: 'free', where: 'browser', img: 'tolerance', icon: 'M3 9h18v6H3zM7 12h.01M11 12h.01M15 12h.01M19 12h.01' },
  quote: { href: '/tools/print-quote.html', key: 'tq', tag: 'free', where: 'browser', img: 'quote', isNew: true, icon: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h3' },
  calculators: { href: '/tools/3d-print-calculators.html', key: 'tk', tag: 'free', where: 'browser', img: null, icon: 'M5 2h14v20H5zM8 6h8v3H8zM8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01' },
  texture: { href: '/tools/stl-surface-texture.html', key: 'tsx', tag: 'free', where: 'browser', img: 'texture', isNew: true, icon: 'M4 4h16v16H4zM4 12l8-8M4 20 20 4M12 20l8-8M12 4l8 8M4 4l16 16M4 12l8 8' },
  surfacetext: { href: '/tools/add-text-to-stl.html', key: 'tse', tag: 'free', where: 'browser', img: 'surfacetext', isNew: true, icon: 'M4 14c3-5 13-5 16 0v6H4zM8 4h8M12 4v7' },
  qrcode: { href: '/tools/3d-qr-code-generator.html', key: 'tqr', tag: 'free', where: 'browser', img: 'qrcode', isNew: true, icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 20h2' },
  gcode: { href: '/tools/gcode-viewer.html', key: 'tgc', tag: 'free', where: 'browser', img: 'gcode', isNew: true, icon: 'M3 20h18M5 16h14M7 12h10M9 8h6M11 4h2' },
  openscad: { href: '/tools/openscad-customizer.html', key: 'tos', tag: 'free', where: 'browser', img: 'openscad', isNew: true, icon: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16' },
};

// Museum edition (11 Oct 2026): digitize → inspect and repair → reproduce → exhibit and share.
export const CATEGORIES = [
  { id: 'digitize', tools: ['scan', 'image3d', 'relief', 'lithophane', 'text3d'] },
  { id: 'conserve', tools: ['viewer', 'repair', 'converter', 'colorsplit', 'hollow', 'texture'] },
  { id: 'reproduce', tools: ['split', 'natural', 'tolerance', 'quote', 'calculators', 'gcode', 'openscad'] },
  { id: 'exhibit', tools: ['parts', 'text', 'logo', 'gridfinity', 'gift', 'surfacetext', 'qrcode'] },
];

export const TAG_KEY = { free: 'tools.free', freePro: 'tools.freePro', credits: 'tools.creditsTag', pro: 'tools.proTag' };

const BIZ_ICON = 'M3 21V9l9-6 9 6v12M9 21v-6h6v6M3 21h18';
const svg = (d) =>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" /></svg>`;
export const toolIcon = (id) => svg(TOOLS[id].icon);
const WHERE = { browser: 'M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01', gpu: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4', server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01' };
/** Icon for where a tool runs (browser, gpu, server). */
export const whereIcon = (w) => svg(WHERE[w]);
export const categoryOf = (id) => CATEGORIES.find((c) => c.tools.includes(id));
/** The tool whose page is `tools/<file>`. */
export const toolOfFile = (file) => Object.keys(TOOLS).find((id) => TOOLS[id].href === `/tools/${file}`);

/** Small picture or icon for a tool card. */
export const toolMedia = (id, cls = 'tc-media') => {
  const t = TOOLS[id];
  return t.img
    ? `<span class="${cls}"><img src="/thumbs/${t.img}.webp" width="640" height="480" loading="lazy" alt="" /></span>`
    : `<span class="${cls} tc-icon">${svg(t.icon)}</span>`;
};

/** A tool card with picture, tags, name and one-line text (hub, tool pages). */
export const toolCard = (id) => {
  const t = TOOLS[id];
  const tags = `<span class="tc-tags"><span class="tag ${t.tag === 'free' ? '' : t.tag}" data-i18n="${TAG_KEY[t.tag]}"></span>${t.isNew ? '<span class="tag new" data-i18n="tools.new"></span>' : ''}</span>`;
  return `<a class="tool-card tc" href="${t.href}">${toolMedia(id)}<span class="tc-body">${tags}<strong data-i18n="${t.key}.short"></strong><span class="tc-text" data-i18n="${t.key}.card"></span></span></a>`;
};

/** Desktop "Tools" menu: four columns by category, opened on hover or keyboard focus. */
export const toolsMenu = () => `<div class="nav-tools">
          <a href="/tools/" class="nav-tools-btn" data-i18n="nav.tools">Outils</a>
          <div class="nav-panel">
            <div class="nav-cols">${CATEGORIES.map(
              (c) => `
              <div class="nav-col"><span class="nav-cat" data-i18n="cat.${c.id}.t"></span>${c.tools
                .map((id) => {
                  const t = TOOLS[id];
                  return `<a href="${t.href}">${svg(t.icon)}<span data-i18n="${t.key}.short"></span>${t.isNew ? '<em class="nav-new" data-i18n="tools.new"></em>' : ''}</a>`;
                })
                .join('')}${c.id === 'exhibit' ? `<a class="nav-biz" href="/#business">${svg(BIZ_ICON)}<span data-i18n="menu.business"></span></a>` : ''}</div>`,
            ).join('')}
            </div>
            <div class="nav-panel-foot"><a href="/tools/" data-i18n="menu.all"></a><a href="/research.html" data-i18n="footer.research"></a><a href="/#pricing" data-i18n="menu.pricing"></a></div>
          </div>
        </div>`;

/** Phone menu (the top links are hidden under 860 px): a disclosure with the main links and every tool. */
export const mobileMenu = (links) => `<details class="nav-mobile">
        <summary aria-label="Menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg></summary>
        <div class="nav-sheet">
          <div class="nav-sheet-main">${links.map(([href, key]) => `<a href="${href}" data-i18n="${key}"></a>`).join('')}</div>${CATEGORIES.map(
            (c) => `
          <div class="nav-sheet-cat"><span class="nav-cat" data-i18n="cat.${c.id}.t"></span>${c.tools.map((id) => `<a href="${TOOLS[id].href}" data-i18n="${TOOLS[id].key}.short"></a>`).join('')}</div>`,
          ).join('')}
        </div>
      </details>`;

/** Footer columns: the four categories, then the site links. */
export const footerTools = () =>
  CATEGORIES.map(
    (c) => `<div class="footer-col"><span class="footer-h" data-i18n="cat.${c.id}.t"></span>${c.tools.map((id) => `<a href="${TOOLS[id].href}" data-i18n="${TOOLS[id].key}.short"></a>`).join('')}</div>`,
  ).join('');

/** Home page toolbox: one column per category, with the category's text and its tools as compact rows. */
export const museumTools = () =>
  `<div class="m-tools">${CATEGORIES.map(
    (c, i) => `<div class="m-tools-col"><span class="m-tools-n">${String.fromCharCode(65 + i)}</span><h3 data-i18n="cat.${c.id}.t"></h3><p data-i18n="cat.${c.id}.d"></p><ul>${c.tools
      .map((id) => {
        const t = TOOLS[id];
        return `<li><a href="${t.href}">${svg(t.icon)}<span><strong data-i18n="${t.key}.short"></strong><span data-i18n="${t.key}.card"></span></span><em class="m-tag ${t.tag}" data-i18n="${TAG_KEY[t.tag]}"></em></a></li>`;
      })
      .join('')}</ul></div>`,
  ).join('')}</div>`;
