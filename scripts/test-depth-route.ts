// HD depth route of the photo relief (server/depth.ts) with the real tool-job store, GPU queue and user store, and
// scripts/depth3-stub.py instead of the GPU: sign-in, bad images, credits spent, refunded on failure, the daily cap,
// the 16-bit PNG returned, and the uploaded photo deleted after the job.
//   node scripts/run-ts.mjs scripts/test-depth-route.ts            (paid-mode checks, then exits)
//   node scripts/run-ts.mjs scripts/test-depth-route.ts --serve    (free mode: also serves dist/ on 8894 for
//                                                                   node scripts/e2e-relief.mjs http://localhost:8894 <data dir>)
// GPU_PY overrides the Python that runs the stub (default: the shared gpu/.venv of the main checkout).
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const serve = process.argv.includes('--serve');
const DATA = resolve(process.env.DATA_DIR || 'E:/SplitSTL/tmp/data-test-depth');
Object.assign(process.env, {
  DATA_DIR: DATA,
  PAYMENT_MODE: serve ? 'free' : 'stripe',
  AUTH_ENABLED: 'false',
  VRAM_GUARD: 'false',
  RELIEF_HD_SCRIPT: 'scripts/depth3-stub.py',
  RELIEF_HD_PYTHON: process.env.GPU_PY || 'E:/Coding/3Dscaler/gpu/.venv/Scripts/python.exe',
  RELIEF_HD_PER_DAY: '2',
});
rmSync(DATA, { recursive: true, force: true });

// Imported after the environment is set (config.ts reads it once).
const express = (await import('express')).default;
const { decodePng16 } = await import('../src/shared/png16');
const { DEFAULT_PRICING } = await import('../src/shared/pricing');
const { config } = await import('../server/config');
const { gpuQueue, cpuQueue } = await import('../server/tasks');
const { ToolJobStore } = await import('../server/toolJobs');
const { UserStore } = await import('../server/users');
const { depthAvailable, depthConfig, dropDepthPhoto, mountDepth } = await import('../server/depth');

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};

const users = new UserStore();
// Same failure handling as server/index.ts: credits back, photo deleted.
const toolJobs = new ToolJobStore({ gpu: gpuQueue, cpu: cpuQueue }, (job) => {
  if (job.credits && job.uid) {
    users.refundCredits(users.get(job.uid), job.credits);
    job.credits = undefined;
  }
  if (job.tool === 'depth' && job.paidVia === 'first_free' && job.uid) {
    const u = users.get(job.uid);
    u.freeHdUsedAt = undefined;
    users.save(u);
    job.paidVia = undefined;
  }
  if (job.tool === 'depth') dropDepthPhoto(join(config.dataDir, 'tools', job.id));
});
const imageExt = (b: Buffer) =>
  b.length < 16 ? null : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;

const app = express();
mountDepth(app, {
  log: () => {},
  fail: (res, status, code) => void res.status(status).json({ error: code }),
  who: (req) => (serve ? { uid: 'local' } : req.headers['x-test-user'] ? { uid: String(req.headers['x-test-user']), email: `${req.headers['x-test-user']}@example.test` } : null),
  users, toolJobs, imageExt,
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
    ok: true, version: 'test', paymentMode: config.paymentMode, authEnabled: false, currency: 'eur', pricing: { ...DEFAULT_PRICING, reliefHdCredits: depthConfig.credits },
    gpuRepair: false, gpu: null, queue: 0, maxUploadMB: 95, maxTriangles: 4e6, reliefHd: { available: depthAvailable() },
    // So the relief page offers "make a figurine" (the e2e only checks the handoff, it never generates).
    image3d: { available: serve, queue: 0 },
  }),
);
if (serve) app.use(express.static('dist', { extensions: ['html'] }));
const server = app.listen(8894);
const base = 'http://localhost:8894';

const post = (body: Uint8Array, user?: string) =>
  fetch(`${base}/api/tools/depth/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(user ? { 'X-Test-User': user } : {}) }, body: new Blob([body as BlobPart]) });
async function follow(id: string) {
  for (let i = 0; i < 120; i++) {
    const v = await (await fetch(`${base}/api/tools/jobs/${id}`)).json();
    if (v.status === 'done' || v.status === 'error') return v;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('job did not end');
}
const jobDir = (id: string) => join(config.dataDir, 'tools', id);
const photo = new Uint8Array(readFileSync('public/showcase/david.webp'));

if (serve) {
  check(depthAvailable(), `HD depth available with the stub (${depthConfig.script})`);
  console.log(`serving dist/ and the HD route on ${base} (free mode, data in ${DATA}); Ctrl+C to stop`);
} else {
  check(config.paymentMode === 'stripe' && depthConfig.credits === 1 && depthConfig.minFreeMb === 4000, `paid mode, ${depthConfig.credits} credit per HD depth, ${depthConfig.minFreeMb} MB VRAM, ${depthConfig.res} px`);
  check(depthConfig.firstFree, 'first HD depth of each account free (RELIEF_HD_FIRST_FREE not false)');
  let r = await post(photo);
  check(r.status === 401 && (await r.json()).error === 'login_required', 'no account: 401 login_required');
  r = await post(new TextEncoder().encode('not an image at all, just text'), 'u0');
  check(r.status === 400 && (await r.json()).error === 'bad_image', 'not an image: 400 bad_image');

  // First try free, given back when it fails; then credits.
  const broken0 = new Uint8Array(4000);
  broken0.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  r = await post(broken0, 'u0');
  const f0 = await r.json();
  check(r.status === 201 && !!users.get('u0').freeHdUsedAt, `no credits, first try: accepted as the free one (${r.status})`);
  await follow(f0.id);
  check(!users.get('u0').freeHdUsedAt, 'failed free try given back');
  r = await post(photo, 'u0');
  const f1 = await r.json();
  check(r.status === 201 && !!users.get('u0').freeHdUsedAt, `free try used again on a good photo (${r.status})`);
  const vf = await follow(f1.id);
  check(vf.status === 'done' && !!users.get('u0').freeHdUsedAt && users.creditBalance(users.get('u0')).total === 0, `free HD depth done, kept as used, no credit (${vf.status})`);
  r = await post(photo, 'u0');
  check(r.status === 402 && (await r.json()).error === 'credits_required', 'free try used, no credits: 402 credits_required');

  const u1 = users.get('u1', 'u1@example.test');
  u1.credits = 2;
  u1.freeHdUsedAt = Date.now(); // the credit path from here on
  users.save(u1);
  r = await post(photo, 'u1');
  const a = await r.json();
  check(r.status === 201 && a.tool === 'depth', `HD job created (${r.status})`);
  check(users.creditBalance(users.get('u1')).total === 1, `one credit spent (${users.creditBalance(users.get('u1')).total} left)`);
  const va = await follow(a.id);
  check(va.status === 'done' && va.files.includes('depth.png'), `job done with depth.png (${va.status}${va.error ? ' ' + va.error : ''})`);
  const png = decodePng16(new Uint8Array(await (await fetch(`${base}/api/tools/jobs/${a.id}/files/depth.png`)).arrayBuffer()));
  check(png.w % 14 === 0 && png.h % 14 === 0 && Math.max(png.w, png.h) === depthConfig.res, `16-bit depth PNG ${png.w} × ${png.h}`);
  const files = readdirSync(jobDir(a.id));
  check(!files.some((f) => f.startsWith('photo.')) && files.includes('depth.png'), `photo deleted after the job (${files.join(', ')})`);

  // A file that looks like a PNG but is broken: the tool fails, the credit comes back, the photo is deleted.
  const broken = new Uint8Array(4000);
  broken.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  r = await post(broken, 'u1');
  const b = await r.json();
  check(r.status === 201 && users.creditBalance(users.get('u1')).total === 0, 'broken image accepted, credit spent');
  const vb = await follow(b.id);
  check(vb.status === 'error', `broken image fails (${vb.error})`);
  check(users.creditBalance(users.get('u1')).total === 1, `credit refunded (${users.creditBalance(users.get('u1')).total})`);
  check(!readdirSync(jobDir(b.id)).some((f) => f.startsWith('photo.')), 'photo deleted after the failure');

  // Daily cap (RELIEF_HD_PER_DAY=2): failed jobs don't count.
  r = await post(photo, 'u1');
  const c = await r.json();
  check(r.status === 201, 'second successful HD depth of the day accepted');
  await follow(c.id);
  const u2 = users.get('u1');
  u2.credits = 5;
  users.save(u2);
  r = await post(photo, 'u1');
  check(r.status === 429 && (await r.json()).error === 'daily_limit', 'third of the day: 429 daily_limit, no credit spent');
  check(users.creditBalance(users.get('u1')).total === 5, 'credits untouched by the refused request');
  server.close();
  rmSync(DATA, { recursive: true, force: true });
  console.log(failed ? `\n${failed} check(s) failed` : '\nall HD depth route checks passed');
  process.exit(failed ? 1 : 0);
}
if (!existsSync('dist/tools/photo-relief.html')) console.log('note: dist/ not built (npx vite build)');
