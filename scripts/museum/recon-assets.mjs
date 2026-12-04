// Gathers the render inputs of recon-page.html from recon-align.py's output.
// usage: node scripts/museum/recon-assets.mjs ALIGN_DIR PHOTO.jpg ASSET_DIR [--photos 1] [--front-az 0]
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const [align, photo, out] = argv;
await mkdir(out, { recursive: true });
const m = JSON.parse(await readFile(join(align, 'metrics.json'), 'utf8'));
await copyFile(join(align, 'scan-lo.stl'), join(out, 'scan.stl'));
await copyFile(join(align, 'recon-aligned-lo.stl'), join(out, 'recon.stl'));
await copyFile(join(align, 'recon-aligned-wire.stl'), join(out, 'wire.stl'));
await copyFile(join(align, 'points.bin'), join(out, 'points.bin'));
await copyFile(photo, join(out, 'photo.jpg'));
const photos = Number(opt('photos', 1));
const fmt = (x, d = 1) => x.toFixed(d);
const cfg = {
  center: m.center,
  height: m.scan_height_mm,
  frontAz: Number(opt('front-az', 0)),
  photos,
  duration: 11.6,
  phases: { b: 1.8, c: 4.0, d: 9.0, end: 11.6 },
  metricHtml: `Chamfer distance <b>${fmt(m.chamfer_pct_height)} %</b> of height &nbsp;·&nbsp; F-score <b>${fmt(m.fscore, 2)}</b> at 2 % &nbsp;·&nbsp; 95 % of points within <b>${fmt(m.p95_pct_height)} %</b>`,
  credit: 'Michelangelo, <i>Head of David</i> · plaster cast, SMK KAS2232 · photograph and scan: SMK, public domain',
};
await writeFile(join(out, 'config.json'), JSON.stringify(cfg, null, 2));
console.log(cfg.metricHtml);
