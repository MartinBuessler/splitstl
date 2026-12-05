// HD depth for the photo relief: Depth Anything 3 Mono Large on our GPU (gpu/depth3.py, Apache 2.0) through the shared GPU
// queue. The page uploads its photo (resized, without EXIF), gets a 16-bit depth PNG back and builds the relief from
// it with its own code. Paid usage: sign-in, the first HD depth of each account free (RELIEF_HD_FIRST_FREE), then
// RELIEF_HD_CREDITS credits; a failed job gives back its credits or the free try. A daily cap.
// The photo is deleted as soon as the job ends; the depth PNG follows the tool jobs' 7-day retention.
import express, { type Express, type Request, type Response } from 'express';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config';
import { gpuQueue } from './tasks';
import type { ToolJob, ToolJobStore } from './toolJobs';
import type { UserRecord, UserStore } from './users';

// ---------------------------------------------------------------- settings (.env)
const env = process.env;
const n = (name: string, fallback: number) => (env[name] !== undefined && env[name] !== '' && Number.isFinite(Number(env[name])) ? Number(env[name]) : fallback);

export const depthConfig = {
  /** Script and Python (RELIEF_HD_SCRIPT=scripts/depth3-stub.py in local tests, no GPU). */
  script: resolve(env.RELIEF_HD_SCRIPT || 'gpu/depth3.py'),
  python: env.RELIEF_HD_PYTHON || config.gpuPython,
  /** Credits one HD depth costs (paid mode). */
  credits: Math.max(0, Math.round(n('RELIEF_HD_CREDITS', 1))),
  /** The first HD depth of each account is free (paid mode), so visitors see the difference before buying credits. */
  firstFree: env.RELIEF_HD_FIRST_FREE !== 'false',
  /** HD depths per account and per day (paid mode), SplitSTL Business apart. */
  perDay: n('RELIEF_HD_PER_DAY', 20),
  perDayBusiness: n('RELIEF_HD_PER_DAY_BUSINESS', 60),
  /** Longest side the network works at (multiple of 14): 1008 px gives finer detail than the browser's 518. */
  res: Math.max(252, Math.min(2016, Math.round(n('RELIEF_HD_RES', 1008) / 14) * 14)),
  /** Free VRAM needed before the task starts: measured 3 Dec 2026, ~2.1 GB used at 1008 px (CUDA context included). */
  minFreeMb: n('RELIEF_HD_MIN_FREE_MB', 4000),
  timeoutMs: n('RELIEF_HD_TIMEOUT_MIN', 5) * 60_000,
  /** "false" hides the option (for example while the GPU is needed elsewhere). */
  enabled: env.RELIEF_HD_ENABLED !== 'false',
};

const MODELS_DIR = env.SPLITSTL_MODELS || 'E:\\SplitSTL\\models';

/** The engine is there: Python, script and (for the real script) the weights of one of its models (gpu/depth3.py
 * takes DA3 Mono Large, else DA3 Base). */
export function depthAvailable(): boolean {
  if (!depthConfig.enabled || !existsSync(depthConfig.python) || !existsSync(depthConfig.script)) return false;
  return (
    !depthConfig.script.endsWith(join('gpu', 'depth3.py')) ||
    ['da3mono-large', 'da3-base'].some((m) => existsSync(join(MODELS_DIR, m, 'model.safetensors')))
  );
}

/** Deletes the uploaded photo of a job (privacy: kept only while the depth is computed). */
export function dropDepthPhoto(jobDir: string) {
  try {
    for (const f of readdirSync(jobDir)) if (f.startsWith('photo.')) rmSync(join(jobDir, f), { force: true });
  } catch {
    /* folder already gone */
  }
}

type ImageExt = 'png' | 'jpg' | 'webp' | 'bmp' | 'tif';
export interface DepthDeps {
  log: (...a: unknown[]) => void;
  fail: (res: Response, status: number, code: string) => void;
  /** The signed-in account, or the local one when accounts are off; null = sign-in needed. */
  who: (req: Request) => { uid: string; email?: string } | null;
  users: UserStore;
  toolJobs: ToolJobStore;
  imageExt: (b: Buffer) => ImageExt | null;
  refreshSub: (u: UserRecord) => Promise<void>;
  includedCredits: (u: UserRecord) => number;
}

/**
 * POST /api/tools/depth/jobs: body = the photo (JPEG, PNG, WebP, BMP or TIFF, at most 25 MB), no params.
 * Answers the tool job (follow it with /api/tools/jobs/:id); its file `depth.png` is the 16-bit depth map.
 * Errors: 401 login_required, 503 tool_missing / server_busy / user_queue_full, 400 bad_image, 429 daily_limit,
 * 402 credits_required.
 */
export function mountDepth(app: Express, d: DepthDeps) {
  app.post('/api/tools/depth/jobs', express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
    const who = d.who(req);
    if (!who) return d.fail(res, 401, 'login_required');
    if (!depthAvailable()) return d.fail(res, 503, 'tool_missing');
    const body = req.body as Buffer;
    const ext = Buffer.isBuffer(body) ? d.imageExt(body) : null;
    if (!ext) return d.fail(res, 400, 'bad_image');
    const u = d.users.get(who.uid, who.email);
    const biz = d.users.isBusiness(u);
    const full = gpuQueue.canAccept(who.uid, biz);
    if (full) return d.fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
    // Payment: free in the free and demo modes, else the first HD depth of the account, else credits.
    let paidVia = 'free';
    let credits: ToolJob['credits'];
    if (config.paymentMode === 'stripe') {
      const today = d.toolJobs.byUser(who.uid, 'depth').filter((j) => j.status !== 'error' && Date.now() - j.createdAt < 864e5).length;
      if (today >= (biz ? depthConfig.perDayBusiness : depthConfig.perDay)) return d.fail(res, 429, 'daily_limit');
      await d.refreshSub(u);
      d.users.refreshIncluded(u, d.includedCredits(u));
      if (depthConfig.firstFree && !u.freeHdUsedAt) {
        u.freeHdUsedAt = Date.now();
        d.users.save(u);
        paidVia = 'first_free';
      } else {
        const spent = d.users.spendCredits(u, depthConfig.credits);
        if (!spent) return d.fail(res, 402, 'credits_required');
        credits = spent;
        paidVia = 'credits';
      }
    }
    const job = d.toolJobs.create('depth', who, 'gpu', { res: depthConfig.res }, { [`photo.${ext}`]: body });
    d.toolJobs.update(job, { paidVia, credits });
    const dir = d.toolJobs.folder(job.id);
    try {
      d.toolJobs.start(
        job,
        {
          python: depthConfig.python,
          args: (jd) => [depthConfig.script, '--in', join(jd, `photo.${ext}`), '--out', join(jd, 'depth.png'), '--res', String(depthConfig.res)],
          estimateSec: 15, minFreeMb: depthConfig.minFreeMb, timeoutMs: depthConfig.timeoutMs, priority: biz, outputs: ['depth.png'],
        },
        () => dropDepthPhoto(dir),
      );
    } catch {
      // The queue filled up while the credits were being checked: give them back (or the free first try).
      if (credits) d.users.refundCredits(u, credits);
      if (paidVia === 'first_free') {
        u.freeHdUsedAt = undefined;
        d.users.save(u);
      }
      d.toolJobs.update(job, { status: 'error', stage: 'error', error: 'server_busy', credits: undefined });
      dropDepthPhoto(dir);
      return d.fail(res, 503, 'server_busy');
    }
    d.log(`[depth ${job.id}] by ${who.email ?? who.uid} (${(body.length / 1e6).toFixed(1)} MB ${ext}, ${paidVia})`);
    res.status(201).json(d.toolJobs.publicView(job));
  });
}
