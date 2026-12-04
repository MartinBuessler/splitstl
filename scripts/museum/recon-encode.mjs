// Encodes the frames of recon-render.mjs into the website files (public/museum/recon-*).
// usage: node scripts/museum/recon-encode.mjs FRAME_DIR ASSET_DIR PHOTO_FULL.jpg [OUT_DIR=public/museum] [--fps 15]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
const [frames, assets, photoFull, out = 'public/museum'] = pos;
const fps = Number(opt('fps', 15));
const ffmpeg = process.env.FFMPEG || 'C:/ffmpeg/bin/ffmpeg.exe';
const cfg = JSON.parse(readFileSync(join(assets, 'config.json'), 'utf8'));
mkdirSync(out, { recursive: true });
const ff = (args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const size = (f) => `${(statSync(f).size / 1024).toFixed(0)} KB`;

for (const [dir, name] of [['text', 'recon-4views'], ['notext', 'recon-4views-notext']]) {
  const gif = join(out, `${name}.gif`);
  ff(['-framerate', String(fps), '-i', join(frames, dir, 'f%04d.png'), '-vf',
    'scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle',
    '-loop', '0', gif]);
  console.log(gif, size(gif));
}
const mp4 = join(out, 'recon-4views.mp4');
ff(['-framerate', String(fps), '-i', join(frames, 'text', 'f%04d.png'), '-vf', 'scale=800:-2:flags=lanczos,fps=30',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
console.log(mp4, size(mp4));

// Stills, cropped from the 2x frames (layout values from recon-page.html).
const P = cfg.phases, SEG = (P.d - P.c) / 4, S = 2;
const at = (t, dir = 'text') => join(frames, dir, `f${String(Math.round(t * fps)).padStart(4, '0')}.png`);
const crop = (r) => ({ left: r.x * S - 6, top: r.y * S - 6, width: r.w * S + 12, height: r.h * S + 12 });
const webp = async (input, file, extract, width) => {
  let img = sharp(input);
  if (extract) img = img.extract(extract);
  if (width) img = img.resize({ width });
  await img.webp({ quality: 86 }).toFile(join(out, file));
  console.log(join(out, file), size(join(out, file)));
};
await webp(at(P.c + SEG * 3 + 0.25), 'recon-4views.webp', null, 800);
await webp(at(P.c - 0.8, 'notext'), 'recon-views.webp', crop({ x: 240, y: 52, w: 510, h: 386 }));
await webp(at(P.end - 1.0, 'notext'), 'recon-model.webp', crop({ x: 410, y: 52, w: 326, h: 330 }));
await webp(at(P.end - 1.0), 'recon-compare.webp', null, 1200);
const meta = await sharp(photoFull).metadata();
await webp(photoFull, 'recon-photo.webp', { left: 60, top: 170, width: 1930, height: Math.min(2895, meta.height - 170) }, 667);
