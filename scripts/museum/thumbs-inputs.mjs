// Fetches the public-domain SMK inputs of the tool pictures into node_modules/.cache/museum-stl/:
// sculpture STLs ("small" files, CORS open) and photos from scripts/content/museum-library.json, and two paintings
// (Købke KMS1767 for the lithophane, Hammershøi KMS3352 for the photo relief, Eckersberg KMS1776 as an alternative).
//   node scripts/museum/thumbs-inputs.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const D = 'node_modules/.cache/museum-stl';
mkdirSync(D, { recursive: true });
const lib = JSON.parse(readFileSync('scripts/content/museum-library.json', 'utf8'));
const get = async (url, file) => {
  if (existsSync(file)) return;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  console.log('fetched', file);
};
for (const id of ['KAS434', 'KAS353', 'KAS2232', 'DEP439', 'KAS635', 'KAS1074']) {
  const s = lib.find((x) => x.id === id);
  await get(s.stl.url, `${D}/${id}.stl`);
  await get(s.image, `${D}/${id}.jpg`);
}
const PAINTINGS = {
  KMS3352: 'https://iip-thumb.smk.dk/iiif/jp2/pn89d956v_KMS3352-cropped.tif.jp2/full/!1024,/0/default.jpg',
  KMS1767: 'https://iip-thumb.smk.dk/iiif/jp2/rj430761v_KMS1767.tif.reconstructed.tif.jp2/full/!1024,/0/default.jpg',
  KMS1776: 'https://iip-thumb.smk.dk/iiif/jp2/n009w5258_KMSKMS1776.tif.reconstructed.tif.jp2/full/!1024,/0/default.jpg',
};
for (const [id, url] of Object.entries(PAINTINGS)) await get(url, `${D}/${id}.jpg`);
await sharp(`${D}/KMS3352.jpg`).extract({ left: 95, top: 90, width: 845, height: 1060 }).png().toFile(`${D}/ida.png`);
await sharp(`${D}/KMS1776.jpg`).png().toFile(`${D}/colosseum.png`);
console.log('inputs ready in', D);
// Lithophane: Købke, "Julius Eckersberg as a boy in Eckersberg's studio" (SMK KMS1767), the boy and his drawing,
// levels stretched (a lithophane wants the full range from black to white).
await sharp(`${D}/KMS1767.jpg`).extract({ left: 200, top: 130, width: 700, height: 860 }).greyscale().normalise({ lower: 1, upper: 99 }).png().toFile(`${D}/kobke-litho.png`);
