// Heavy static files served from this PC through the tunnel (/cdn/<path>), so Firebase Hosting (Spark plan: 10 GB
// a month) only carries the pages. The browser asks for them here first and falls back to the site itself when the
// PC is off (src/client/cdn.ts). Same files as the deployed site: they come from the build in config.staticDir.
//
// Files that compress (WebAssembly, ONNX models, scripts, fonts) get a brotli and a gzip copy in <cacheDir>, made
// once in the background and keyed by content hash, so the home upload carries what Firebase would have sent.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { Request, Response } from 'express';

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

/** Folders the client may fetch from here. Pages are never served by this route. */
const PREFIXES = ['models/', 'assets/', 'openscad/', 'museum/', 'scan/', 'showcase/', 'samples/'];
const TYPES: Record<string, string> = {
  '.onnx': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.gz': 'application/gzip',
  '.glb': 'model/gltf-binary',
  '.stl': 'model/stl',
};
const COMPRESSIBLE = new Set(['.onnx', '.wasm', '.mjs', '.js', '.json', '.txt', '.ttf', '.stl', '.glb']);
/** Folders whose names carry a version or a content hash: their files never change. */
const IMMUTABLE = ['models/', 'assets/', 'openscad/'];

interface Variants {
  br: string | null;
  gz: string | null;
}

export function createCdn(staticDir: string, cacheDir: string, log: (m: string) => void) {
  mkdirSync(cacheDir, { recursive: true });
  // Copies not used for 30 days belong to old builds.
  for (const f of readdirSync(cacheDir)) {
    const p = join(cacheDir, f);
    try {
      if (Date.now() - statSync(p).mtimeMs > 30 * 864e5) unlinkSync(p);
    } catch {
      /* in use or gone */
    }
  }

  /** Per file (path + size + mtime): its compressed copies once they exist, or the job making them. */
  const known = new Map<string, Variants | Promise<Variants>>();
  let chain: Promise<unknown> = Promise.resolve();

  async function makeVariants(file: string): Promise<Variants> {
    const data = await readFile(file);
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 32);
    const out: Variants = { br: null, gz: null };
    const skip = join(cacheDir, hash + '.skip');
    if (existsSync(skip)) return out;
    for (const enc of ['br', 'gz'] as const) {
      const p = join(cacheDir, `${hash}.${enc}`);
      if (!existsSync(p)) {
        const t0 = Date.now();
        const z =
          enc === 'br'
            ? await brotli(data, {
                params: {
                  [zlib.constants.BROTLI_PARAM_QUALITY]: 9,
                  [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
                  [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length,
                },
              })
            : await gzip(data, { level: 9 });
        // Not worth an encoded response when it saves less than 5 %.
        if (z.length > data.length * 0.95) {
          writeFileSync(skip, '');
          return { br: null, gz: null };
        }
        writeFileSync(p + '.tmp', z);
        renameSync(p + '.tmp', p);
        log(`[cdn] ${enc} ${file.slice(staticDir.length + 1)}: ${(data.length / 1e6).toFixed(1)} → ${(z.length / 1e6).toFixed(1)} MB in ${Date.now() - t0} ms`);
      }
      out[enc] = p;
    }
    return out;
  }

  function variants(file: string, size: number, mtime: number): Variants | null {
    const key = `${file}|${size}|${mtime}`;
    const v = known.get(key);
    if (v && !(v instanceof Promise)) return v;
    if (!v) {
      // One file at a time: big models take a few seconds of CPU each.
      const job = (chain = chain.then(() => makeVariants(file))) as Promise<Variants>;
      known.set(key, job);
      job.then(
        (r) => known.set(key, r),
        (e) => {
          known.delete(key);
          log(`[cdn] compress failed for ${file}: ${(e as Error).message}`);
        },
      );
    }
    return null; // plain file until the copies are ready
  }

  // Make the copies of the big files soon after start, so the first visitor after a deploy gets them too.
  setTimeout(() => {
    const walk = (dir: string): string[] =>
      existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : [];
    const big = [...walk(join(staticDir, 'models')), ...walk(join(staticDir, 'openscad')), ...walk(join(staticDir, 'assets')).filter((f) => f.endsWith('.wasm'))];
    for (const f of big) {
      try {
        const st = statSync(f);
        if (COMPRESSIBLE.has(extname(f).toLowerCase()) && st.size > 256 * 1024) variants(f, st.size, st.mtimeMs);
      } catch {
        /* gone */
      }
    }
  }, 20_000).unref();

  /** Express handler, mounted with app.use('/cdn', …). */
  return function cdn(req: Request, res: Response) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Timing-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD');
      res.setHeader('Access-Control-Allow-Headers', 'Range');
      res.setHeader('Access-Control-Max-Age', '86400');
      return void res.sendStatus(204);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.sendStatus(405);
    let rel: string;
    try {
      rel = decodeURIComponent(req.path.replace(/^\/+/, '')); // mounted on /cdn
    } catch {
      return void res.sendStatus(400);
    }
    if (rel === 'ping') {
      res.setHeader('Cache-Control', 'no-store');
      return void res.json({ ok: true });
    }
    const clean = normalize(rel).split(sep).join('/');
    const ext = extname(clean).toLowerCase();
    if (clean.includes('..') || clean.startsWith('/') || !PREFIXES.some((p) => clean.startsWith(p)) || !TYPES[ext]) {
      return void res.sendStatus(404);
    }
    const file = join(staticDir, clean);
    let st;
    try {
      st = statSync(file);
    } catch {
      return void res.sendStatus(404);
    }
    if (!st.isFile()) return void res.sendStatus(404);

    res.setHeader('Content-Type', TYPES[ext]);
    res.setHeader('Cache-Control', IMMUTABLE.some((p) => clean.startsWith(p)) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    res.setHeader('Vary', 'Accept-Encoding');

    const accept = String(req.headers['accept-encoding'] ?? '');
    const v = COMPRESSIBLE.has(ext) && !req.headers.range ? variants(file, st.size, st.mtimeMs) : null;
    const enc = v?.br && /\bbr\b/.test(accept) ? 'br' : v?.gz && /\bgzip\b/.test(accept) ? 'gz' : null;
    if (v && enc) {
      const path = v[enc]!;
      try {
        const now = new Date();
        utimesSync(path, now, now);
        const size = statSync(path).size;
        res.setHeader('Content-Encoding', enc === 'br' ? 'br' : 'gzip');
        res.setHeader('Content-Length', String(size));
        res.setHeader('ETag', `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}-${enc}"`);
        if (req.headers['if-none-match'] === res.getHeader('ETag')) return void res.status(304).end();
        if (req.method === 'HEAD') return void res.end();
        createReadStream(path).on('error', () => res.destroy()).pipe(res);
        return;
      } catch {
        /* copy pruned meanwhile: plain file */
        res.removeHeader('Content-Encoding');
        res.removeHeader('Content-Length');
      }
    }
    // Plain file: Range requests (video), ETag and Last-Modified from send.
    res.sendFile(file, { dotfiles: 'deny', cacheControl: false }, (err) => {
      if (err && !res.headersSent) res.sendStatus(404);
    });
  };
}
