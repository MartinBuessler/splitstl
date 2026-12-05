// Share images (Open Graph, 1200 × 630): white card, serif title, mono overline, ink-blue rule,
// the portico logo, and on the right the tool's picture (public/thumbs, real tool output) or a mosaic of tool pictures.
// Renders an HTML card with Playwright and saves public/og/<name>.jpg.
//   node scripts/og-images.mjs [name prefix…]
// Writes: one per tool, tools, home-<lang>, guides-<lang>, printers-<lang>, printer-<slug>, research.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { PRINTER_PAGES } from './content/printers.mjs';
import { ICON } from './partials.mjs';

const CACHE = 'node_modules/.cache/og-inputs';
mkdirSync(CACHE, { recursive: true });

const OVERLINE = { en: 'Split · Scan · Print', fr: 'Découper · Scanner · Imprimer', de: 'Teilen · Scannen · Drucken' };
const T = (p) => `public/thumbs/${p}.webp`;

// [name, picture, title, subtitle, lang]; a picture is a file or { mosaic: [files] }.
const CARDS = [
  ['splitter', T('split'), 'Split STL files for any 3D printer', 'Cut planes or natural joints, pins, magnets, numbered parts, 3MF plates'],
  ['photo-scan', T('scan'), 'Photo to 3D scan', '20–100 photos of an object become a watertight, printable STL at real size'],
  ['tools', { mosaic: [T('split'), T('scan'), T('image3d'), T('hollow')] }, 'Tools for 3D printing', 'Split, scan, repair, convert, lithophanes, 3D text, Gridfinity, print cost'],
  ['image-to-3d', T('image3d'), 'Image to 3D', 'One photograph becomes a watertight, printable model'],
  ['gift-figurine', T('gift'), 'Figurine on a plinth', 'A bust or a figure on a base, with its name'],
  ['text-to-3d', T('text3d'), 'Text to 3D', 'Describe a sculpture, get a printable model'],
  ['photo-relief', T('relief'), 'Tactile relief', 'A painting as a bas-relief to touch, in your browser'],
  ['lithophane-maker', T('lithophane'), 'Lithophane maker', 'Flat, curved and lamp lithophanes from any picture'],
  ['3d-text-generator', T('text'), '3D labels & plaques', 'Museum labels, name plates, two-colour 3MF'],
  ['stl-viewer', T('viewer'), 'STL viewer', 'Size, volume, weight and which printers it fits'],
  ['stl-converter', T('text3d'), 'STL converter', 'STL, OBJ, PLY, 3MF, GLB · resize and rotate'],
  ['split-stl-by-color', T('colorsplit'), 'Split by colour', 'Textured GLB, OBJ or PLY to a painted multicolour 3MF for AMS and MMU'],
  ['logo-to-3d', T('logo'), 'Logo to 3D', 'Colour sign, stamp or cookie cutter from any image'],
  ['parametric-parts', T('parts'), 'Parametric parts', 'Brackets, mounts, enclosures, hinges · STL and STEP'],
  ['resin-hollowing', T('hollow'), 'Resin hollowing', 'Hollow shell, drain holes and plugs: up to 70 % less resin'],
  ['gridfinity-generator', T('gridfinity'), 'Gridfinity generator', 'Bins, labels and baseplates for the workshop'],
  ['tolerance-test', T('tolerance'), 'Tolerance test', 'Find the right clearance for pins and fits'],
  ['print-quote', T('quote'), '3D print cost & time', 'Real slicing in your browser: time, filament, price'],
  ['3d-print-calculators', T('quote'), '3D print calculators', 'Cost, filament, e-steps, flow'],
  ['stl-surface-texture', T('texture'), 'Surface texture', 'Knurling, wood, leather, stones or your image on an STL, bed face kept flat'],
  ['openscad-customizer', T('openscad'), 'OpenSCAD customizer', 'Set the parameters of any .scad model and get the STL, in your browser'],
  ['home-fr', 'duo', 'Découper un STL, scanner un objet', 'Imprimez plus grand que votre plateau, et scannez en 3D avec des photos', 'fr'],
  ['home-en', 'duo', 'Split any STL, scan any object', 'Print bigger than your bed, and scan in 3D from photos', 'en'],
  ['home-de', 'duo', 'STL teilen, Objekte scannen', 'Größer drucken als das Druckbett, und 3D-Scans aus Fotos', 'de'],
  ['printers-fr', T('split'), 'Découper pour votre imprimante', `${PRINTER_PAGES.length} imprimantes : volume utile et nombre de pièces`, 'fr'],
  ['printers-en', T('split'), 'Split for your printer', `${PRINTER_PAGES.length} printers: usable volume and part counts`, 'en'],
  ['printers-de', T('split'), 'Teilen für Ihren Drucker', `${PRINTER_PAGES.length} Drucker: nutzbares Volumen und Teilezahl`, 'de'],
  ['guides-fr', T('natural'), 'Guides : imprimer en plusieurs pièces', 'Slicers, chevilles, aimants, collage, réparation', 'fr'],
  ['guides-en', T('natural'), 'Guides: print in several parts', 'Slicers, pins, magnets, gluing, repair', 'en'],
  ['guides-de', T('natural'), 'Anleitungen: in Teilen drucken', 'Slicer, Stifte, Magnete, Kleben, Reparatur', 'de'],
  ['research', 'research', 'Methods and references', 'Splitting, photogrammetry and image to 3D, with the papers and code behind them'],
  ...PRINTER_PAGES.map((p) => [`printer-${p.slug}`, T('split'), p.name, `${p.bed.join(' × ')} mm · split any model to fit`]),
  ['add-text-to-stl', T('surfacetext'), 'Text on a model', 'Emboss or engrave text or a logo, flat or wrapped on a curved surface'],
  ['3d-qr-code-generator', T('qrcode'), '3D printed QR codes', 'Wi-Fi, link and contact QR codes and signs, as a two-colour 3MF'],
  ['gcode-viewer', T('gcode'), 'G-code viewer', 'Every layer, speeds, print time and filament, read in your browser'],
];

const dataUrl = (file) => {
  const ext = file.split('.').pop();
  const type = ext === 'jpg' ? 'jpeg' : ext;
  return `data:image/${type};base64,${readFileSync(file).toString('base64')}`;
};

/** The scan and the reconstruction of public/museum/recon-compare.webp, each panel without its frame and captions. */
async function researchPictures() {
  const out = [];
  for (const [n, left] of [['scan', 99], ['recon', 618]]) {
    const f = `${CACHE}/recon-${n}.png`;
    await sharp('public/museum/recon-compare.webp').extract({ left, top: 81, width: 483, height: 488 }).png().toFile(f);
    out.push(f);
  }
  return out;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const html = (pic, title, sub, lang) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
@import url('https://fonts.googleapis.com/css2?family=Source+Serif+4:opsz,wght@8..60,600;8..60,700&family=Inter:wght@400;500&family=IBM+Plex+Mono:wght@500&display=swap');
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:#fff;font-family:Inter,sans-serif;display:flex;overflow:hidden;color:#14171c}
.text{width:540px;padding:56px 44px 50px 64px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:14px}.brand svg{width:50px;height:50px}
.word{display:flex;flex-direction:column;line-height:1}.word span{font:700 31px 'Source Serif 4',serif;letter-spacing:-.01em}
.word small{margin-top:6px;font:500 12.5px 'IBM Plex Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#6b6f76}
.over{font:500 14.5px 'IBM Plex Mono',monospace;letter-spacing:.09em;text-transform:uppercase;color:#1d3f72}
.rule{width:56px;height:3px;background:#1d3f72;margin:16px 0 22px}
h1{font:700 ${title.length > 40 ? 50 : title.length > 26 ? 56 : 62}px/1.06 'Source Serif 4',serif;letter-spacing:-.015em}
p{font-size:23px;line-height:1.38;color:#50555d;margin-top:18px}
.url{font:500 17px 'IBM Plex Mono',monospace;color:#1d3f72;letter-spacing:.03em}
.pic{flex:1;display:grid;place-items:center;background:#f4f3ef;border-left:1px solid #e4e1d8;overflow:hidden}
.pic>img{width:100%;height:auto}
.pair{display:flex;gap:18px;padding:0 26px}.pair figure{flex:1}.pair img{width:100%;display:block;background:#f4f3ef}
.pair figcaption{margin-top:12px;font:500 13.5px 'IBM Plex Mono',monospace;letter-spacing:.06em;text-transform:uppercase;color:#50555d;text-align:center}
.mosaic{display:grid;grid-template-columns:repeat(var(--c),1fr);gap:6px;width:100%;height:100%;padding:6px;background:#fff}
.mosaic img{width:100%;height:100%;object-fit:cover;display:block;background:#f4f3ef}
.mosaic.thumbs{--c:2;background:#e4e1d8;gap:1px;padding:0}.mosaic.thumbs img{object-fit:contain}.mosaic.photos{--c:4}
</style></head><body><div class="text">
<div class="brand">${ICON.replace('var(--accent)', '#1d3f72')}<div class="word"><span>SplitSTL</span></div></div>
<div><div class="over">${OVERLINE[lang]}</div><div class="rule"></div><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>
<div class="url">splitstl.com</div></div>${pic}</body></html>`;

const only = process.argv.slice(2);
mkdirSync('public/og', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [name, file, title, sub, lang = 'en'] of CARDS) {
  if (only.length && !only.some((o) => name.startsWith(o))) continue;
  let pic;
  const DUO = { fr: ['Découper', 'Scanner'], en: ['Split', 'Scan'], de: ['Teilen', 'Scannen'] }[lang];
  if (file === 'duo') pic = `<div class="pic"><div class="pair">${[T('split'), T('scan')].map((f, i) => `<figure><img src="${dataUrl(resolve(f))}"><figcaption>${DUO[i]}</figcaption></figure>`).join('')}</div></div>`;
  else if (file === 'research') {
    const [scan, recon] = await researchPictures();
    pic = `<div class="pic"><div class="pair"><figure><img src="${dataUrl(resolve(scan))}"><figcaption>Museum laser scan</figcaption></figure><figure><img src="${dataUrl(resolve(recon))}"><figcaption>From one photograph</figcaption></figure></div></div>`;
  }
  else if (file.mosaic) pic = `<div class="pic"><div class="mosaic thumbs">${file.mosaic.map((f) => `<img src="${dataUrl(resolve(f))}">`).join('')}</div></div>`;
  else pic = `<div class="pic"><img src="${dataUrl(resolve(file))}"></div>`;
  await page.setContent(html(pic, title, sub, lang), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `public/og/${name}.jpg`, type: 'jpeg', quality: 88 });
  console.log(`public/og/${name}.jpg`);
}
await browser.close();
