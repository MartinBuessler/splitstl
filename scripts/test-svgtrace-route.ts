// AI tracing route of the logo → 3D page (server/svgtrace.ts) with the real tool-job store, GPU queue and user store,
// and scripts/svgtrace-stub.py instead of the GPU: sign-in, bad images, the free first try (given back on failure),
// credits spent and refunded, the daily cap, the `kind` parameter, the SVG returned, the image deleted after the job.
//   node scripts/run-ts.mjs scripts/test-svgtrace-route.ts            (paid-mode checks, then exits)
//   node scripts/run-ts.mjs scripts/test-svgtrace-route.ts --serve    (free mode: also serves dist/ on 8895 for a browser check
//                                                                       of /tools/logo-to-3d.html)
// GPU_PY overrides the Python that runs the stub (default: the shared gpu/.venv of the main checkout).
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const serve = process.argv.includes('--serve');
const DATA = resolve(process.env.DATA_DIR || 'E:/SplitSTL/tmp/data-test-svgtrace');
Object.assign(process.env, {
  DATA_DIR: DATA,
  PAYMENT_MODE: serve ? 'free' : 'stripe',
  AUTH_ENABLED: 'false',
  VRAM_GUARD: 'false',
  SVG_TRACE_SCRIPT: 'scripts/svgtrace-stub.py',
  SVG_TRACE_PYTHON: process.env.GPU_PY || 'E:/Coding/3Dscaler/gpu/.venv/Scripts/python.exe',
  SVG_TRACE_PER_DAY: '2',
});
rmSync(DATA, { recursive: true, force: true });

const express = (await import('express')).default;
const { DEFAULT_PRICING } = await import('../src/shared/pricing');
const { config } = await import('../server/config');
const { gpuQueue, cpuQueue } = await import('../server/tasks');
const { ToolJobStore } = await import('../server/toolJobs');
const { UserStore } = await import('../server/users');
const { dropSvgTraceImage, mountSvgTrace, svgTraceAvailable, svgTraceConfig } = await import('../server/svgtrace');

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

const users = new UserStore();
// Same failure handling as server/index.ts: credits or the free try back, image deleted.
const toolJobs = new ToolJobStore({ gpu: gpuQueue, cpu: cpuQueue }, (job) => {
  if (job.credits && job.uid) {
    users.refundCredits(users.get(job.uid), job.credits);
    job.credits = undefined;
  }
  if (job.tool === 'svgtrace' && job.paidVia === 'first_free' && job.uid) {
    const u = users.get(job.uid);
    u.freeSvgUsedAt = undefined;
    users.save(u);
    job.paidVia = undefined;
  }
  if (job.tool === 'svgtrace') dropSvgTraceImage(join(config.dataDir, 'tools', job.id));
});
const imageExt = (b: Buffer) =>
  b.length < 16 ? null : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
const headerParams = (req: import('express').Request) => {
  try {
    return JSON.parse(Buffer.from(String(req.headers['x-params'] || 'e30'), 'base64url').toString('utf8'));
  } catch {
    return {};
  }
};

const app = express();
mountSvgTrace(app, {
  log: () => {},
  fail: (res, status, code) => void res.status(status).json({ error: code }),
  who: (req) => (serve ? { uid: 'local' } : req.headers['x-test-user'] ? { uid: String(req.headers['x-test-user']), email: `${req.headers['x-test-user']}@example.test` } : null),
  users, toolJobs, imageExt, headerParams,
  refreshSub: async () => {},
  includedCredits: () => 0,
});
app.get('/api/tools/jobs/:id', (req, res) => {
  const job = toolJobs.get(String(req.params.id));
  return job ? res.json(toolJobs.publicView(job)) : res.status(404).json({ error: 'not_found' });
});
app.get('/api/tools/jobs/:id/files/:name', (req, res) => {
  const job = toolJobs.get(String(req.params.id));
  const p = job && toolJobs.file(job, String(req.params.name));
  return p ? res.sendFile(p) : res.status(404).json({ error: 'not_found' });
});
app.get('/api/health', (_req, res) =>
  res.json({
    ok: true, version: 'test', paymentMode: config.paymentMode, authEnabled: false, currency: 'eur', pricing: { ...DEFAULT_PRICING, svgTraceCredits: svgTraceConfig.credits },
    gpuRepair: false, gpu: null, queue: 0, maxUploadMB: 95, maxTriangles: 4e6, svgTrace: { available: svgTraceAvailable() },
  }),
);
if (serve) app.use(express.static('dist', { extensions: ['html'] }));
const server = app.listen(8895);
const base = 'http://localhost:8895';

const post = (body: Uint8Array, user?: string, params: Record<string, unknown> = {}) =>
  fetch(`${base}/api/tools/svgtrace/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Params': Buffer.from(JSON.stringify(params)).toString('base64url'), ...(user ? { 'X-Test-User': user } : {}) },
    body: new Blob([body as BlobPart]),
  });
async function follow(id: string) {
  for (let i = 0; i < 120; i++) {
    const v = await (await fetch(`${base}/api/tools/jobs/${id}`)).json();
    if (v.status === 'done' || v.status === 'error') return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('job did not end');
}
const jobDir = (id: string) => join(config.dataDir, 'tools', id);
const image = new Uint8Array(readFileSync('public/showcase/david.webp'));
const broken = new Uint8Array(4000);
broken.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

if (serve) {
  check(svgTraceAvailable(), `AI tracing available with the stub (${svgTraceConfig.script})`);
  console.log(`serving dist/ and the AI tracing route on ${base} (free mode, data in ${DATA}); Ctrl+C to stop`);
} else {
  check(config.paymentMode === 'stripe' && svgTraceConfig.credits === 1 && svgTraceConfig.firstFree, `paid mode, ${svgTraceConfig.credits} credit per tracing, first one free`);
  let r = await post(image);
  check(r.status === 401 && (await r.json()).error === 'login_required', 'no account: 401 login_required');
  r = await post(new TextEncoder().encode('not an image at all, just text'), 'u0');
  check(r.status === 400 && (await r.json()).error === 'bad_image', 'not an image: 400 bad_image');

  r = await post(broken, 'u0');
  const f0 = await r.json();
  check(r.status === 201 && !!users.get('u0').freeSvgUsedAt, `no credits, first try: accepted as the free one (${r.status})`);
  await follow(f0.id);
  check(!users.get('u0').freeSvgUsedAt, 'failed free try given back');
  r = await post(image, 'u0', { kind: 'photo' });
  const f1 = await r.json();
  check(r.status === 201 && f1.tool === 'svgtrace', `free try on a good image (${r.status})`);
  const vf = await follow(f1.id);
  check(vf.status === 'done' && vf.files.includes('trace.svg') && !!users.get('u0').freeSvgUsedAt, `free tracing done with trace.svg, kept as used (${vf.status}${vf.error ? ' ' + vf.error : ''})`);
  check(vf.result?.kind === 'photo' || toolJobs.get(f1.id)?.params?.kind === 'photo', 'kind "photo" passed to the tool');
  const svg = await (await fetch(`${base}/api/tools/jobs/${f1.id}/files/trace.svg`)).text();
  check(/^<svg\b[\s\S]*<\/svg>$/.test(svg.trim()) && svg.includes('<text'), `SVG returned (${svg.length} bytes)`);
  const files = readdirSync(jobDir(f1.id));
  check(!files.some((f) => f.startsWith('image.')) && files.includes('trace.svg'), `image deleted after the job (${files.join(', ')})`);
  r = await post(image, 'u0');
  check(r.status === 402 && (await r.json()).error === 'credits_required', 'free try used, no credits: 402 credits_required');

  const u1 = users.get('u1', 'u1@example.test');
  u1.credits = 2;
  u1.freeSvgUsedAt = Date.now();
  users.save(u1);
  r = await post(image, 'u1', { kind: 'nonsense' });
  const a = await r.json();
  check(r.status === 201 && users.creditBalance(users.get('u1')).total === 1, `paid tracing accepted, one credit spent (${users.creditBalance(users.get('u1')).total} left)`);
  check(toolJobs.get(a.id)?.params?.kind === 'drawing', 'unknown kind falls back to "drawing"');
  await follow(a.id);
  r = await post(broken, 'u1');
  const b = await r.json();
  const vb = await follow(b.id);
  check(vb.status === 'error' && users.creditBalance(users.get('u1')).total === 1, `broken image fails (${vb.error}), credit refunded`);
  check(!readdirSync(jobDir(b.id)).some((f) => f.startsWith('image.')), 'image deleted after the failure');
  r = await post(image, 'u1');
  await follow((await r.json()).id);
  const u2 = users.get('u1');
  u2.credits = 5;
  users.save(u2);
  r = await post(image, 'u1');
  check(r.status === 429 && (await r.json()).error === 'daily_limit', 'third of the day: 429 daily_limit');
  check(users.creditBalance(users.get('u1')).total === 5, 'credits untouched by the refused request');
  server.close();
  rmSync(DATA, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nall AI tracing route checks passed');
  process.exit(failed ? 1 : 0);
}
if (!existsSync('dist/tools/logo-to-3d.html')) console.log('note: dist/ not built (npx vite build)');
