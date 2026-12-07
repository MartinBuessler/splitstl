// AI tracing for the logo → 3D page: Baidu's Unlimited SVG (gpu/svgtrace.py, MIT) redraws the image as clean SVG on
// our GPU, through the shared GPU queue. The page uploads its image (reduced, without EXIF), gets `trace.svg` back,
// renders it and builds the relief / cookie cutter / stamp with its own code. Paid usage like the relief's HD depth:
// sign-in, the first AI tracing of each account free (SVG_TRACE_FIRST_FREE), then SVG_TRACE_CREDITS credits; a failed
// job gives back its credits or the free try (refund hook in server/index.ts). A daily cap.
// The image is deleted as soon as the job ends; the SVG follows the tool jobs' 7-day retention.
import express, { type Express, type Request, type Response } from 'express';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config';
import { gpuQueue } from './tasks';
import type { ToolJob, ToolJobStore } from './toolJobs';
import type { UserRecord, UserStore } from './users';

const env = process.env;
const n = (name: string, fallback: number) => (env[name] !== undefined && env[name] !== '' && Number.isFinite(Number(env[name])) ? Number(env[name]) : fallback);
const MODELS_DIR = env.SPLITSTL_MODELS || 'E:\\SplitSTL\\models';
/** Size of the pinned weight file (gpu/svgtrace.py checks it too). */
const WEIGHTS_SIZE = 6_672_547_088;

export const svgTraceConfig = {
  /** Script and Python (SVG_TRACE_SCRIPT=scripts/svgtrace-stub.py in local tests, no GPU). */
  script: resolve(env.SVG_TRACE_SCRIPT || 'gpu/svgtrace.py'),
  python: env.SVG_TRACE_PYTHON || 'E:\\SplitSTL\\venv-svg\\Scripts\\python.exe',
  credits: Math.max(0, Math.round(n('SVG_TRACE_CREDITS', 1))),
  firstFree: env.SVG_TRACE_FIRST_FREE !== 'false',
  perDay: n('SVG_TRACE_PER_DAY', 20),
  perDayBusiness: n('SVG_TRACE_PER_DAY_BUSINESS', 60),
  /** Output tokens at most (a detailed drawing often needs over 10 000; Baidu's runner allows 30 000). */
  maxTokens: Math.max(1000, Math.min(32000, n('SVG_TRACE_MAX_TOKENS', 30000))),
  /** Free VRAM needed before the task starts. Measured 7 Dec 2026 (RTX 4070 Ti SUPER, 9.5 GB free): peak 13 GB allocated
   * (bf16 weights 6.7 GB + SAM/CLIP encoder at 2048 px + KV cache), the rest spilled to shared memory and it still ran. */
  minFreeMb: n('SVG_TRACE_MIN_FREE_MB', 9000),
  timeoutMs: n('SVG_TRACE_TIMEOUT_MIN', 15) * 60_000,
  /** Shown as the queue estimate: measured 68 s for a scanned drawing (37 s loading, 687 tokens at 22 tokens/s). */
  estimateSec: n('SVG_TRACE_ESTIMATE_SEC', 90),
  enabled: env.SVG_TRACE_ENABLED !== 'false',
};

/** The engine is there: Python, script and (for the real script) the pinned weights. */
export function svgTraceAvailable(): boolean {
  if (!svgTraceConfig.enabled || !existsSync(svgTraceConfig.python) || !existsSync(svgTraceConfig.script)) return false;
  if (!svgTraceConfig.script.endsWith(join('gpu', 'svgtrace.py'))) return true;
  try {
    return statSync(join(MODELS_DIR, 'unlimited-svg', 'model-00001-of-000001.safetensors')).size === WEIGHTS_SIZE;
  } catch {
    return false;
  }
}

/** Deletes the uploaded image of a job (privacy: kept only while it is traced). */
export function dropSvgTraceImage(jobDir: string) {
  try {
    for (const f of readdirSync(jobDir)) if (f.startsWith('image.')) rmSync(join(jobDir, f), { force: true });
  } catch {
    /* folder already gone */
  }
}

type ImageExt = 'png' | 'jpg' | 'webp' | 'bmp' | 'tif';
export interface SvgTraceDeps {
  log: (...a: unknown[]) => void;
  fail: (res: Response, status: number, code: string) => void;
  who: (req: Request) => { uid: string; email?: string } | null;
  users: UserStore;
  toolJobs: ToolJobStore;
  imageExt: (b: Buffer) => ImageExt | null;
  headerParams: (req: Request) => Record<string, unknown>;
  refreshSub: (u: UserRecord) => Promise<void>;
  includedCredits: (u: UserRecord) => number;
}

/**
 * POST /api/tools/svgtrace/jobs: body = the image (JPEG, PNG, WebP, BMP or TIFF, at most 25 MB); X-Params
 * { kind: 'drawing' | 'photo' } (drawing = logos, plans, CAD, text: greedy decoding; photo = sampling, as Baidu advises).
 * Answers the tool job; its file `trace.svg` is the sanitised SVG.
 * Errors: 401 login_required, 503 tool_missing / server_busy / user_queue_full, 400 bad_image, 429 daily_limit,
 * 402 credits_required.
 */
export function mountSvgTrace(app: Express, d: SvgTraceDeps) {
  app.post('/api/tools/svgtrace/jobs', express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
    const who = d.who(req);
    if (!who) return d.fail(res, 401, 'login_required');
    if (!svgTraceAvailable()) return d.fail(res, 503, 'tool_missing');
    const body = req.body as Buffer;
    const ext = Buffer.isBuffer(body) ? d.imageExt(body) : null;
    if (!ext) return d.fail(res, 400, 'bad_image');
    const kind = d.headerParams(req).kind === 'photo' ? 'photo' : 'drawing';
    const u = d.users.get(who.uid, who.email);
    const biz = d.users.isBusiness(u);
    const full = gpuQueue.canAccept(who.uid, biz);
    if (full) return d.fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
    let paidVia = 'free';
    let credits: ToolJob['credits'];
    if (config.paymentMode === 'stripe') {
      const today = d.toolJobs.byUser(who.uid, 'svgtrace').filter((j) => j.status !== 'error' && Date.now() - j.createdAt < 864e5).length;
      if (today >= (biz ? svgTraceConfig.perDayBusiness : svgTraceConfig.perDay)) return d.fail(res, 429, 'daily_limit');
      await d.refreshSub(u);
      d.users.refreshIncluded(u, d.includedCredits(u));
      if (svgTraceConfig.firstFree && !u.freeSvgUsedAt) {
        u.freeSvgUsedAt = Date.now();
        d.users.save(u);
        paidVia = 'first_free';
      } else {
        const spent = d.users.spendCredits(u, svgTraceConfig.credits);
        if (!spent) return d.fail(res, 402, 'credits_required');
        credits = spent;
        paidVia = 'credits';
      }
    }
    const job = d.toolJobs.create('svgtrace', who, 'gpu', { kind }, { [`image.${ext}`]: body });
    d.toolJobs.update(job, { paidVia, credits });
    const dir = d.toolJobs.folder(job.id);
    try {
      d.toolJobs.start(
        job,
        {
          python: svgTraceConfig.python,
          args: (jd) => [svgTraceConfig.script, '--in', join(jd, `image.${ext}`), '--out', join(jd, 'trace.svg'), '--kind', kind, '--max-tokens', String(svgTraceConfig.maxTokens)],
          estimateSec: svgTraceConfig.estimateSec, minFreeMb: svgTraceConfig.minFreeMb, timeoutMs: svgTraceConfig.timeoutMs, priority: biz, outputs: ['trace.svg'],
        },
        () => dropSvgTraceImage(dir),
      );
    } catch {
      if (credits) d.users.refundCredits(u, credits);
      if (paidVia === 'first_free') {
        u.freeSvgUsedAt = undefined;
        d.users.save(u);
      }
      d.toolJobs.update(job, { status: 'error', stage: 'error', error: 'server_busy', credits: undefined });
      dropSvgTraceImage(dir);
      return d.fail(res, 503, 'server_busy');
    }
    d.log(`[svgtrace ${job.id}] by ${who.email ?? who.uid} (${(body.length / 1e6).toFixed(1)} MB ${ext}, ${kind}, ${paidVia})`);
    res.status(201).json(d.toolJobs.publicView(job));
  });
}
