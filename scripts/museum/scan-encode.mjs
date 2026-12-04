// Encodes the frames of scan-render.mjs into the website files public/scan/* and writes scan-metrics.json.
// usage: node scripts/museum/scan-encode.mjs FRAME_DIR ASSET_DIR [OUT_DIR=public/scan] [--fps 15] [--gif-fps 12]
// Whole chain (real AliceVision result, no GPU): see the header of scan-assets.mjs.
// Outputs: scan-figure.mp4 / .gif / .webp (poster), scan-figure-notext.mp4 / .gif, scan-model.webp, scan-print.webp,
// scan-photos.webp (8 of the input photos, upright, 2 x 4), scan-metrics.json.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const [frames, assets, out = 'public/scan'] = pos;
const fps = Number(opt('fps', 15));
const gifFps = Number(opt('gif-fps', 12));
const ffmpeg = process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe';
const cfg = JSON.parse(readFileSync(join(assets, 'config.json'), 'utf8'));
const cams = JSON.parse(readFileSync(join(assets, 'cameras.json'), 'utf8')).cameras;
mkdirSync(out, { recursive: true });
const ff = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const size = (f) => `${(statSync(f).size / 1024).toFixed(0)} KB`;

for (const [dir, name] of [['text', 'scan-figure'], ['notext', 'scan-figure-notext']]) {
  const src = join(frames, dir, 'f%04d.png');
  const mp4 = join(out, `${name}.mp4`);
  ff(['-framerate', String(fps), '-i', src, '-vf', 'scale=800:-2:flags=lanczos,fps=30',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
  console.log(mp4, size(mp4));
  const gif = join(out, `${name}.gif`);
  ff(['-framerate', String(fps), '-i', src, '-vf',
    `fps=${gifFps},scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    '-loop', '0', gif]);
  console.log(gif, size(gif));
}

const webp = async (input, file, width, quality = 84) => {
  await sharp(input).resize({ width }).webp({ quality }).toFile(join(out, file));
  console.log(join(out, file), size(join(out, file)));
};
// Poster: the camera ring around the finished model (text frame).
await webp(join(frames, 'text', `f${String(Math.round(5.6 * fps)).padStart(4, '0')}.png`), 'scan-figure.webp', 800);
await webp(join(frames, 'model.png'), 'scan-model.webp', 800);
await webp(join(frames, 'print.png'), 'scan-print.webp', 1000);

// Contact sheet: 8 aligned photos spread around the object (by camera azimuth), turned upright.
// Side views only (optical axis less than ~50 degrees from horizontal); turned +-90 so world up points up.
const byAz = cams.filter((c) => Math.abs(c.R[2][2]) < 0.75)
  .map((c) => ({ image: c.image, az: Math.atan2(c.C[1], c.C[0]), z: c.C[2], rot: c.R[0][2] > 0 ? 270 : 90 })).sort((a, b) => a.az - b.az);
const pick = [];
for (let k = 0; k < 8; k++) {
  const want = -Math.PI + (k + 0.5) * (Math.PI / 4);
  const free = byAz.filter((c) => !pick.includes(c));
  pick.push(free.reduce((b, c) => (Math.abs(c.az - want) < Math.abs(b.az - want) ? c : b)));
}
const TW = 240, TH = Math.round(TW * 1885 / 1061), G = 8;
const tiles = await Promise.all(pick.map(async (c, i) => ({
  input: await sharp(join(assets, 'photos', c.image)).rotate(c.rot).resize(TW, TH, { fit: 'cover' }).toBuffer(),
  left: (i % 4) * (TW + G), top: Math.floor(i / 4) * (TH + G),
})));
await sharp({ create: { width: 4 * TW + 3 * G, height: 2 * TH + G, channels: 3, background: '#ffffff' } })
  .composite(tiles).webp({ quality: 78 }).toFile(join(out, 'scan-photos.webp'));
console.log(join(out, 'scan-photos.webp'), size(join(out, 'scan-photos.webp')), pick.map((p) => p.image).join(' '));

const metrics = {
  photos: cfg.photos, aligned: cfg.used, seconds: cfg.seconds, faces: cfg.faces, watertight: cfg.watertight,
  heightMm: cfg.size[2], widthMm: cfg.size[0], depthMm: cfg.size[1], volumeCm3: cfg.volume, quality: cfg.quality,
  gpu: 'RTX 4070 Ti SUPER', engine: 'AliceVision (Meshroom 2025.1.0)', credit: cfg.credit,
};
writeFileSync(join(out, 'scan-metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
console.log(metrics);
