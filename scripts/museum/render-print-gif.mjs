// Renders the "print a museum statue with a small printer" animation frame by frame (deterministic time)
// in headless Chromium (SwiftShader WebGL), with and without captions, then encodes GIF / MP4 / WebM / WebP.
//
// 1. node scripts/run-ts.mjs scripts/museum/split-statue.ts <venus.stl> <work>/split 600 bambu-a1mini both
// 2. node scripts/museum/render-print-gif.mjs <work>/split/natural <work>/frames [fps=30] [width=1280] [height=800] [--only=t1,t2,…] [--encode-only]
//    Frames land in <work>/frames/{text,notext}/f0000.png; outputs go to public/museum/.
//    --only renders single stills at the given times (seconds) into <work>/frames/still-<t>.png for checking.
// The scene is scripts/museum/print-statue.html, served through Playwright routes (no local server, no network but Google Fonts).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const [dataDir, workDir, fpsArg = '30', wArg = '1280', hArg = '800'] = args;
if (!dataDir || !workDir) throw new Error('usage: render-print-gif.mjs <splitDir> <workDir> [fps] [w] [h] [--only=t,…] [--encode-only]');
const fps = Number(fpsArg), W = Number(wArg), H = Number(hArg);
const ROOT = resolve('.');
const FFMPEG = existsSync('C:/ffmpeg/bin/ffmpeg.exe') ? 'C:/ffmpeg/bin/ffmpeg.exe' : 'ffmpeg';
const OUT = join(ROOT, 'public', 'museum');
mkdirSync(OUT, { recursive: true });
const types = { '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.bin': 'application/octet-stream' };

async function openScene(w, h) {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text()); });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.route('http://museum.local/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    let file;
    if (p === '/' || p === '/index.html') file = join(ROOT, 'scripts/museum/print-statue.html');
    else if (p.startsWith('/three/')) file = join(ROOT, 'node_modules/three', p.slice(7));
    else if (p.startsWith('/data/')) file = join(dataDir, p.slice(6));
    else if (p === '/whole.bin') file = join(dataDir, '..', 'whole.bin');
    if (!file || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': types[extname(file)] ?? 'application/octet-stream' } });
  });
  await page.goto('http://museum.local/index.html');
  await page.waitForFunction(() => window.READY === true, null, { timeout: 60000 });
  return { browser, page };
}

async function render() {
  const { browser, page } = await openScene(W, H);
  const total = await page.evaluate(() => window.TOTAL);
  console.log(`timeline ${total.toFixed(2)} s`);
  if (flags.only) {
    for (const t of String(flags.only).split(',').map(Number)) {
      await page.evaluate((t) => window.setT(t), t);
      await page.screenshot({ path: join(workDir, `still-${t}.png`) });
      console.log('still', t);
    }
    await browser.close();
    return total;
  }
  const n = Math.round(total * fps);
  for (const d of ['text', 'notext']) { rmSync(join(workDir, d), { recursive: true, force: true }); mkdirSync(join(workDir, d), { recursive: true }); }
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.setT(t), i / fps);
    const name = `f${String(i).padStart(4, '0')}.png`;
    await page.evaluate(() => window.setNoText(false));
    await page.screenshot({ path: join(workDir, 'text', name) });
    await page.evaluate(() => window.setNoText(true));
    await page.screenshot({ path: join(workDir, 'notext', name) });
    if (i % 20 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000 / (i + 1)).toFixed(2)} s/frame)`);
  }
  await browser.close();
  return total;
}

function ff(...a) { execFileSync(FFMPEG, ['-y', '-loglevel', 'error', ...a], { stdio: 'inherit' }); }
const size = (f) => `${(statSync(f).size / 1024 / 1024).toFixed(2)} MB`;

async function encode() {
  const inText = join(workDir, 'text', 'f%04d.png'), inNo = join(workDir, 'notext', 'f%04d.png');
  // GIFs: 800×500, 15 fps, palette per clip.
  const gif = (input, out, w, gfps) => {
    const pal = join(workDir, 'palette.png');
    const vf = `fps=${gfps},scale=${w}:-1:flags=lanczos`;
    ff('-framerate', String(fps), '-i', input, '-vf', `${vf},palettegen=max_colors=256:stats_mode=diff`, pal);
    ff('-framerate', String(fps), '-i', input, '-i', pal, '-lavfi', `${vf}[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle`, '-loop', '0', out);
  };
  for (const [input, name] of [[inText, 'print-statue.gif'], [inNo, 'print-statue-notext.gif']]) {
    const out = join(OUT, name);
    // largest size that stays under 6 MB
    let w, gfps;
    for ([w, gfps] of [[800, 15], [800, 12], [720, 12], [640, 12], [560, 10]]) {
      gif(input, out, w, gfps);
      if (statSync(out).size <= 6 * 1024 * 1024) break;
    }
    console.log(name, size(out), `${w}px ${gfps} fps`);
  }
  ff('-framerate', String(fps), '-i', inText, '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(OUT, 'print-statue.mp4'));
  ff('-framerate', String(fps), '-i', inNo, '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(OUT, 'print-statue-notext.mp4'));
  try {
    ff('-framerate', String(fps), '-i', inText, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '34', '-row-mt', '1', '-pix_fmt', 'yuv420p', join(OUT, 'print-statue.webm'));
  } catch (e) { console.log('webm skipped', e.message); }
  for (const f of ['print-statue.mp4', 'print-statue-notext.mp4', 'print-statue.webm']) if (existsSync(join(OUT, f))) console.log(f, size(join(OUT, f)));
}

async function stills(total) {
  // poster = first frame (whole statue next to the printer), stills at fixed story moments (notext frames, captions-free)
  const frame = (t, dir = 'notext') => join(workDir, dir, `f${String(Math.min(Math.round(t * fps), Math.round(total * fps) - 1)).padStart(4, '0')}.png`);
  const T = JSON.parse(readFileSync(join(workDir, 'times.json'), 'utf8'));
  await sharp(frame(0, 'text')).resize(1280).webp({ quality: 86 }).toFile(join(OUT, 'print-statue.webp'));
  // stills: rendered again at 1600×1000 without captions, cropped 4:3 around the content (non-white columns), 1200×900
  const { browser, page } = await openScene(1600, 1000);
  await page.evaluate(() => window.setNoText(true));
  const crop = async (t, out, dx = 0) => {
    await page.evaluate(([t, dx]) => { window.CAM_DX = dx; window.setT(t); }, [t, dx]);
    const buf = await page.screenshot();
    const { data, info } = await sharp(buf).greyscale().raw().toBuffer({ resolveWithObject: true });
    let x0 = info.width, x1 = 0;
    for (let y = 0; y < info.height; y += 2) for (let x = 0; x < info.width; x++) if (data[y * info.width + x] < 165) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    const cw = Math.round(info.height * 4 / 3);
    const left = Math.max(0, Math.min(info.width - cw, Math.round((x0 + x1) / 2 - cw / 2)));
    await sharp(buf).extract({ left, top: 0, width: cw, height: info.height }).resize(1200, 900).webp({ quality: 88 }).toFile(join(OUT, out));
  };
  await crop(T.whole, 'print-statue-whole.webp');
  await crop(T.exploded, 'print-statue-exploded.webp', -150);
  await crop(T.bed, 'print-statue-bed.webp');
  await browser.close();
  for (const f of ['print-statue.webp', 'print-statue-whole.webp', 'print-statue-exploded.webp', 'print-statue-bed.webp']) console.log(f, size(join(OUT, f)));
}

mkdirSync(workDir, { recursive: true });
let total;
if (!flags['encode-only']) total = await render();
if (!flags.only) {
  if (total) {
    // story moments for the stills, recomputed from the page timeline constants
    const T = { whole: 1.05, exploded: 4.0, bed: Number(flags.bedT ?? 5.6) };
    if (flags.explodedT) T.exploded = Number(flags.explodedT);
    if (flags.wholeT) T.whole = Number(flags.wholeT);
    (await import('node:fs')).writeFileSync(join(workDir, 'times.json'), JSON.stringify({ ...T, total }));
  }
  const total2 = JSON.parse(readFileSync(join(workDir, 'times.json'), 'utf8')).total;
  await encode();
  await stills(total2);
}
