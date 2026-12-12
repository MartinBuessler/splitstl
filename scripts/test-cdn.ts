// The /cdn route of the API (server/cdn.ts): heavy files served from this PC instead of Firebase Hosting.
//   node scripts/run-ts.mjs scripts/test-cdn.ts                 checks against the build in dist/ (run vite build first)
//   node scripts/run-ts.mjs scripts/test-cdn.ts --site S A      serves dist/ on :S, with config.json → http://127.0.0.1:A
//   node scripts/run-ts.mjs scripts/test-cdn.ts --api A         serves /cdn on :A (and 404 for /api), like the backend
// The two servers are for scripts/e2e-cdn.mjs; no production API involved, no visit counted.
import express from 'express';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCdn } from '../server/cdn';

const DIST = 'dist';
const args = process.argv.slice(2);

function apiApp(cacheDir: string, log: (m: string) => void = () => {}) {
  const app = express();
  app.use('/cdn', createCdn(join(process.cwd(), DIST), cacheDir, log));
  app.use('/api', (_req, res) => void res.status(404).json({ error: 'not_found' }));
  return app;
}

if (args[0] === '--api') {
  const port = Number(args[1]);
  const cache = mkdtempSync(join(tmpdir(), 'cdn-cache-'));
  apiApp(cache, (m) => console.log(m)).listen(port, '127.0.0.1', () => console.log(`cdn test api on :${port}`));
} else if (args[0] === '--site') {
  const [port, apiPort] = [Number(args[1]), Number(args[2])];
  const app = express();
  app.get('/config.json', (_req, res) => void res.set('Cache-Control', 'no-store').json({ apiBase: `http://127.0.0.1:${apiPort}` }));
  app.use(express.static(DIST, { extensions: ['html'] }));
  app.listen(port, '127.0.0.1', () => console.log(`site on :${port}, api ${apiPort}`));
} else {
  let failed = false;
  const check = (ok: boolean, msg: string) => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
    if (!ok) failed = true;
  };
  const cache = mkdtempSync(join(tmpdir(), 'cdn-cache-'));
  const server = apiApp(cache).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/cdn`;
  const get = (p: string, headers: Record<string, string> = {}) => fetch(base + p, { headers });
  const bytes = async (r: Response) => new Uint8Array(await r.arrayBuffer()).length;

  try {
    const ping = await get('/ping');
    check(ping.ok && (await ping.json()).ok === true && ping.headers.get('access-control-allow-origin') === '*', 'ping answers, CORS open');

    const wasm = readdirSync(join(DIST, 'assets')).find((f) => /^ort-wasm-simd-threaded\.asyncify-.*\.wasm$/.test(f))!;
    const wasmSize = statSync(join(DIST, 'assets', wasm)).size;
    // undici's fetch decodes br/gzip itself: compare lengths through Content-Length.
    let r = await get('/assets/' + wasm, { 'accept-encoding': 'br' });
    check(r.ok && r.headers.get('content-type') === 'application/wasm' && !r.headers.get('content-encoding'), 'first request: plain wasm while the copies are made');
    check((await bytes(r)) === wasmSize, `plain wasm complete (${wasmSize} bytes)`);
    check(/immutable/.test(r.headers.get('cache-control') || ''), 'hashed assets cached as immutable');
    for (let i = 0; i < 120; i++) {
      r = await get('/assets/' + wasm, { 'accept-encoding': 'gzip, deflate, br' });
      if (r.headers.get('content-encoding')) break;
      await r.arrayBuffer();
      await new Promise((ok) => setTimeout(ok, 500));
    }
    const brLen = Number(r.headers.get('content-length'));
    check(r.headers.get('content-encoding') === 'br' && brLen > 0 && brLen < wasmSize / 3, `brotli copy served (${wasmSize} → ${brLen} bytes)`);
    check((await bytes(r)) === wasmSize, 'brotli copy decodes to the original size');
    r = await get('/assets/' + wasm, { 'accept-encoding': 'gzip' });
    check(r.headers.get('content-encoding') === 'gzip' && (await bytes(r)) === wasmSize, 'gzip copy for clients without brotli');
    r = await get('/assets/' + wasm, { 'accept-encoding': 'identity' });
    check(!r.headers.get('content-encoding') && (await bytes(r)) === wasmSize, 'plain file when no encoding is accepted');

    const model = '/models/' + readdirSync(join(DIST, 'models'))[0] + '/onnx/model_quantized.onnx';
    r = await get(model, { 'accept-encoding': 'br' });
    check(r.ok && r.headers.get('content-type') === 'application/octet-stream', `model served (${model})`);
    await r.arrayBuffer();

    const video = await get('/museum/print-statue.mp4', { range: 'bytes=0-99' });
    check(video.status === 206 && (await bytes(video)) === 100 && video.headers.get('content-type') === 'video/mp4', 'video: Range answered with 206');
    check(/max-age=3600/.test(video.headers.get('cache-control') || ''), 'media cached for an hour (unversioned names)');

    const gz = await get('/showcase/david-preview.stl.gz', { 'accept-encoding': 'br' });
    check(gz.ok && !gz.headers.get('content-encoding') && (await bytes(gz)) === statSync(join(DIST, 'showcase/david-preview.stl.gz')).size, 'gzipped example passed as is');

    for (const bad of ['/index.html', '/en/index.html', '/models/../index.html', '/models/%2e%2e/%2e%2e/package.json', '/config.json', '/assets/../../.env', '/models/nothing.onnx']) {
      const b = await get(bad);
      check(b.status === 404 || b.status === 400, `refused: ${bad} (${b.status})`);
    }
    const post = await fetch(base + '/assets/' + wasm, { method: 'POST' });
    check(post.status === 405, 'POST refused');
  } finally {
    server.close();
    rmSync(cache, { recursive: true, force: true });
  }
  console.log(failed ? 'SOME CHECKS FAILED' : 'ALL PASS');
  process.exit(failed ? 1 : 0);
}
