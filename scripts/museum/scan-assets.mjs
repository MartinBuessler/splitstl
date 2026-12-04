// Gathers the render inputs of scan-page.html (the "Photo scan" home-page figure) from a finished, real scan.
// No GPU: it only reads the output and the kept AliceVision work folder of gpu/scan.py.
//
// Regenerate the whole figure (Buddha dataset, AliceVision, CC BY 4.0, 40 photos at 2 MP, quality standard):
//   1. E:\PortraitChessCNC\venv311\Scripts\python.exe scripts/museum/scan-cameras.py ^
//        E:\SplitSTL\scan-test\work-std\scan-d7dbf7d6068b E:\SplitSTL\scan-test\out-standard-40x2MP\scan.stl SCRATCH\cameras.json
//   2. node scripts/museum/scan-assets.mjs E:\SplitSTL\scan-test\out-standard-40x2MP ^
//        E:\SplitSTL\scan-test\work-std\scan-d7dbf7d6068b\images SCRATCH\cameras.json ASSET_DIR
//   3. node scripts/museum/scan-render.mjs ASSET_DIR FRAME_DIR          (frames + stills, headless Chromium)
//   4. node scripts/museum/scan-encode.mjs FRAME_DIR ASSET_DIR public/scan   (MP4, GIF, WebP)
//
// usage: node scripts/museum/scan-assets.mjs SCAN_OUT_DIR IMAGES_DIR CAMERAS_JSON ASSET_DIR
// SCAN_OUT_DIR holds scan.stl, preview.stl and report.json; IMAGES_DIR the photos as AliceVision saw them (img_NNN.jpg).
// Writes ASSET_DIR/{scan.stl, preview.stl, cameras.json, config.json, photos/img_NNN.jpg (small)}.
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const [outDir, imgDir, camFile, assets] = process.argv.slice(2);
if (!assets) throw new Error('usage: node scripts/museum/scan-assets.mjs SCAN_OUT_DIR IMAGES_DIR CAMERAS_JSON ASSET_DIR');
await mkdir(join(assets, 'photos'), { recursive: true });
const report = JSON.parse(await readFile(join(outDir, 'report.json'), 'utf8'));
const cams = JSON.parse(await readFile(camFile, 'utf8'));
await copyFile(join(outDir, 'scan.stl'), join(assets, 'scan.stl'));
await copyFile(join(outDir, 'preview.stl'), join(assets, 'preview.stl'));
await copyFile(camFile, join(assets, 'cameras.json'));
const images = (await readdir(imgDir)).filter((f) => /\.jpe?g$/i.test(f)).sort();
for (const f of images) {
  await sharp(join(imgDir, f)).resize({ width: 320 }).jpeg({ quality: 82 }).toFile(join(assets, 'photos', f));
}
const r = report.result;
const aligned = new Set(cams.cameras.map((c) => c.image));
const cfg = {
  images,
  aligned: images.filter((f) => aligned.has(f)),
  photos: r.images_total,
  used: r.images_used,
  seconds: r.seconds,
  faces: r.faces,
  watertight: r.watertight,
  size: r.size_mm,
  volume: r.volume_cm3,
  quality: r.quality,
  duration: 10,
  credit: 'Photos: Buddha dataset, AliceVision, CC BY 4.0',
};
if (cfg.aligned.length !== cfg.used) console.warn(`warning: ${cfg.aligned.length} cameras vs ${cfg.used} images used in report.json`);
await writeFile(join(assets, 'config.json'), JSON.stringify(cfg, null, 2));
console.log(`${images.length} photos, ${cfg.aligned.length} aligned, ${r.faces} faces, ${r.size_mm.join(' x ')} mm`);
