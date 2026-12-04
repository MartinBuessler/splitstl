// Generates the free tool pages (tools/*.html) from one template so they share header, Pro band, FAQ and footer.
// Texts come from src/client/tools-strings.ts (data-i18n keys); Vite prerenders FR at /tools/… and EN at /en/tools/….
// Usage: node scripts/tool-pages.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { DIALOGS, FOOTER, HEAD_COMMON, header, PRO_DIALOG } from './partials.mjs';
import { CATEGORIES, TAG_KEY, TOOLS, categoryOf, toolCard, toolOfFile, whereIcon } from './tool-catalog.mjs';

const FILE = '<div class="drop" id="drop"><strong data-i18n="tools.drop">Déposez votre fichier</strong><span data-i18n="tools.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept=".stl,.obj,.3mf,.glb,.gltf" hidden /></div>';
const STAGE = '<div class="tool-stage" id="stage"><div class="empty" id="empty" data-i18n="tools.empty"></div><div class="stage-badge" id="badge" hidden></div></div>';
const MSG = '<p class="notice" id="msg" hidden></p>';
const MATERIAL =
  '<div class="grid3"><label class="field"><span data-i18n="tv.material">Matière</span><select id="material"></select></label>' +
  '<label class="field"><span data-i18n="tv.infill">Remplissage</span><div class="input-unit"><input id="infill" type="number" min="0" max="100" value="15" /><em>%</em></div></label>' +
  '<label class="field"><span data-i18n="tv.price">Prix</span><div class="input-unit"><input id="price-kg" type="number" min="0" value="20" /><em>€/kg</em></div></label></div>';
const FORMAT = (opts) =>
  `<label class="field"><span data-i18n="tools.format">Format</span><select id="format">${opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>`;
const seg = (id, items) =>
  `<div class="seg" role="radiogroup" id="${id}">${items.map(([v, key], i) => `<button type="button" role="radio" data-value="${v}" aria-checked="${i === 0}" data-i18n="${key}"></button>`).join('')}</div>`;
const num = (id, key, value, unit, attrs = '') =>
  `<label class="field"><span data-i18n="${key}"></span><div class="input-unit"><input id="${id}" type="number" value="${value}" ${attrs} />${unit ? `<em>${unit}</em>` : ''}</div></label>`;

const AMS = `<div class="ams-row"><label class="check"><input type="checkbox" id="colors-on" /><span data-i18n="ti.colors"></span></label><select id="colors-n" aria-label="AMS"><option value="4">4</option><option value="6">6</option><option value="8">8</option></select></div><p class="hint" data-i18n="ti.colorsHint"></p>`;
const PAY = `<p class="price-line" id="price-line"></p>
      <div class="credits-box" id="credits-box" hidden><div class="row"><button type="button" class="btn btn-sm" data-credits="10"></button><button type="button" class="btn btn-sm" data-credits="30"></button></div><button type="button" class="link-btn" id="go-pro" data-i18n="ti.goPro"></button></div>
      <label class="check small" id="waiver-row" hidden><input type="checkbox" id="waiver" /><span data-i18n="export.waiver"></span></label>`;
const RUN = (label) => `<button class="btn btn-primary btn-block" id="generate" type="button" disabled data-i18n="${label}"></button>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>`;
const RESULT = `<div id="result" hidden><dl class="results" id="results"></dl><div class="palette" id="palette" hidden></div><div class="row"><button class="btn btn-primary" id="dl-stl" type="button" data-i18n="ti.download"></button><button class="btn" id="dl-3mf" type="button" hidden data-i18n="ti.download3mf"></button><a class="btn" id="split-it" href="/app.html" data-i18n="ti.split"></a></div></div>`;
const HISTORY = `<div id="history" hidden><h2 data-i18n="ti.history"></h2><div class="exports-list" id="history-list"></div></div>`;
const EXAMPLE = (cap) => `<figure class="i3d-example"><img src="/showcase/david.webp" alt="" width="160" height="160" /><figcaption data-i18n="${cap}"></figcaption></figure>`;

/** Hub: the tools by category, rendered in the HTML so search engines see every link (scripts/tool-catalog.mjs). */
const hubHtml = `<nav class="hub-jump"><span data-i18n="th.jump"></span>${CATEGORIES.map((c) => `<a href="#cat-${c.id}" data-i18n="cat.${c.id}.t"></a>`).join('')}</nav>
      ${CATEGORIES.map(
        (c) => `<section class="hub-cat" id="cat-${c.id}">
        <div class="hub-cat-head"><h2 data-i18n="cat.${c.id}.t"></h2><p data-i18n="cat.${c.id}.d"></p></div>
        <div class="tool-cards">${c.tools.map(toolCard).join('')}</div>
      </section>`,
      ).join('\n      ')}`;
/** Rows of the free / Pro table, in the hub's order. */
const PLAN_ROWS = ['split', 'natural', 'repair', 'hollow', 'conv', 'csplit', 'viewer', 'i3d', 'gift', 'txt3d', 'scan', 'relief', 'upscale', 'gridfinity', 'logo', 'parts', 'litho', 'text', 'tol', 'quote', 'calc'];

const PAGES = [
  {
    file: 'index.html', path: 'tools/', p: 'th', script: 'hub', name: 'SplitSTL free 3D printing tools',
    body: `${hubHtml}
      <section class="plans"><h2 data-i18n="plans.title"></h2><div class="scroll"><table>
        <tr><th data-i18n="plans.tool"></th><th data-i18n="plans.free"></th><th data-i18n="plans.pro"></th></tr>
        ${PLAN_ROWS.map((k) => `<tr><td data-i18n="plans.${k}"></td><td data-i18n="plans.${k}.free"></td><td data-i18n="plans.${k}.pro"></td></tr>`).join('')}
      </table></div><p class="hint" data-i18n="plans.note"></p></section>`,
    seo: false,
  },
  {
    file: 'image-to-3d.html', path: 'tools/image-to-3d.html', p: 'ti', script: 'image3d', kind: 'paid', name: 'Image to 3D model (STL) generator',
    body: `<section class="tool-layout" data-i3d="figure"><div class="tool-panel">
      <div class="drop" id="drop"><strong data-i18n="ti.drop"></strong><span data-i18n="ti.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept="image/png,image/jpeg,image/webp" hidden /></div>
      <img id="thumb" class="i3d-thumb" alt="" hidden />
      <p class="hint" data-i18n="ti.tips"></p>${MSG}<p class="notice info" id="offline" hidden data-i18n="ti.offline"></p>
      ${seg('quality', [['standard', 'ti.standard'], ['quick', 'ti.quick']])}
      ${num('size', 'ti.size', 120, 'mm', 'min="30" max="400"')}
      ${AMS}
      <p class="price-line" id="price-line"></p>
      <div class="credits-box" id="credits-box" hidden><div class="row"><button type="button" class="btn btn-sm" data-credits="10"></button><button type="button" class="btn btn-sm" data-credits="30"></button></div><button type="button" class="link-btn" id="go-pro" data-i18n="ti.goPro"></button></div>
      <label class="check small" id="waiver-row" hidden><input type="checkbox" id="waiver" /><span data-i18n="export.waiver"></span></label>
      <button class="btn btn-primary btn-block" id="generate" type="button" disabled data-i18n="ti.generate"></button>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
      ${RESULT}
      <div id="history" hidden><h2 data-i18n="ti.history"></h2><div class="exports-list" id="history-list"></div></div></div>
      <div class="tool-stage" id="stage"><div class="stage-badge" id="badge" hidden></div>
        <figure class="i3d-example"><img src="/showcase/david.webp" alt="" width="160" height="160" /><figcaption data-i18n="ti.exampleCap"></figcaption></figure></div></section>
      <section class="i3d-showcase"><h2 data-i18n="ti.showTitle"></h2><p data-i18n="ti.showText"></p>
        <div class="i3d-steps"><div><img src="/showcase/david.webp" alt="" loading="lazy" width="220" height="220" /><span data-i18n="ti.step1"></span></div><div><img src="/showcase/david-3d.webp" alt="" loading="lazy" width="220" height="220" /><span data-i18n="ti.step2"></span></div><div><img src="/showcase/david-scan.webp" alt="" loading="lazy" width="220" height="220" /><span data-i18n="ti.step3"></span></div></div>
        <button class="btn" id="dl-sample" type="button" data-i18n="ti.sample"></button></section>`,
  },
  {
    file: 'gift-figurine.html', path: 'tools/gift-figurine.html', p: 'tg', script: 'image3d', kind: 'paid', name: 'Gift figurine from a photo, on a base with a name',
    body: `<section class="tool-layout" data-i3d="gift"><div class="tool-panel">
      <div class="drop" id="drop"><strong data-i18n="tg.drop"></strong><span data-i18n="ti.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept="image/png,image/jpeg,image/webp" hidden /></div>
      <img id="thumb" class="i3d-thumb" alt="" hidden />
      <p class="hint" data-i18n="tg.tips"></p>${MSG}<p class="notice info" id="offline" hidden data-i18n="ti.offline"></p>
      ${num('size', 'tg.size', 100, 'mm', 'min="40" max="300"')}
      ${PAY}
      ${RUN('tg.generate')}
      ${RESULT}
      <div id="gift-panel" class="gift-panel"><h2 data-i18n="tg.baseTitle"></h2>
        ${seg('base-shape', [['round', 'tg.round'], ['oval', 'tg.oval'], ['rect', 'tg.rect']])}
        <div class="grid2">${num('base-h', 'tg.baseH', 8, 'mm', 'min="3" max="30"')}${num('base-margin', 'tg.margin', 6, 'mm', 'min="1" max="40"')}</div>
        <label class="field"><span data-i18n="tg.name"></span><input id="gift-name" class="text-input" type="text" maxlength="40" /></label>
        <div class="grid2"><label class="field"><span data-i18n="tt.font"></span><select id="gift-font"><option value="ArchivoBlack-Regular.ttf">Archivo Black</option><option value="Pacifico-Regular.ttf">Pacifico</option><option value="Lobster-Regular.ttf">Lobster</option><option value="BebasNeue-Regular.ttf">Bebas Neue</option><option value="BlackOpsOne-Regular.ttf">Black Ops One</option></select></label>${num('gift-text', 'tg.textSize', 8, 'mm', 'min="4" max="30"')}</div>
        <p class="hint" id="gift-size"></p>
        <div class="row"><button class="btn btn-primary" id="gift-stl" type="button" disabled data-i18n="tg.dlStl"></button><button class="btn" id="gift-3mf" type="button" disabled data-i18n="tg.dl3mf"></button></div>
        <p class="hint"><span data-i18n="tg.own"></span> <button type="button" class="link-btn" id="own-stl-btn" data-i18n="tg.ownBtn"></button><input type="file" id="own-stl" accept=".stl" hidden /></p>
      </div>
      ${HISTORY}</div>
      <div class="tool-stage" id="stage"><div class="stage-badge" id="badge" hidden></div>${EXAMPLE('tg.exampleCap')}</div></section>`,
  },
  {
    file: 'text-to-3d.html', path: 'tools/text-to-3d.html', p: 'tx', script: 'image3d', kind: 'paid', name: 'Text to 3D model (STL) generator',
    body: `<section class="tool-layout" data-i3d="text"><div class="tool-panel">
      <label class="field"><span data-i18n="tx.prompt"></span><textarea id="prompt" rows="3" maxlength="300" data-i18n-placeholder="tx.placeholder"></textarea></label>
      <div class="chips"><span data-i18n="tx.try"></span><button type="button" class="chip" data-prompt="a marble bust of a Roman emperor wearing a laurel wreath">Roman bust</button><button type="button" class="chip" data-prompt="a small bronze statue of a dancing satyr, ancient Greek style">Bronze satyr</button><button type="button" class="chip" data-prompt="an ancient Egyptian statue of the cat goddess Bastet, seated">Bastet</button><button type="button" class="chip" data-prompt="a medieval stone gargoyle from a Gothic cathedral">Gargoyle</button></div>
      <p class="hint" data-i18n="tx.tips"></p>${MSG}<p class="notice info" id="offline" hidden data-i18n="ti.offline"></p>
      ${num('size', 'ti.size', 120, 'mm', 'min="30" max="400"')}
      ${AMS}
      ${PAY}
      ${RUN('tx.generate')}
      ${RESULT}
      ${HISTORY}</div>
      <div class="tool-stage" id="stage"><div class="stage-badge" id="badge" hidden></div>${EXAMPLE('tx.exampleCap')}</div></section>`,
  },
  {
    file: 'photo-scan.html', path: 'tools/photo-scan.html', p: 'tsc', script: 'scan', kind: 'paid', faq: 6, name: 'Photo scan: photogrammetry from photos to a printable STL',
    body: `<section class="tool-layout"><div class="tool-panel">
      <div class="drop" id="drop"><strong data-i18n="sc.drop"></strong><span data-i18n="sc.dropSub"></span><div class="file-name" id="file-name"></div><button type="button" class="link-btn" id="pick-folder" data-i18n="sc.folder"></button><input type="file" id="file" accept="image/jpeg,image/png,image/webp" multiple hidden /><input type="file" id="folder" webkitdirectory multiple hidden /></div>
      <div class="scan-thumbs" id="thumbs" hidden></div>
      <ul class="warn-list" id="photo-warn" hidden></ul>
      <button type="button" class="link-btn" id="clear" hidden data-i18n="sc.clear"></button>
      <details class="scan-shoot"><summary data-i18n="sc.shoot.t"></summary><ul>${[1, 2, 3, 4, 5, 6].map((i) => `<li data-i18n="sc.shoot.${i}"></li>`).join('')}</ul></details>
      ${MSG}<p class="notice info" id="offline" hidden data-i18n="sc.offline"></p>
      ${seg('quality', [['standard', 'sc.standard'], ['fast', 'sc.fast']])}
      <div class="grid2">${num('size', 'sc.size', '', 'mm', 'min="0" max="2000" step="1" data-i18n-placeholder="sc.sizePh"')}<label class="field"><span data-i18n="sc.axis"></span><select id="axis"><option value="z" data-i18n="sc.axis.z"></option><option value="longest" data-i18n="sc.axis.longest"></option><option value="x" data-i18n="sc.axis.x"></option><option value="y" data-i18n="sc.axis.y"></option></select></label></div>
      <label class="check"><input type="checkbox" id="keep-ground" /><span data-i18n="sc.keepGround"></span></label>
      ${PAY}
      ${RUN('sc.run')}
      <div id="result" hidden><dl class="results" id="results"></dl><p class="hint" id="scan-note" hidden data-i18n="sc.noteArbitrary"></p>
        <div class="row"><button class="btn btn-primary" id="dl-stl" type="button" data-i18n="sc.download"></button><a class="btn" id="split-it" href="/app.html" data-i18n="sc.split"></a></div></div>
      <div id="history" hidden><h2 data-i18n="sc.history"></h2><div class="exports-list" id="history-list"></div></div></div>
      <div class="tool-stage" id="stage"><div class="stage-badge" id="badge" hidden></div><figure class="i3d-example"><img src="/showcase/scan-buddha.webp" alt="" width="160" height="160" /><figcaption data-i18n="sc.exampleCap"></figcaption></figure></div></section>
      <section class="i3d-showcase"><h2 data-i18n="sc.showTitle"></h2><p data-i18n="sc.showText"></p>
        <div class="i3d-steps scan-steps"><div><img src="/showcase/scan-buddha.webp" alt="" loading="lazy" width="220" height="220" /><span data-i18n="sc.step1"></span></div><div><img src="/thumbs/scan.webp" alt="" loading="lazy" width="293" height="220" /><span data-i18n="sc.step2"></span></div></div>
        <p class="hint" data-i18n-html="sc.credit"></p>
        <button class="btn" id="dl-sample" type="button" data-i18n="sc.sample"></button></section>`,
  },
  {
    file: 'photo-relief.html', path: 'tools/photo-relief.html', p: 'tr', script: 'relief', name: 'Photo to bas-relief (STL) generator',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="tr.drop"></strong><span data-i18n="tr.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept="image/*" hidden /></div>
      <img id="thumb" class="i3d-thumb" alt="" hidden />
      <div class="upscale-box" id="upscale-box" hidden></div>
      <p class="hint" data-i18n="tr.local"></p><p class="notice info" id="model-status" hidden></p>${MSG}
      ${seg('shape', [['rect', 'tr.rect'], ['oval', 'tr.oval'], ['round', 'tr.round']])}
      <div class="grid2">${num('width', 'tr.width', 120, 'mm', 'min="30" max="400"')}${num('relief', 'tr.relief', 6, 'mm', 'min="0.5" max="40" step="0.5"')}</div>
      <div class="grid2">${num('base', 'tr.base', 3, 'mm', 'min="0.6" max="20" step="0.2"')}${num('frame', 'tr.frame', 4, 'mm', 'min="0" max="30" step="0.5"')}</div>
      <label class="field"><span data-i18n="tr.flat"></span><input id="flat" type="range" min="0" max="60" step="1" value="15" /></label>
      <label class="check"><input type="checkbox" id="invert" /><span data-i18n="tr.invert"></span></label>
      <div class="grid2"><label class="field"><span data-i18n="tl.detail"></span><select id="detail"><option value="0.4"></option><option value="0.2"></option></select></label>
      ${FORMAT([['stl', 'STL'], ['3mf', '3MF']])}</div>
      <p class="hint" id="out-size"></p><button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="tools.download"></button>
      <div class="hd-box upsell" id="hd-box" hidden><h2 data-i18n="tr.hd.title"></h2><p class="hint" data-i18n="tr.hd.text"></p>
        <div class="field" id="compare" hidden><span data-i18n="tr.hd.compare"></span>${seg('depth-src', [['hd', 'tr.src.hd'], ['browser', 'tr.src.browser']])}</div>
        ${PAY}
        <button class="btn btn-block" id="hd-go" type="button" data-i18n="tr.hd.run"></button>
        <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
        <p class="hint" data-i18n="tr.hd.privacy"></p></div>
      <div class="hd-box upsell" id="fig-box" hidden><h2 data-i18n="tr.fig.title"></h2><p class="hint" data-i18n="tr.fig.text"></p>
        <a class="btn btn-block" id="to-figure" href="/tools/image-to-3d.html?from=relief" data-i18n="tr.fig.go"></a></div>
      <button class="btn btn-block" id="dl-depth" type="button" disabled data-i18n="tr.dlDepth"></button><p class="hint" data-i18n="tr.dlDepthHint"></p>
      <p class="hint" data-i18n="tr.tip"></p></div>
      <div class="tool-stage" id="stage"><div class="empty" id="empty" data-i18n="tr.empty"></div><div class="stage-badge" id="badge" hidden></div></div></section>`,
  },
  {
    file: 'gridfinity-generator.html', path: 'tools/gridfinity-generator.html', p: 'tgf', script: 'gridfinity', name: 'Gridfinity bin and baseplate generator',
    body: `<section class="tool-layout"><div class="tool-panel">${seg('gf-kind', [['bin', 'gf.bin'], ['plate', 'gf.plate']])}
      <div id="bin-opts">
      <div class="grid3">${num('gx', 'gf.gx', 2, '', 'min="1" max="8" step="1"')}${num('gy', 'gf.gy', 1, '', 'min="1" max="8" step="1"')}${num('units', 'gf.units', 6, '× 7', 'min="2" max="12" step="1"')}</div>
      <div class="grid3">${num('div-x', 'gf.divX', 1, '', 'min="0" max="10" step="1"')}${num('div-y', 'gf.divY', 0, '', 'min="0" max="10" step="1"')}<label class="field"><span data-i18n="gf.wall"></span><select id="wall"><option value="0.8">0.8 mm</option><option value="1.2" selected>1.2 mm</option><option value="1.6">1.6 mm</option><option value="2">2 mm</option></select></label></div>
      <div class="check-grid"><label class="check"><input type="checkbox" id="lip" checked /><span data-i18n="gf.lip"></span></label><label class="check"><input type="checkbox" id="scoop" checked /><span data-i18n="gf.scoop"></span></label><label class="check"><input type="checkbox" id="label-tab" checked /><span data-i18n="gf.labelTab"></span></label><label class="check"><input type="checkbox" id="magnets" /><span data-i18n="gf.magnets"></span></label><label class="check"><input type="checkbox" id="screws" /><span data-i18n="gf.screws"></span></label></div>
      <label class="field"><span data-i18n="gf.labels"></span><input id="labels" class="text-input" type="text" maxlength="160" data-i18n-placeholder="gf.labelsPh" /></label>
      </div>
      <div id="plate-opts" hidden>
      <div class="grid2" id="plate-grid">${num('pgx', 'gf.gx', 4, '', 'min="1" max="10" step="1"')}${num('pgy', 'gf.gy', 4, '', 'min="1" max="10" step="1"')}</div>
      <label class="check"><input type="checkbox" id="fit-on" /><span data-i18n="gf.fit"></span></label>
      <div class="grid2" id="fit-size" hidden>${num('fit-w', 'gf.fitW', 400, 'mm', 'min="43" max="2000"')}${num('fit-d', 'gf.fitD', 300, 'mm', 'min="43" max="2000"')}</div>
      <div class="check-grid"><label class="check"><input type="checkbox" id="p-magnets" /><span data-i18n="gf.magnets"></span></label><label class="check"><input type="checkbox" id="p-screws" /><span data-i18n="gf.screws"></span></label></div>
      </div>
      <p class="hint" id="gf-info"></p>${MSG}
      ${FORMAT([['stl', 'STL'], ['3mf', '3MF']])}
      <button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="tools.download"></button>
      <a class="btn btn-block" id="gf-split" href="/app.html" hidden data-i18n="gf.split"></a>
      <p class="hint" data-i18n="gf.credit"></p></div>
      ${STAGE}</section>`,
  },
  {
    file: 'print-quote.html', path: 'tools/print-quote.html', p: 'tq', script: 'quote', name: '3D print cost and time calculator',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="tq.drop"></strong><span data-i18n="tq.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept=".stl" hidden /></div>
      <p class="hint" data-i18n="tq.local"></p>${MSG}
      <div class="grid2"><label class="field"><span data-i18n="tq.machineSel"></span><select id="machine"></select></label><label class="field"><span data-i18n="tq.materialSel"></span><select id="material"></select></label></div>
      <div class="field"><span data-i18n="tq.quality"></span><div class="seg" role="radiogroup" id="quality"><button type="button" role="radio" data-value="0.28" aria-checked="false" data-i18n="tq.q.draft"></button><button type="button" role="radio" data-value="0.2" aria-checked="true" data-i18n="tq.q.standard"></button><button type="button" role="radio" data-value="0.12" aria-checked="false" data-i18n="tq.q.fine"></button></div></div>
      <div class="field"><span data-i18n="tq.strength"></span><div class="seg" role="radiogroup" id="strength"><button type="button" role="radio" data-value="light" aria-checked="false" data-i18n="tq.s.light"></button><button type="button" role="radio" data-value="standard" aria-checked="true" data-i18n="tq.s.standard"></button><button type="button" role="radio" data-value="strong" aria-checked="false" data-i18n="tq.s.strong"></button></div></div>
      <div class="grid2"><label class="field"><span data-i18n="tq.units"></span><select id="units"><option value="1">mm</option><option value="10">cm</option><option value="25.4">inch</option></select></label>${num('qty', 'tq.qty', 1, '', 'min="1" max="1000" step="1"')}</div>
      <label class="check"><input type="checkbox" id="supports" /><span data-i18n="tq.supports"></span></label><p class="hint" id="supports-hint" hidden data-i18n="tq.supportsHint"></p>
      <details class="rates"><summary data-i18n="tq.rates"></summary><div class="grid2">${num('price-kg', 'tq.priceKg', 20, '€/kg', 'min="0" step="0.5"')}${num('hourly', 'tq.hourly', 0, '€/h', 'min="0" step="0.5"')}</div><div class="grid2">${num('setup', 'tq.setupFee', 0, '€', 'min="0" step="0.5"')}${num('margin', 'tq.marginPct', 0, '%', 'min="0" max="500"')}</div></details>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
      <div id="result" hidden><dl class="results quote-results" id="results"></dl><ul class="warn-list" id="warnings" hidden></ul><a class="btn" id="split-it" href="/app.html" hidden data-i18n="tq.split"></a></div>
      <div class="biz-mini"><strong data-i18n="tq.bizTitle"></strong><p data-i18n="tq.bizText"></p><a class="btn btn-sm" href="/#pricing" data-i18n="tq.bizCta"></a></div></div>
      ${STAGE}</section>`,
  },
  {
    file: 'logo-to-3d.html', path: 'tools/logo-to-3d.html', p: 'tlg', script: 'logo', name: 'Logo to 3D: relief, cookie cutter and stamp (STL)',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="lg.drop"></strong><span data-i18n="lg.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept="image/*,.svg" hidden /></div>
      <img id="trace-preview" class="trace-preview" alt="" hidden /><p class="hint" id="trace-status" hidden></p>
      <p class="hint" data-i18n="lg.local"></p>${MSG}
      ${seg('product', [['relief', 'lg.relief'], ['cutter', 'lg.cutter'], ['stamp', 'lg.stamp']])}
      <div class="grid3"><label class="field"><span data-i18n="lg.colors"></span><select id="colors"><option value="1">1</option><option value="2">2</option><option value="3" selected>3</option><option value="4">4</option><option value="5">5</option><option value="6">6</option><option value="8">8</option></select></label>${num('speckle', 'lg.speckle', 4, 'px', 'min="1" max="40"')}<label class="field"><span data-i18n="lg.smooth"></span><input id="smooth" type="range" min="0" max="100" value="50" /></label></div>
      <label class="check"><input type="checkbox" id="hd" /><span data-i18n="lg.hd"></span></label>
      ${num('width', 'lg.width', 100, 'mm', 'min="10" max="2000"')}
      <div id="opt-relief"><div class="grid2">${num('base', 'lg.base', 3, 'mm', 'min="1" max="30" step="0.5"')}${num('layer', 'lg.layer', 1, 'mm', 'min="0" max="10" step="0.2"')}</div>
        <div class="grid2"><label class="field"><span data-i18n="lg.plate"></span><select id="plate"><option value="rect" data-i18n="lg.plateRect"></option><option value="outline" data-i18n="lg.plateOutline"></option></select></label><label class="check"><input type="checkbox" id="border" /><span data-i18n="lg.border"></span></label></div></div>
      <div id="opt-cutter" hidden><div class="grid3">${num('height', 'lg.height', 15, 'mm', 'min="8" max="40"')}${num('blade', 'lg.blade', 0.8, 'mm', 'min="0.6" max="1.2" step="0.1"')}${num('flange', 'lg.flange', 4, 'mm', 'min="0" max="15"')}</div><label class="check"><input type="checkbox" id="inner" /><span data-i18n="lg.inner"></span></label></div>
      <div id="opt-stamp" hidden><div class="grid2">${num('relief', 'lg.reliefH', 2, 'mm', 'min="0.4" max="10" step="0.2"')}${num('stamp-base', 'lg.base', 4, 'mm', 'min="1" max="20" step="0.5"')}</div><label class="check"><input type="checkbox" id="handle" checked /><span data-i18n="lg.handle"></span></label></div>
      ${FORMAT([['stl', 'STL'], ['3mf', '3MF'], ['svg', 'SVG']])}
      <button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="tools.download"></button>
      <p class="hint" data-i18n="lg.tip"></p></div>
      ${STAGE}</section>`,
  },
  {
    file: 'parametric-parts.html', path: 'tools/parametric-parts.html', p: 'tpp', script: 'parts', name: 'Parametric part generator: enclosures, hinges, bolts, knobs (STL, STEP)',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="gen-list" id="gen-list"></div><p class="hint" id="gen-desc"></p>
      <div id="cad-form" class="cad-form"></div>${MSG}
      <div class="field"><span data-i18n="pp.formats"></span><div class="check-grid"><label class="check"><input type="checkbox" checked disabled /><span>STL</span></label><label class="check"><input type="checkbox" id="fmt-step" /><span>STEP <em class="pro-chip">Pro</em></span></label><label class="check"><input type="checkbox" id="fmt-3mf" /><span>3MF <em class="pro-chip">Pro</em></span></label></div><p class="hint" data-i18n="pp.stepHint"></p></div>
      <button class="btn btn-primary btn-block" id="generate" type="button" data-i18n="pp.generate"></button>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
      <div id="result" hidden><ul class="warn-list" id="notes" hidden></ul><div class="row" id="downloads"></div></div></div>
      ${STAGE}</section>`,
  },
  {
    file: 'resin-hollowing.html', path: 'tools/resin-hollowing.html', p: 'trh', script: 'hollow', name: 'Resin hollowing with drain holes (STL)',
    body: `<section class="tool-layout"><div class="tool-panel">${FILE}<p class="hint" id="model-info"></p>${MSG}
      <div class="grid3">${num('wall', 'rh.wall', 2, 'mm', 'min="0.8" max="6" step="0.1"')}${num('holes', 'rh.holes', 2, '', 'min="0" max="4" step="1"')}${num('hole-d', 'rh.holeD', 3, 'mm', 'min="1.5" max="8" step="0.5"')}</div>
      <div class="field"><span data-i18n="rh.side"></span>${seg('side', [['bottom', 'rh.bottom'], ['top', 'rh.top'], ['auto', 'rh.auto']])}</div>
      <label class="check"><input type="checkbox" id="plugs" checked /><span data-i18n="rh.plugs"></span></label>
      <p class="hint" data-i18n="rh.proHint"></p>
      <button class="btn btn-primary btn-block" id="run" type="button" disabled data-i18n="rh.run"></button>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
      <div id="result" hidden><dl class="results quote-results" id="results"></dl><ul class="warn-list" id="rh-warn" hidden></ul>
      <div class="row"><button class="btn btn-primary" id="dl-shell" type="button" data-i18n="rh.dlShell"></button><button class="btn" id="dl-plugs" type="button" data-i18n="rh.dlPlugs"></button><button class="btn btn-ghost" id="show-whole" type="button" data-i18n="rh.whole"></button></div>
      <a class="btn btn-block" href="/app.html" data-i18n="rh.split"></a></div>
      <p class="hint" data-i18n="rh.tip"></p></div>
      ${STAGE}</section>`,
  },
  {
    file: 'stl-viewer.html', path: 'tools/stl-viewer.html', p: 'tv', script: 'viewer', name: 'STL viewer and analyzer',
    body: `<section class="tool-layout"><div class="tool-panel">${FILE}<p class="hint" data-i18n="tools.local"></p>${MSG}
      <div class="grid2"><label class="field"><span data-i18n="tv.units">Unités</span><select id="units"><option value="1">mm</option><option value="10">cm</option><option value="1000">m</option><option value="25.4">inch</option></select></label>
      <label class="field"><span data-i18n="tv.printer">Imprimante</span><select id="printer"></select></label></div>${MATERIAL}<hr />
      <dl class="results" id="results"></dl><div id="fit-box" hidden><h2 data-i18n="tv.fits"></h2><div class="fit-list" id="fit-list"></div></div><div class="cta-split" id="cta" hidden></div></div>${STAGE}</section>`,
  },
  {
    file: 'stl-converter.html', path: 'tools/stl-converter.html', p: 'tc', script: 'converter', faq: 6, name: 'STL converter: STL to STEP, STEP to STL, resize and reduce STL files',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="tools.drop">Déposez votre fichier</strong><span data-i18n="tc.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept=".stl,.obj,.3mf,.glb,.gltf,.step,.stp" hidden /></div>
      <p class="hint" data-i18n="tc.local"></p>${MSG}
      <div id="step-in" hidden><h2 data-i18n="tc.stepIn"></h2><p class="hint" data-i18n="tc.stepInHint"></p>
        <label class="field"><span data-i18n="tc.deflection"></span><select id="deflection"><option value="0.01" data-i18n="tc.defl.001"></option><option value="0.05" selected data-i18n="tc.defl.005"></option><option value="0.1" data-i18n="tc.defl.01"></option><option value="0.2" data-i18n="tc.defl.02"></option><option value="0.5" data-i18n="tc.defl.05"></option></select></label>
        <p class="hint" data-i18n="tc.privacy"></p>
        <button class="btn btn-primary btn-block" id="step-read" type="button" data-i18n="tc.stepRead"></button>
        <div id="step-in-result" hidden><dl class="results" id="step-in-stats"></dl><div class="row"><button class="btn btn-sm" id="dl-step-stl" type="button" data-i18n="tc.dlStl"></button><button class="btn btn-sm" id="dl-step-3mf" type="button" data-i18n="tc.dl3mf"></button></div></div><hr /></div>
      <label class="field"><span data-i18n="tc.units">Unités du fichier</span><select id="units"><option value="1">mm</option><option value="10">cm</option><option value="1000">m</option><option value="25.4">inch</option></select></label>
      <h2 data-i18n="tc.size">Taille</h2>${seg('size-mode', [['scale', 'tc.byScale'], ['target', 'tc.byTarget']])}
      <div class="grid2">${num('scale', 'tc.scale', 100, '%', 'min="1" step="1"')}${num('target', 'tc.target', 200, 'mm', 'min="1"')}</div>
      <h2 data-i18n="tc.orient">Orientation</h2><div class="row"><button class="btn btn-sm" type="button" data-rot="0">↻ X</button><button class="btn btn-sm" type="button" data-rot="1">↻ Y</button><button class="btn btn-sm" type="button" data-rot="2">↻ Z</button></div>
      <div class="row"><label class="check"><input type="checkbox" id="mx" /><span data-i18n="tc.mirrorX"></span></label><label class="check"><input type="checkbox" id="my" /><span data-i18n="tc.mirrorY"></span></label></div>
      <label class="check"><input type="checkbox" id="drop-bed" checked /><span data-i18n="tc.onBed"></span></label>
      <h2 data-i18n="tc.reduce"></h2><p class="hint" data-i18n="tc.reduceHint"></p><p class="hint" id="model-stats"></p>
      ${seg('reduce-mode', [['pct', 'tc.byPct'], ['count', 'tc.byCount']])}
      <div class="grid2">${num('reduce-pct', 'tc.keepPct', 50, '%', 'min="1" max="99" step="1"')}${num('reduce-count', 'tc.keepCount', 100000, '', 'min="4" step="1000"')}</div>
      <label class="check"><input type="checkbox" id="lock-border" checked /><span data-i18n="tc.lockBorder"></span></label>
      <div class="row"><button class="btn" id="reduce" type="button" disabled data-i18n="tc.reduceRun"></button><button class="btn btn-ghost" id="reduce-undo" type="button" hidden data-i18n="tc.reduceUndo"></button></div>
      <dl class="results" id="reduce-stats" hidden></dl><p class="notice" id="reduce-warn" hidden></p><hr />
      <label class="field"><span data-i18n="tools.format">Format</span><select id="format"><option value="stl" data-i18n="tc.fmtStlBin">STL (binaire)</option><option value="stl-ascii" data-i18n="tc.fmtStlAscii">STL (ASCII)</option><option value="obj">OBJ</option><option value="ply">PLY</option><option value="3mf">3MF</option><option value="glb">GLB</option><option value="step" data-i18n="tc.fmtStep">STEP</option></select></label>
      <div id="step-out" hidden><p class="hint" id="step-note"></p><p class="hint" data-i18n="tc.privacy"></p></div>
      <p class="hint" id="out-size"></p><button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="tools.download"></button>
      <div id="progress" hidden><div class="i3d-bar"><span id="bar"></span></div><p class="hint" id="progress-text"></p></div>
      <dl class="results" id="step-result" hidden></dl></div>${STAGE}</section>`,
  },
  {
    file: 'split-stl-by-color.html', path: 'tools/split-stl-by-color.html', p: 'tcs', script: 'colorsplit', faq: 4, name: 'Split a model by colour: textured GLB, OBJ or PLY to a multicolour 3MF',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="cs.drop"></strong><span data-i18n="cs.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept=".glb,.gltf,.bin,.obj,.mtl,.ply,.zip,.png,.jpg,.jpeg,.webp,.bmp,.tga" multiple hidden /></div>
      <p class="hint"><button type="button" class="link-btn" id="sample" data-i18n="cs.sample"></button></p>
      <p class="hint" data-i18n="tools.local"></p>${MSG}<p class="notice info" id="status" hidden></p><ul class="warn-list" id="cs-warn" hidden></ul>
      <div class="grid2"><label class="field"><span data-i18n="cs.colors"></span><select id="colors">${[2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}"${n === 4 ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="field"><span data-i18n="cs.detail"></span><select id="detail"><option value="0.3" data-i18n="cs.detailFine"></option><option value="0.6" selected data-i18n="cs.detailNormal"></option><option value="0" data-i18n="cs.detailWhole"></option></select></label></div>
      <div class="grid2">${num('size', 'cs.size', 100, 'mm', 'min="5" max="2000" step="1"')}<div class="field"><span data-i18n="cs.up"></span>${seg('up', [['y', 'cs.upY'], ['z', 'cs.upZ']])}</div></div>
      <label class="check"><input type="checkbox" id="clean" checked /><span data-i18n="cs.clean"></span></label>
      <div id="palette-box" hidden><h2 data-i18n="cs.palette"></h2><p class="hint" data-i18n="cs.paletteHint"></p><div class="cs-palette" id="palette"></div></div>
      <div class="field"><span data-i18n="cs.view"></span>${seg('view', [['paint', 'cs.viewPaint'], ['orig', 'cs.viewOrig']])}</div>
      <dl class="results" id="results"></dl>
      <button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="cs.download"></button>
      <p class="hint" data-i18n="cs.slicers"></p><p class="hint" data-i18n="cs.tip"></p></div>
      ${STAGE}</section>`,
  },
  {
    file: 'lithophane-maker.html', path: 'tools/lithophane-maker.html', p: 'tl', script: 'lithophane', faq: 6, name: 'Lithophane maker',
    body: `<section class="tool-layout"><div class="tool-panel"><div class="drop" id="drop"><strong data-i18n="tl.drop"></strong><span data-i18n="tl.dropSub"></span><div class="file-name" id="file-name"></div><input type="file" id="file" accept="image/*" hidden /></div>
      <div class="upscale-box" id="upscale-box" hidden></div>
      <p class="hint" data-i18n="tools.local"></p>${MSG}${seg('shape', [['flat', 'tl.flat'], ['curved', 'tl.curved'], ['cylinder', 'tl.cylinder'], ['ornament', 'tl.ornament'], ['ball', 'tl.ball']])}
      <div id="ornament-opts" hidden>${seg('outline', [['circle', 'tl.circle'], ['heart', 'tl.heart'], ['star', 'tl.star']])}</div>
      <div class="grid2">${num('width', 'tl.width', 100, 'mm', 'min="20" max="400"')}${num('arc', 'tl.arc', 120, '°', 'min="30" max="300"')}</div>
      <div class="grid3">${num('tmin', 'tl.tmin', 0.8, 'mm', 'min="0.3" step="0.1"')}${num('tmax', 'tl.tmax', 3, 'mm', 'min="0.8" step="0.1"')}${num('border', 'tl.border', 3, 'mm', 'min="0" step="0.5"')}</div>
      <div class="grid2"><label class="field" id="base-field" hidden><span data-i18n="tl.base"></span><select id="lamp-base"><option value="none" data-i18n="tl.baseNone"></option><option value="recess" data-i18n="tl.baseRecess"></option><option value="hole" data-i18n="tl.baseHole"></option></select></label><div id="light-field" hidden>${num('light-d', 'tl.lightD', 40, 'mm', 'min="20" max="80" step="0.5"')}</div></div>
      <label class="check" id="loop-row" hidden><input type="checkbox" id="loop" checked /><span data-i18n="tl.loop"></span></label>
      <label class="field"><span data-i18n="tl.detail"></span><select id="detail"><option value="0.4" data-i18n="tl.fast"></option><option value="0.25" selected data-i18n="tl.normal"></option><option value="0.15" data-i18n="tl.fine"></option></select></label>
      <label class="check"><input type="checkbox" id="invert" /><span data-i18n="tl.invert"></span></label>
      <p class="hint" id="out-size"></p><button class="btn btn-primary btn-block" id="download" type="button" disabled data-i18n="tl.download"></button>
      <p class="hint" id="tip" data-i18n="tl.tip"></p></div>
      <div class="tool-stage" id="stage"><div class="empty" id="empty" data-i18n="tl.empty"></div><div class="light-preview" id="light" hidden><canvas id="light-canvas"></canvas><span data-i18n="tl.backlit"></span></div><div class="stage-badge" id="badge" hidden></div></div></section>`,
  },
  {
    file: '3d-text-generator.html', path: 'tools/3d-text-generator.html', p: 'tt', script: 'text', name: '3D text, name plate and keychain generator',
    body: `<section class="tool-layout"><div class="tool-panel">${MSG}<label class="field"><span data-i18n="tt.text"></span><textarea id="text" rows="2">SplitSTL</textarea></label>
      <div class="grid2"><label class="field"><span data-i18n="tt.font"></span><select id="font"><option value="ArchivoBlack-Regular.ttf">Archivo Black</option><option value="BebasNeue-Regular.ttf">Bebas Neue</option><option value="BlackOpsOne-Regular.ttf">Black Ops One</option><option value="Pacifico-Regular.ttf">Pacifico</option><option value="Lobster-Regular.ttf">Lobster</option></select></label>
      ${num('size', 'tt.size', 20, 'mm', 'min="3" max="300"')}</div>
      ${seg('style', [['plate', 'tt.plate'], ['keychain', 'tt.keychain'], ['text', 'tt.textOnly']])}
      <div class="grid3">${num('depth', 'tt.depth', 2, 'mm', 'min="0.4" step="0.2"')}${num('plate-t', 'tt.plateT', 3, 'mm', 'min="0.6" step="0.2"')}${num('pad', 'tt.pad', 4, 'mm', 'min="0" step="0.5"')}</div>
      <div class="grid2">${num('radius', 'tt.radius', 3, 'mm', 'min="0" step="0.5"')}${num('hole', 'tt.hole', 5, 'mm', 'min="2" step="0.5"')}</div>
      ${FORMAT([['3mf', '3MF (2 couleurs)'], ['stl', 'STL']])}<p class="hint" data-i18n="tt.colorTip"></p>
      <p class="hint" id="out-size"></p><button class="btn btn-primary btn-block" id="download" type="button" data-i18n="tools.download"></button></div>${STAGE}</section>`,
  },
  {
    file: 'tolerance-test.html', path: 'tools/tolerance-test.html', p: 'tf', script: 'tolerance', name: '3D printing tolerance test generator',
    body: `<section class="tool-layout"><div class="tool-panel">${MSG}${seg('shape', [['round', 'tf.round'], ['square', 'tf.square'], ['hex', 'tf.hex']])}
      <div class="grid2">${num('size', 'tf.size', 6, 'mm', 'min="2" max="30" step="0.5"')}${num('pin', 'tf.pin', 10, 'mm', 'min="3" max="40"')}</div>
      <div class="grid3">${num('from', 'tf.from', 0.05, 'mm', 'min="0" step="0.05"')}${num('to', 'tf.to', 0.4, 'mm', 'min="0" step="0.05"')}${num('step', 'tf.step', 0.05, 'mm', 'min="0.01" step="0.01"')}</div>
      ${num('plate-t', 'tf.plateT', 5, 'mm', 'min="2" step="0.5"')}
      ${FORMAT([['3mf', '3MF'], ['stl', 'STL']])}<dl class="results" id="results"></dl>
      <button class="btn btn-primary btn-block" id="download" type="button" data-i18n="tools.download"></button><p class="hint" data-i18n="tf.tip"></p></div>${STAGE}</section>`,
  },
  {
    file: '3d-print-calculators.html', path: 'tools/3d-print-calculators.html', p: 'tk', script: 'calculators', name: '3D printing calculators',
    body: `<section class="tool-layout wide"><div class="calc-grid">
      <div class="tool-panel"><h2 data-i18n="tk.cost"></h2><div class="grid2">${num('c-grams', 'tk.grams', 250, 'g', 'min="0"')}${num('c-kg', 'tk.kgPrice', 20, '€/kg', 'min="0"')}${num('c-hours', 'tk.hours', 8, 'h', 'min="0" step="0.5"')}${num('c-watts', 'tk.watts', 150, 'W', 'min="0"')}${num('c-kwh', 'tk.kwh', 0.25, '€/kWh', 'min="0" step="0.01"')}${num('c-wear', 'tk.wear', 0.1, '€/h', 'min="0" step="0.05"')}${num('c-labour', 'tk.labour', 0, '€', 'min="0"')}${num('c-fail', 'tk.fail', 10, '%', 'min="0"')}${num('c-margin', 'tk.margin', 50, '%', 'min="0"')}</div><div class="calc-out" id="cost-out"></div></div>
      <div class="tool-panel"><h2 data-i18n="tk.filament"></h2><div class="grid2"><label class="field"><span data-i18n="tv.material"></span><select id="f-material"></select></label><label class="field"><span data-i18n="tk.diameter"></span><select id="f-dia"><option value="1.75">1,75 mm</option><option value="2.85">2,85 mm</option></select></label>${num('f-len', 'tk.length', 100, 'm', 'min="0"')}${num('f-g', 'tk.weight', 0, 'g', 'min="0"')}</div><div class="calc-out" id="fil-out"></div></div>
      <div class="tool-panel"><h2 data-i18n="tk.esteps"></h2><div class="grid2">${num('e-cur', 'tk.eCur', 93, 'steps/mm', 'min="1" step="0.01"')}${num('e-req', 'tk.eReq', 100, 'mm', 'min="1"')}${num('e-meas', 'tk.eMeas', 97, 'mm', 'min="1" step="0.1"')}</div><div class="calc-out" id="e-out"></div><p class="hint" data-i18n="tk.eTip"></p></div>
      <div class="tool-panel"><h2 data-i18n="tk.flow"></h2><div class="grid2">${num('w-flow', 'tk.flowCur', 100, '%', 'min="1"')}${num('w-exp', 'tk.wallExp', 0.45, 'mm', 'min="0.1" step="0.01"')}${num('w-meas', 'tk.wallMeas', 0.48, 'mm', 'min="0.1" step="0.01"')}</div><div class="calc-out" id="w-out"></div><p class="hint" data-i18n="tk.flowTip"></p></div>
      </div></section>`,
  },
];

const MORE = Object.values(TOOLS).filter((t) => t.href.startsWith('/tools/')).map((t) => [t.href, t.key]);

/** Tag, "new" and where it runs, under the title of a tool page. */
function chips(id) {
  const t = TOOLS[id];
  return `<div class="tool-chips"><span class="tag ${t.tag === 'free' ? '' : t.tag}" data-i18n="${TAG_KEY[t.tag]}"></span>${t.isNew ? '<span class="tag new" data-i18n="tools.new"></span>' : ''}<span class="tool-where">${whereIcon(t.where)}<span data-i18n="tools.where.${t.where}"></span></span></div>`;
}

/** Up to four tools of the same family (then of the next ones), as picture cards. */
function related(id) {
  const order = [categoryOf(id), ...CATEGORIES.filter((c) => c !== categoryOf(id))];
  const ids = order.flatMap((c) => c.tools).filter((x) => x !== id && TOOLS[x].img).slice(0, 4);
  return `<section class="related"><div class="related-head"><h2 data-i18n="tools.family"></h2><a href="/tools/" data-i18n="menu.all"></a></div><div class="tool-cards related-cards">${ids.map(toolCard).join('')}</div></section>`;
}

const page = (c, id = toolOfFile(c.file)) => `<!doctype html>
<html lang="fr" data-page-lang="fr">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title data-i18n="${c.p}.title">SplitSTL</title>
    <meta name="description" data-i18n-content="${c.p}.desc" content="" />
    <link rel="alternate" hreflang="fr" href="__SITE_URL__/${c.path}" />
    <link rel="alternate" hreflang="en" href="__SITE_URL__/en/${c.path}" />
    <link rel="alternate" hreflang="de" href="__SITE_URL__/de/${c.path}" />
    <link rel="alternate" hreflang="x-default" href="__SITE_URL__/en/${c.path}" />
    <link rel="canonical" href="__SITE_URL__/${c.path}" />
    <meta property="og:url" content="__SITE_URL__/${c.path}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" data-i18n-content="${c.p}.title" content="" />
    <meta property="og:description" data-i18n-content="${c.p}.desc" content="" />
    <meta property="og:image" content="__SITE_URL__/og/${c.og ?? (c.file === 'index.html' ? 'tools' : c.file.replace('.html', ''))}.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
    ${HEAD_COMMON}
    <!--LD:${c.p}:${c.path}:${c.seo === false ? 'hub' : c.kind ?? 'free'}-->
  </head>
  <body>
    ${header()}
    <main>
      <section class="tool-hero">
        <div class="crumbs"><a href="/" data-i18n="tools.home">Accueil</a> › <a href="/tools/" data-i18n="tools.crumb">Outils</a>${id ? ` › <a href="/tools/#cat-${categoryOf(id).id}" data-i18n="cat.${categoryOf(id).id}.t"></a>` : ''}</div>
        <h1 data-i18n="${c.p}.h1"></h1>
        <p class="lead" data-i18n="${c.p}.lead"></p>
        ${id ? chips(id) : ''}
      </section>
      ${c.body}
      <section class="pro-band">
        <div>
          <h2 data-i18n="tools.pro.title"></h2>
          <p data-i18n="tools.pro.text"></p>
          <div class="pro-prices">
            <span><span data-i18n="tools.pro.export"></span> <b data-price="export"></b></span>
            <span><span data-i18n="plan.monthly"></span> <b data-price="proMonthly"></b></span>
            <span><span data-i18n="plan.yearly"></span> <b data-price="proYearly"></b></span>
          </div>
        </div>
        <div class="actions"><button type="button" class="btn btn-primary" data-open-pro data-i18n="account.goPro"></button><a class="btn" href="/#pricing" data-i18n="tools.pro.prices"></a></div>
      </section>
      ${id ? related(id) : ''}
      <nav class="more-tools"><span data-i18n="tools.more"></span>
        ${MORE.filter(([href]) => !href.endsWith('/' + c.file)).map(([href, k]) => `<a href="${href}" data-i18n="${k}.short"></a>`).join('')}
      </nav>
      ${
        c.seo === false
          ? `<nav class="more-tools"><span data-i18n="tools.readGuides"></span><a href="/guides/" data-i18n="footer.guides"></a><a href="/printers/" data-i18n="footer.printers"></a></nav>`
          : `<section class="tool-seo">
        <div><h2 data-i18n="tools.how"></h2><ol><li data-i18n="${c.p}.how1"></li><li data-i18n="${c.p}.how2"></li><li data-i18n="${c.p}.how3"></li></ol></div>
        <div><h2 data-i18n="tools.faq"></h2>
          ${Array.from({ length: c.faq ?? 3 }, (_, i) => `<details><summary data-i18n="${c.p}.q${i + 1}"></summary><p data-i18n="${c.p}.a${i + 1}"></p></details>`).join('\n          ')}
        </div>
      </section>`
      }
    </main>
    ${FOOTER}
    ${DIALOGS}
    ${PRO_DIALOG}
    <script type="module" src="/src/client/tools/${c.script}.ts"></script>
  </body>
</html>
`;

mkdirSync('tools', { recursive: true });
for (const c of PAGES) writeFileSync(`tools/${c.file}`, page(c));
export const TOOL_FILES = PAGES.map((c) => ({ file: `tools/${c.file}`, path: c.path }));
console.log(`wrote ${PAGES.length} pages: ${PAGES.map((c) => c.file).join(', ')}`);
