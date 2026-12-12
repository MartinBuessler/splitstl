import express, { type NextFunction, type Request, type Response } from 'express';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { safeBaseName } from '../src/shared/package';
import { exportPrice, parsePlan, passPrice, type PassKind, type ProPlan } from '../src/shared/pricing';
import { config } from './config';
import { JobStore, type Job } from './jobs';
import {
  cancelSubscription, createCheckout, createCreditsCheckout, createImage3dCheckout, createPassCheckout, createPortalSession, createSubscriptionCheckout, parseWebhook,
  retrieveSubscription, verifyCreditsSession, verifyImage3dSession, verifyPassSession, verifySession, verifySubscriptionSession, type SubInfo,
} from './payments';
import { engineAvailable, engineState, Image3dStore, isPremium, type Image3dJob, type Image3dMode } from './image3d';
import { endMail, mailCustomer, pickLang, type Notifiable, type Work } from './notify';
import { LaunchCounter, UserStore, type UserRecord } from './users';
import { SplitPool, type WorkerMessage } from './pool';
import { gpuInfo, probeGpu, repairMesh, repairQueue } from './repair';
import { cpuQueue, gpuQueue } from './tasks';
import { ToolJobStore, type ToolJob } from './toolJobs';
import { alertOwner, checkStripeKey, startHeartbeat, stripeFailed } from './alerts';
import { attachUser } from './auth';
import { loadPlugins, pluginRouter, pluginWebhook } from './plugins';
import { depthAvailable, depthConfig, dropDepthPhoto, mountDepth } from './depth';
import { dropSvgTraceImage, mountSvgTrace, svgTraceAvailable, svgTraceConfig } from './svgtrace';
import { BadRequest, validateParams } from './validate';
import { Stats } from './stats';
import { createCdn } from './cdn';
import { deleteStepInput, sniffUpload, stepAvailable, stepConfig, stepDeflection, stepEstimateSec } from './step';

const VERSION = '1.0.0';
const store = new JobStore();
const users = new UserStore();
const launch = new LaunchCounter();
const stats = new Stats();
const image3d = new Image3dStore(
  (job) => {
    log(`[image3d ${job.id}] done: ${job.result?.faces} faces, ${job.result?.seconds} s`);
    notifyEnd('ready', job, job.mode ?? 'figure', image3d.unseenFor(job.id), config.paidTtlDays, () => image3d.update(job, {}));
  },
  (job) => {
    // A failed figure paid with credits gives them back.
    if (job.paidVia === 'credits' && job.credits) {
      users.refundCredits(users.get(job.uid), job.credits);
      image3d.update(job, { credits: undefined });
      log(`[image3d ${job.id}] credits refunded`);
    }
    if (job.paidVia === 'stripe') refundToDo(`image → 3D ${job.id}`, job.email, job.priceCents, job.error);
    notifyEnd('failed', job, job.mode ?? 'figure', image3d.unseenFor(job.id), config.paidTtlDays, () => image3d.update(job, {}));
  },
);
image3d.priority = (job) => users.isBusiness(users.get(job.uid));
// The owner hears when ComfyUI stops answering: always, unless it was paused on purpose (IMAGE3D_ENABLED=false) and
// nobody waits. Paid jobs meanwhile wait for it (IMAGE3D_HOLD_HOURS).
image3d.onEngineDown = (held, minutes) => {
  if (held === 0 && process.env.IMAGE3D_ENABLED === 'false') return;
  const who = held === 0 ? '' : held === 1 ? ' : 1 génération payée attend' : ` : ${held} générations payées attendent`;
  void alertOwner(
    held ? 'engine-down-held' : 'engine-down',
    `Image → 3D en panne depuis ${minutes} min${who}`,
    `ComfyUI (${config.comfyHealthUrl}) ne répond plus depuis ${minutes} minutes : image → 3D, figurine cadeau et texte → 3D attendent.\n\n` +
      (held
        ? `${held === 1 ? 'Une génération payée attend' : `${held} générations payées attendent`} dans la file. Elles partent toutes seules dès que ComfyUI répond ; ` +
          `après ${config.image3dHoldHours} h elles échouent, les crédits sont rendus et les clients reçoivent un e-mail.\n\n`
        : 'Personne n’attend pour l’instant : les clients peuvent quand même commander, leur génération attend la reprise.\n\n') +
      `À faire : relancer ComfyUI (start-backend.cmd relance tout, voir docs/OPERATIONS.md). Si c’est une pause voulue, IMAGE3D_ENABLED=false dans .env : ` +
      `tu ne reçois alors cet e-mail que si des clients attendent.\nProchaine alerte de ce type au plus tôt dans 6 h.`,
    log,
  );
};

/** A card payment for work that failed: the owner refunds it in Stripe (the terms promise it). */
function refundToDo(what: string, email: string | undefined, cents: number, error: string | undefined) {
  void alertOwner(
    'refund:' + what,
    `Remboursement à faire : ${what}`,
    `Un calcul payé par carte a échoué (${error ?? 'erreur'}) : ${what}, ${(cents / 100).toFixed(2)} €, client ${email ?? 'inconnu'}.\n\n` +
      `Les conditions promettent le remboursement : Stripe → Paiements → retrouver le paiement → Rembourser. Le client a reçu un e-mail qui lui dit de nous écrire.`,
    log,
  );
}

/**
 * E-mails the customer at the end of a GPU job when the page is not open any more (no poll for 90 s) or when the job
 * had to wait for the service. Only to a verified address, once per job.
 */
function notifyEnd(kind: 'ready' | 'failed', job: Notifiable, work: Work, unseenMs: number, keepDays: number, save: () => void) {
  const m = endMail(kind, job, work, unseenMs, keepDays);
  if (!m) return;
  save();
  void mailCustomer(m.to, m, log);
}
const startedAt = Date.now();
const pricingNow = () => ({
  ...config.pricing,
  reliefHdCredits: depthConfig.credits,
  reliefHdFirstFree: depthConfig.firstFree,
  svgTraceCredits: svgTraceConfig.credits,
  svgTraceFirstFree: svgTraceConfig.firstFree,
  launchRemaining: launch.remaining(),
});
const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);
/** Server-side tools (upscale, stylize, scan, rig, CAD, hollowing): credits come back when a job fails. */
const toolJobs = new ToolJobStore(
  { gpu: gpuQueue, cpu: cpuQueue },
  (job) => {
    if (job.credits && job.uid) {
      users.refundCredits(users.get(job.uid), job.credits);
      job.credits = undefined;
      log(`[tool ${job.tool} ${job.id}] credits refunded`);
    }
    // A failed first HD depth doesn't use up the free try.
    if (job.tool === 'depth' && job.paidVia === 'first_free' && job.uid) {
      const u = users.get(job.uid);
      u.freeHdUsedAt = undefined;
      users.save(u);
      job.paidVia = undefined;
      log(`[depth ${job.id}] free HD depth given back`);
    }
    // A failed first AI tracing doesn't use up the free try.
    if (job.tool === 'svgtrace' && job.paidVia === 'first_free' && job.uid) {
      const u = users.get(job.uid);
      u.freeSvgUsedAt = undefined;
      users.save(u);
      job.paidVia = undefined;
      log(`[svgtrace ${job.id}] free AI tracing given back`);
    }
    if (job.tool === 'scan') {
      // A failed first scan doesn't use up the free one; the photos are not kept.
      if (job.paidVia === 'first_free' && job.uid) {
        const u = users.get(job.uid);
        u.freeScanUsedAt = undefined;
        users.save(u);
        job.paidVia = undefined;
        log(`[scan ${job.id}] free scan given back`);
      }
      // (also called while the store loads, before `toolJobs` exists: same folder as ToolJobStore.folder)
      rmSync(join(config.dataDir, 'tools', job.id, 'images'), { recursive: true, force: true });
    }
    // HD relief depth: the uploaded photo never outlives its job.
    if (job.tool === 'depth') dropDepthPhoto(join(config.dataDir, 'tools', job.id));
    // AI tracing (logo → 3D): the same for the uploaded image.
    if (job.tool === 'svgtrace') dropSvgTraceImage(join(config.dataDir, 'tools', job.id));
    // STEP converter: the uploaded file is never kept (same folder as ToolJobStore.folder).
    if (job.tool === 'step') deleteStepInput(join(config.dataDir, 'tools', job.id));
  },
  log,
);

toolJobs.onFinish = (job) => {
  if (job.tool !== 'scan') return;
  notifyEnd(job.status === 'done' ? 'ready' : 'failed', job, 'scan', toolJobs.unseenFor(job.id), 7, () => toolJobs.save(job));
};

// ---------- pool ----------
const pool = new SplitPool(config.workers, (m: WorkerMessage) => {
  const job = store.get(m.jobId);
  if (!job) return;
  if (m.type === 'progress') store.update(job, { status: 'processing', stage: m.stage, fraction: m.fraction }, false);
  else if (m.type === 'done') {
    const priceCents = config.paymentMode === 'free' ? 0 : exportPrice(m.summary.parts, pricingNow());
    if (config.paymentMode === 'free') stats.add('exports');
    store.update(job, {
      status: 'done', stage: 'done', fraction: 1, summary: m.summary, priceCents,
      ...(config.paymentMode === 'free' ? { paid: true, paidAt: Date.now(), payment: { mode: 'free' } } : {}),
    });
    log(`[job ${job.id}] done: ${m.summary.parts} parts, ${(m.summary.zipBytes / 1e6).toFixed(1)} MB`);
  } else {
    store.update(job, { status: 'error', error: m.code });
    log(`[job ${job.id}] error ${m.code}: ${m.message}`);
  }
});

for (const job of store.all()) if (job.status === 'queued') enqueue(job);

function enqueue(job: Job) {
  const orderNote =
    config.paymentMode === 'stripe'
      ? [
          'CONFIRMATION DE COMMANDE / ORDER CONFIRMATION',
          `Vendeur / Seller: ${config.seller}`,
          'Avant le paiement, vous avez demandé la fourniture immédiate de ce contenu numérique et reconnu perdre ainsi votre droit de rétractation (§ 18 Abs. 1 Z 11 FAGG).',
          'Before paying, you requested immediate delivery of this digital content and acknowledged that you thereby lose your right of withdrawal (§ 18(1)(11) FAGG).',
          'Prix final, sans TVA (régime des petites entreprises, § 6 Abs. 1 Z 27 UStG). / Final price, no VAT (small-business exemption).',
        ].join('\r\n')
      : undefined;
  pool.submit({ jobId: job.id, dir: store.dir(job.id), name: job.name, params: job.params, maxTriangles: config.maxTriangles, orderNote });
}

// ---------- helpers ----------
function isAllowedOrigin(origin: string) {
  return config.allowedOrigins.includes(origin);
}

const hits = new Map<string, number[]>();
function rateLimited(key: string, perHour: number, windowMs = 36e5) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= perHour) {
    hits.set(key, list);
    return true;
  }
  list.push(now);
  hits.set(key, list);
  return false;
}

// Forget old rate-limit entries so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of hits) if (!list.length || now - list[list.length - 1] > 864e5) hits.delete(k);
}, 10 * 60_000).unref();

const ID = /^[A-Za-z0-9_-]{8,48}$/;

function fail(res: Response, status: number, code: string) {
  res.status(status).json({ error: code });
}

function requireJob(req: Request, res: Response): Job | null {
  const job = store.get(String(req.params.id));
  if (!job) {
    fail(res, 404, 'job_not_found');
    return null;
  }
  // Exports created by a signed-in user are reserved to that user.
  if (job.uid && job.uid !== req.user?.uid) {
    fail(res, req.user ? 403 : 401, req.user ? 'forbidden' : 'login_required');
    return null;
  }
  return job;
}

/** Marks a job paid if its pending Checkout Session has been paid (works without webhooks). */
async function reconcile(job: Job) {
  if (job.paid || !job.pendingSessionId || config.paymentMode !== 'stripe') return;
  try {
    const p = await verifySession(job, job.pendingSessionId);
    if (p) markPaid(job, { mode: 'stripe', ...p });
  } catch (e) {
    log('[stripe] reconcile error', e instanceof Error ? e.message : e);
  }
}

function markPaid(job: Job, payment: Job['payment']) {
  if (job.paid) return;
  store.update(job, { paid: true, paidAt: Date.now(), payment });
  stats.add('exports');
  if (payment?.mode === 'stripe')
    stats.recordPayment({ at: Date.now(), kind: 'export', cents: payment.amount ?? job.priceCents ?? 0, uid: job.uid, email: payment.email ?? job.email, ref: job.id });
  // A model paid for can be re-exported for free for a while (other connectors, printer…).
  if (job.uid && job.summary?.modelHash && payment?.mode === 'stripe') users.rememberPaidModel(users.get(job.uid), job.summary.modelHash);
  log(`[job ${job.id}] paid (${payment?.mode})`);
}

/** Unlocks an export without a new payment when the account is entitled to it. */
function unlockWithEntitlement(job: Job, user: { uid: string; email?: string }): string | null {
  const p = pricingNow();
  const u = users.get(user.uid, user.email);
  // The natural-joint split is a Pro feature: only Pro unlocks it (not the free first export or a re-export).
  if (job.params.mode === 'natural' && !users.isPro(u)) return null;
  if (job.summary?.modelHash && users.recentlyPaid(u, job.summary.modelHash, p.reexportDays)) {
    markPaid(job, { mode: 'reexport' });
    return 'reexport';
  }
  if (users.isPro(u) && (users.isOwner(u) || users.passExportsLast30(u) < (users.isBusiness(u) ? p.businessFairUse : p.fairUse))) {
    u.passExports.push({ at: Date.now(), jobId: job.id });
    users.save(u);
    markPaid(job, { mode: 'pass' });
    if (job.summary?.modelHash) users.rememberPaidModel(u, job.summary.modelHash);
    return 'pass';
  }
  if (p.freeFirstExport && !u.freeExportUsedAt && (job.summary?.parts ?? Infinity) <= p.smallMaxParts) {
    u.freeExportUsedAt = Date.now();
    users.save(u);
    markPaid(job, { mode: 'free_first' });
    return 'free_first';
  }
  return null;
}

function grantPassOnce(uid: string, kind: PassKind, cents: number, sessionId: string, email?: string) {
  const u = users.get(uid, email);
  const isNew = !u.passes.some((p) => p.sessionId === sessionId);
  const pass = users.grantPass(u, kind, cents, sessionId);
  if (isNew) {
    stats.recordPayment({ at: Date.now(), kind, cents, uid, email: email ?? u.email, ref: sessionId });
    if (cents === passPrice(kind, { ...config.pricing, launchRemaining: 1 }).cents && launch.remaining() > 0) launch.increment();
    log(`[pass] ${kind} for ${uid} until ${new Date(pass.end).toISOString()}`);
  }
  return pass;
}

// ---------- middleware ----------
// Security headers: the API only ever returns JSON or files, never pages to frame or scripts to run.
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', res.getHeader('Cache-Control') ?? 'no-store');
  }
  // Ids in URLs are random tokens: reject anything else before touching the stores.
  const m = /^\/api\/(?:jobs|image3d\/jobs)\/([^/]+)/.exec(req.path);
  if (m && !ID.test(m[1])) return fail(res, 404, 'job_not_found');
  // Global per-IP limit (the Stripe webhook is signed and exempt).
  if (req.path.startsWith('/api/') && req.path !== '/api/stripe/webhook' && rateLimited('ip:' + req.ip, 1500, 10 * 60_000)) return fail(res, 429, 'rate_limited');
  next();
});

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Params, X-File-Name, X-Resolution, X-Preview-Length, ngrok-skip-browser-warning');
    res.setHeader('Access-Control-Expose-Headers', 'X-Repair-Stats, Content-Disposition');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Heavy files of the free tools and the home figures, from this PC instead of Firebase Hosting (server/cdn.ts).
if (existsSync(config.staticDir)) app.use('/cdn', createCdn(config.staticDir, join(config.dataDir, 'cdn-cache'), (m) => log(m)));

app.use(attachUser);
// Monitoring: remember when each account was last active.
app.use((req, _res, next) => {
  if (req.user && users.seen(req.user.uid, req.user.email, req.user.name)) {
    stats.add('signups');
    log(`[user] new account ${req.user.email ?? req.user.uid}`);
  }
  next();
});

// Stripe needs the raw body to verify signatures, so this route comes before JSON parsing.
app.post('/api/stripe/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  try {
    const event = parseWebhook(req.body as Buffer, String(req.headers['stripe-signature'] || ''));
    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      const sub = event.data.object;
      const u = users.bySubscription(sub.id) ?? (sub.metadata?.uid ? users.get(sub.metadata.uid) : undefined);
      if (u?.sub) refreshSub(u, true).catch(() => {});
    } else if (event.type === 'invoice.paid') {
      const inv = event.data.object as unknown as { subscription?: string; parent?: { subscription_details?: { subscription?: string } }; amount_paid?: number; customer_email?: string; id: string };
      const subId = inv.subscription ?? inv.parent?.subscription_details?.subscription;
      const u = subId ? users.bySubscription(subId) : undefined;
      // Renewals (the first invoice is counted with the Checkout Session).
      if (u?.sub && Date.now() - u.sub.startedAt > 864e5) {
        stats.recordPayment({ at: Date.now(), kind: payKind(u.sub.plan), cents: inv.amount_paid ?? 0, uid: u.uid, email: inv.customer_email ?? u.email, ref: inv.id });
        refreshSub(u, true).catch(() => {});
      }
    }
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object;
      const kind = s.metadata?.kind;
      if (kind === 'sub' && s.metadata?.uid && s.subscription) {
        const uid = s.metadata.uid;
        const subId = typeof s.subscription === 'string' ? s.subscription : s.subscription.id;
        retrieveSubscription(subId)
          .catch(() => ({ id: subId, status: 'active', customerId: typeof s.customer === 'string' ? s.customer : '', startedAt: Date.now(), cancelAtPeriodEnd: false }) as SubInfo)
          .then((sub) =>
            grantSubscription(uid, { sub, plan: parsePlan(s.metadata?.plan) ?? 'monthly', cents: s.amount_total ?? 0, sessionId: s.id, jobId: s.metadata?.jobId, email: s.customer_details?.email ?? undefined }),
          )
          .catch((e) => log('[stripe] subscription webhook error', e instanceof Error ? e.message : e));
      } else if (kind === 'credits' && s.payment_status === 'paid' && s.metadata?.uid) {
        grantCredits(s.metadata.uid, { credits: Number(s.metadata.credits) || 0, cents: s.amount_total ?? 0, sessionId: s.id, customerId: typeof s.customer === 'string' ? s.customer : undefined, email: s.customer_details?.email ?? undefined });
      } else if (kind && pluginWebhook(kind, s)) {
        // a plugin's own payment (server/plugins.ts)
      } else if (s.payment_status === 'paid' && kind === 'image3d') {
        const job = image3d.get(String(s.metadata?.image3dJobId || ''));
        if (job) markImage3dPaid(job, { mode: 'stripe', sessionId: s.id, amount: s.amount_total ?? undefined, email: s.customer_details?.email ?? undefined });
      } else if (s.payment_status === 'paid' && (kind === 'pass30' || kind === 'year') && s.metadata?.uid) {
        const uid = s.metadata.uid;
        grantPassOnce(uid, kind, s.amount_total ?? 0, s.id, s.customer_details?.email ?? undefined);
        // Unlock the export the pass was bought for.
        const job = store.get(String(s.metadata.jobId || ''));
        if (job && job.uid === uid && job.status === 'done' && !job.paid) unlockWithEntitlement(job, { uid });
      } else {
        const job = store.get(String(s.metadata?.jobId || ''));
        if (job && s.payment_status === 'paid')
          markPaid(job, { mode: 'stripe', sessionId: s.id, amount: s.amount_total ?? undefined, email: s.customer_details?.email ?? undefined });
      }
    }
    res.json({ received: true });
  } catch (e) {
    log('[stripe] webhook error', e instanceof Error ? e.message : e);
    res.status(400).send('bad signature');
  }
});

// ---------- API ----------
app.get('/api/health', async (_req, res) => {
  const gpu = gpuInfo();
  const image3dState = await engineState();
  const image3dUp = image3dState === 'up';
  res.json({
    ok: true,
    version: VERSION,
    paymentMode: config.paymentMode,
    authEnabled: config.authEnabled,
    requireLogin: config.requireLogin,
    currency: config.currency,
    pricing: pricingNow(),
    gpuRepair: gpu.available,
    gpu: gpu.device,
    queue: pool.pending,
    repairQueue: repairQueue(),
    image3d: { available: image3dUp, state: image3dState === 'down' ? 'paused' : image3dState, queue: image3d.pending(), held: image3d.heldCount() },
    scan: { available: scanAvailable() },
    reliefHd: { available: depthAvailable() },
    svgTrace: { available: svgTraceAvailable() },
    step: { available: stepAvailable(), freeTriangles: stepConfig.freeTriangles, proTriangles: stepConfig.proTriangles, maxStepMB: stepConfig.maxStepMb },
    gpuQueue: { running: gpuQueue.snapshot().running.map((t) => t.kind), waiting: gpuQueue.snapshot().waiting.length, etaSec: gpuQueue.eta() },
    maxUploadMB: Math.round(config.maxUploadBytes / 1048576),
    maxTriangles: config.maxTriangles,
  });
});

app.post('/api/jobs', express.raw({ type: '*/*', limit: config.maxUploadBytes }), (req, res) => {
  if (config.requireLogin && !req.user) return fail(res, 401, 'login_required');
  const who = req.user?.uid ?? req.ip;
  if (rateLimited('job:' + who, config.jobsPerHour) || rateLimited('jobday:' + who, config.jobsPerDay, 864e5)) return fail(res, 429, 'rate_limited');
  if (pool.pending >= config.maxQueue) return fail(res, 503, 'server_busy');
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length < 100) return fail(res, 400, 'empty_upload');
  let params;
  try {
    params = validateParams(JSON.parse(Buffer.from(String(req.headers['x-params'] || ''), 'base64url').toString('utf8')));
  } catch (e) {
    return fail(res, 400, e instanceof BadRequest ? e.message : 'invalid_params');
  }
  const name = safeBaseName(decodeURIComponent(String(req.headers['x-file-name'] || 'model')));
  // Optional exploded-view PNG sent in front of the model.
  let model = body;
  let preview: Buffer | undefined;
  const previewLength = Number(req.headers['x-preview-length'] || 0);
  if (previewLength > 0 && previewLength < 4_000_000 && previewLength < body.length) {
    const png = body.subarray(0, previewLength);
    if (png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47) preview = Buffer.from(png);
    model = body.subarray(previewLength);
  }
  const input = model[0] === 0x1f && model[1] === 0x8b ? model : gzipSync(model);
  const now = Date.now();
  const job = store.create(
    {
      id: store.newId(), createdAt: now, updatedAt: now, status: 'queued', stage: 'queued', fraction: 0, name, params, ip: req.ip || '', paid: false,
      ...(req.user ? { uid: req.user.uid, email: req.user.email } : {}),
    },
    input,
    preview,
  );
  enqueue(job);
  stats.add('jobs');
  log(`[job ${job.id}] queued ${name} (${(body.length / 1e6).toFixed(1)} MB) from ${req.ip}`);
  res.status(201).json(store.publicView(job));
});

app.get('/api/jobs/:id', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  res.json({ ...store.publicView(job), queuePosition: pool.position(job.id) });
});

const TOOLS = new Set(['viewer', 'converter', 'lithophane', 'text', 'tolerance', 'calculators', 'image3d', 'gift', 'text3d', 'relief', 'natural', 'gridfinity', 'upscale', 'quote', 'logo', 'parts', 'hollow', 'scan', 'colorsplit', 'texture', 'surfacetext', 'qrcode', 'gcode', 'openscad',
  // Steps of the photo relief's paid offers (anonymous daily counts, like the tool uses): offer shown, clicks.
  'relief-download', 'relief-offer', 'relief-hd-click', 'relief-fig-click']);

/** Anonymous usage counters sent by the site (one visit per browser session, one per preview). */
const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|embedly|python|curl|wget|axios|node-fetch|playwright|puppeteer/i;
const PAGE = /^\/((en|de)\/)?(|app\.html|legal\.html|about\.html|research\.html|(tools|guides|printers)\/|(tools|guides|printers)\/[a-z0-9-]+\.html)$/;
const OWN_HOSTS = /(^|\.)splitstl\.com$|splitstl-app\.(web|firebaseapp)\.(app|com)$|trycloudflare\.com$|localhost$/;

app.post('/api/events', express.json({ limit: '1kb' }), (req, res) => {
  const type = req.body?.type;
  if (rateLimited('event:' + req.ip, 120)) return res.status(204).end();
  // Robots, crawlers and test browsers are counted apart, never as visits.
  if (BOT_UA.test(String(req.headers['user-agent'] || '')) || !req.headers['user-agent']) {
    if (type === 'visit') stats.add('bots');
    return res.status(204).end();
  }
  if (type === 'visit') {
    stats.add('visits');
    const path = String(req.body?.path || '');
    stats.bump('pages', PAGE.test(path) ? path : 'other');
    const ref = String(req.body?.ref || '').toLowerCase().replace(/^www\./, '').slice(0, 60);
    stats.bump('refs', !ref ? '(direct)' : /^[a-z0-9.-]+$/.test(ref) && !OWN_HOSTS.test(ref) ? ref : '(direct)');
    const country = String(req.headers['cf-ipcountry'] || '').toUpperCase();
    if (/^[A-Z]{2}$/.test(country) && country !== 'XX') stats.bump('countries', country);
  } else if (type === 'preview') stats.add('previews');
  else if (type === 'tool' && TOOLS.has(String(req.body?.name))) stats.toolUse(String(req.body.name));
  res.status(204).end();
});

// ---------- contact form ("About" page) ----------
const MESSAGES = () => join(config.dataDir, 'messages.jsonl');
const TOPICS = new Set(['question', 'bug', 'billing', 'idea', 'press']);
app.post('/api/contact', express.json({ limit: '8kb' }), (req, res) => {
  const b = req.body ?? {};
  if (rateLimited('contact:' + req.ip, 5)) return fail(res, 429, 'rate_limited');
  // Honeypot: robots fill every field; answer as if it worked.
  if (b.website) return res.json({ ok: true });
  const email = String(b.email || '').trim().slice(0, 200);
  const message = String(b.message || '').trim().slice(0, 4000);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 10) return fail(res, 400, 'invalid_message');
  const entry = {
    at: Date.now(), email, topic: TOPICS.has(String(b.topic)) ? String(b.topic) : 'question', message,
    lang: ['fr', 'en', 'de'].includes(String(b.lang)) ? String(b.lang) : 'en', page: String(b.page || '').slice(0, 120), uid: req.user?.uid,
    country: String(req.headers['cf-ipcountry'] || '').slice(0, 2),
  };
  appendFileSync(MESSAGES(), JSON.stringify(entry) + '\n');
  log(`[contact] ${entry.topic} message (${message.length} chars)`);
  res.json({ ok: true });
});

/** Contact messages are kept 12 months (privacy policy), then dropped. */
function pruneMessages() {
  try {
    const cutoff = Date.now() - 365 * 864e5;
    const lines = readFileSync(MESSAGES(), 'utf8').split('\n').filter(Boolean);
    const kept = lines.filter((l) => {
      try {
        return JSON.parse(l).at >= cutoff;
      } catch {
        return false;
      }
    });
    if (kept.length !== lines.length) writeFileSync(MESSAGES(), kept.map((l) => l + '\n').join(''));
  } catch {
    /* no messages yet */
  }
}
pruneMessages();
setInterval(pruneMessages, 864e5).unref();

/** The API's log (data/logs/server.log, written by the launcher) holds IP addresses, e-mail addresses and prompts:
 *  it is kept 14 days (privacy policy). Once a day, older lines are dropped; a line without its own timestamp (stack
 *  trace, tool output) goes with the timestamped line above it. */
const LOG_KEEP_DAYS = 14;
function pruneLogs() {
  const file = join(config.dataDir, 'logs', 'server.log');
  try {
    const cutoff = Date.now() - LOG_KEEP_DAYS * 864e5;
    const lines = readFileSync(file, 'utf8').split('\n');
    let keep = false;
    const kept = lines.filter((l) => {
      const at = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) /.exec(l);
      if (at) keep = Date.parse(at[1]) >= cutoff;
      return keep;
    });
    if (kept.length !== lines.length) writeFileSync(file, kept.join('\n'));
  } catch {
    /* no log file (development) */
  }
}
pruneLogs();
setInterval(pruneLogs, 864e5).unref();

function readMessages(limit = 200) {
  try {
    return readFileSync(MESSAGES(), 'utf8').trim().split('\n').filter(Boolean).slice(-limit).map((l) => JSON.parse(l)).reverse();
  } catch {
    return [];
  }
}

function isAdmin(req: Request) {
  return !!req.user?.email && req.user.emailVerified === true && config.adminEmails.includes(req.user.email.toLowerCase());
}

/** Admin dashboard data: activity, users, exports, payments, server state. */
app.get('/api/admin/overview', (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (!isAdmin(req)) {
    log(`[admin] refused ${req.user.email ?? req.user.uid} from ${req.ip}`);
    return fail(res, 403, 'forbidden');
  }
  if (rateLimited('admin:' + req.ip, 120)) return fail(res, 429, 'rate_limited');
  stats.flush();
  const now = Date.now();
  const payments = stats.payments();
  const jobs = store.all().sort((a, b) => b.createdAt - a.createdAt);
  const all = users.list();
  const spent = new Map<string, number>();
  const bought = new Map<string, number>();
  for (const p of payments) {
    if (!p.uid) continue;
    spent.set(p.uid, (spent.get(p.uid) ?? 0) + p.cents);
    bought.set(p.uid, (bought.get(p.uid) ?? 0) + 1);
  }
  const jobCount = new Map<string, number>();
  for (const j of jobs) if (j.uid) jobCount.set(j.uid, (jobCount.get(j.uid) ?? 0) + 1);
  const seenWithin = (ms: number) => all.filter((u) => u.lastSeenAt && now - u.lastSeenAt < ms).length;
  const gpu = gpuInfo();
  res.json({
    now,
    server: {
      version: VERSION, startedAt, paymentMode: config.paymentMode, authEnabled: config.authEnabled, requireLogin: config.requireLogin,
      stripeLive: config.stripeSecretKey.includes('_live_'), webhook: !!config.stripeWebhookSecret,
      gpu: gpu.available ? gpu.device : null, queue: pool.pending, repairQueue: repairQueue(), workers: config.workers,
      launchRemaining: launch.remaining(), jobsStored: jobs.length, image3dQueue: image3d.pending(),
    },
    queues: { gpu: gpuQueue.snapshot(), cpu: cpuQueue.snapshot() },
    totals: stats.totals(),
    series: stats.series(30),
    tools: stats.toolTotals(30),
    pages: stats.breakdown('pages', 30),
    refs: stats.breakdown('refs', 30),
    countries: stats.breakdown('countries', 30),
    counts: {
      users: all.length,
      new7d: all.filter((u) => u.createdAt && now - u.createdAt < 7 * 864e5).length,
      active24h: seenWithin(864e5),
      active7d: seenWithin(7 * 864e5),
      activePasses: all.filter((u) => users.activePass(u, now)).length,
      revenue30dCents: payments.filter((p) => now - p.at < 30 * 864e5).reduce((s, p) => s + p.cents, 0),
    },
    users: all
      .sort((a, b) => (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0))
      .slice(0, 1000)
      .map((u) => {
        const pass = users.activePass(u, now);
        return {
          uid: u.uid, email: u.email, name: u.name, createdAt: u.createdAt, lastSeenAt: u.lastSeenAt,
          jobs: jobCount.get(u.uid) ?? 0, purchases: bought.get(u.uid) ?? 0, spentCents: spent.get(u.uid) ?? 0,
          freeExportUsed: !!u.freeExportUsedAt, pass: pass ? { kind: pass.kind, end: pass.end } : null,
        };
      }),
    jobs: jobs.slice(0, 200).map((j) => ({
      id: j.id, createdAt: j.createdAt, name: j.name, email: j.email, status: j.status, error: j.error,
      parts: j.summary?.parts, priceCents: j.priceCents, paid: j.paid, via: j.payment?.mode, mb: j.summary ? Math.round(j.summary.zipBytes / 1e5) / 10 : undefined,
    })),
    payments: payments.reverse().slice(0, 300),
    messages: readMessages(),
    image3d: image3d.all().slice(0, 100).map((j) => ({
      id: j.id, createdAt: j.createdAt, name: j.name, email: j.email, status: j.status, error: j.error, paid: j.paid, via: j.paidVia,
      quality: j.quality, sizeMm: j.sizeMm, seconds: j.result?.seconds, faces: j.result?.faces,
    })),
  });
});

/** Grants passes paid but never confirmed (tab closed after paying, no webhook). */
async function reconcilePasses(user: { uid: string; email?: string }) {
  const u = users.get(user.uid, user.email);
  if (!u.pendingPasses?.length || config.paymentMode !== 'stripe') return;
  const keep: NonNullable<typeof u.pendingPasses> = [];
  for (const p of u.pendingPasses) {
    if (u.passes.some((x) => x.sessionId === p.sessionId)) continue;
    try {
      const v = await verifyPassSession(p.sessionId, user.uid);
      if (v) {
        grantPassOnce(user.uid, v.kind, v.cents, v.sessionId, user.email);
        const job = v.jobId ? store.get(v.jobId) : undefined;
        if (job && job.uid === user.uid && job.status === 'done' && !job.paid) unlockWithEntitlement(job, user);
        continue;
      }
    } catch (e) {
      log('[stripe] pass reconcile error', e instanceof Error ? e.message : e);
    }
    // Checkout Sessions expire after 24 h: stop checking after two days.
    if (Date.now() - p.at < 2 * 864e5) keep.push(p);
  }
  u.pendingPasses = keep;
  users.save(u);
}

// ---------- image → 3D ----------
/** Who owns image → 3D jobs: the signed-in user, or "local" when accounts are off (beta / demo server). */
function image3dUser(req: Request): { uid: string; email?: string } | null {
  return req.user ?? (config.authEnabled ? null : { uid: 'local' });
}

function requireImage3d(req: Request, res: Response): Image3dJob | null {
  const who = image3dUser(req);
  if (!who) {
    fail(res, 401, 'login_required');
    return null;
  }
  const job = image3d.get(String(req.params.id));
  if (!job) {
    fail(res, 404, 'job_not_found');
    return null;
  }
  if (job.uid !== who.uid) {
    fail(res, 403, 'forbidden');
    return null;
  }
  return job;
}

function markImage3dPaid(job: Image3dJob, payment: { mode: string; sessionId?: string; amount?: number; email?: string }) {
  if (job.paid) return;
  image3d.update(job, { paid: true, paidVia: payment.mode, pendingSessionId: undefined });
  if (payment.mode === 'stripe')
    stats.recordPayment({ at: Date.now(), kind: 'image3d', cents: payment.amount ?? job.priceCents, uid: job.uid, email: payment.email ?? job.email, ref: job.id });
  log(`[image3d ${job.id}] paid (${payment.mode})`);
  image3d.enqueue(job);
}

async function reconcileImage3d(job: Image3dJob) {
  if (job.paid || !job.pendingSessionId || config.paymentMode !== 'stripe') return;
  try {
    const p = await verifyImage3dSession(job.id, job.pendingSessionId);
    if (p) markImage3dPaid(job, { mode: 'stripe', ...p });
  } catch (e) {
    log('[stripe] image3d reconcile error', e instanceof Error ? e.message : e);
  }
}

// Words that have no place in a figurine generator (kept short; the terms of sale forbid unlawful content anyway).
const BLOCKED_PROMPT = /\b(nude|naked|nsfw|porn\w*|sex\w*|hentai|nackt|nue?s?|porno|nazi\w*|swastika|hakenkreuz|hitler)\b/i;

function imageType(b: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** Width and height from the PNG / JPEG / WEBP header, without decoding the pixels. */
function imageSize(b: Buffer, ext: 'png' | 'jpg' | 'webp'): [number, number] | null {
  try {
    if (ext === 'png') return [b.readUInt32BE(16), b.readUInt32BE(20)];
    if (ext === 'webp') {
      const kind = b.subarray(12, 16).toString('latin1');
      if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
      }
      if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
      return null;
    }
    // JPEG: walk the markers up to the frame header (SOF0..SOF15 except DHT/JPG/DAC).
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) return null;
      const marker = b[o + 1];
      const len = b.readUInt16BE(o + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)];
      o += 2 + len;
    }
  } catch {
    /* truncated header */
  }
  return null;
}

/** Uploads the image; the GPU only runs once the generation is paid (or covered by a pass). */
app.post('/api/image3d/jobs', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  // ComfyUI down (paused, restarting): the job is still taken and waits for it; only a missing engine refuses.
  if ((await engineState()) === 'off') return fail(res, 503, 'engine_offline');
  if (rateLimited('i3d:' + who.uid + req.ip, 20)) return fail(res, 429, 'rate_limited');
  let p: { size?: number; quality?: string; mode?: string; colors?: number; prompt?: string; lang?: string } = {};
  try {
    p = JSON.parse(Buffer.from(String(req.headers['x-params'] || 'e30'), 'base64url').toString('utf8'));
  } catch {
    /* defaults */
  }
  const mode: Image3dMode = p.mode === 'gift' || p.mode === 'text' ? p.mode : 'figure';
  const colors = [4, 6, 8].includes(Number(p.colors)) ? Number(p.colors) : 0;
  const body = req.body as Buffer;
  let ext: 'png' | 'jpg' | 'webp' = 'png';
  let prompt: string | undefined;
  if (mode === 'text') {
    // Text → 3D: no upload, the GPU draws the picture from the description.
    prompt = String(p.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (prompt.length < 3) return fail(res, 400, 'prompt_too_short');
    if (BLOCKED_PROMPT.test(prompt)) return fail(res, 400, 'prompt_refused');
  } else {
    if (!Buffer.isBuffer(body) || body.length < 500) return fail(res, 400, 'empty_upload');
    const type = imageType(body);
    if (!type) return fail(res, 400, 'bad_image');
    ext = type;
    const dims = imageSize(body, ext);
    if (!dims || dims[0] < 64 || dims[1] < 64 || dims[0] > 6000 || dims[1] > 6000 || dims[0] * dims[1] > 24e6) return fail(res, 400, 'bad_image');
  }
  const sizeMm = Math.max(30, Math.min(400, Number(p.size) || 120));
  const quality = p.quality === 'quick' && mode === 'figure' ? 'quick' : 'standard';
  const name = mode === 'text' ? safeBaseName(prompt!.split(' ').slice(0, 4).join('_')) : safeBaseName(decodeURIComponent(String(req.headers['x-file-name'] || 'figure')));
  const premium = isPremium({ mode, colors });
  const job = image3d.create(
    {
      uid: who.uid, email: who.email, emailOk: req.user?.emailVerified === true, lang: pickLang(p.lang), name, ext, sizeMm, quality, mode, colors, prompt, status: 'awaiting_payment', stage: 'awaiting_payment', fraction: 0, paid: false,
      priceCents: config.paymentMode === 'stripe' ? (premium ? pricingNow().premiumPrice : pricingNow().figurePrice) : 0,
    },
    mode === 'text' ? null : body,
  );
  log(`[image3d ${job.id}] created by ${who.email ?? who.uid} (${mode}${colors ? `, ${colors} colours` : ''}, ${mode === 'text' ? `"${prompt}"` : `${(body.length / 1e6).toFixed(1)} MB`}, ${quality}, ${sizeMm} mm)`);
  res.status(201).json(image3d.publicView(job));
});

/** Starts a generation: covered by a pass, free in beta mode, otherwise Stripe Checkout. */
app.post('/api/image3d/jobs/:id/start', express.json(), async (req, res) => {
  const job = requireImage3d(req, res);
  if (!job) return;
  if (job.paid) {
    if (job.status === 'awaiting_payment') image3d.enqueue(job);
    return res.json({ paid: true, job: image3d.publicView(job) });
  }
  const today = image3d.byUser(job.uid).filter((j) => j.paid && Date.now() - j.createdAt < 864e5).length;
  if (today >= (users.isBusiness(users.get(job.uid)) ? pricingNow().businessAiPerDay : config.image3dPerDay)) return fail(res, 429, 'daily_limit');
  const full = image3d.canAccept(job.uid, users.isBusiness(users.get(job.uid)));
  if (full || image3d.pending() >= config.image3dMaxQueue) return fail(res, 503, full?.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  if (config.paymentMode !== 'stripe') {
    markImage3dPaid(job, { mode: 'free' });
    return res.json({ paid: true, via: 'free', job: image3d.publicView(job) });
  }
  const u = users.get(req.user!.uid, req.user!.email);
  await refreshSub(u);
  users.refreshIncluded(u, includedCredits(u));
  const cost = isPremium(job) ? pricingNow().premiumCredits : pricingNow().figureCredits[job.quality];
  const spent = req.body?.useCredits === false ? null : users.spendCredits(u, cost);
  if (spent) {
    image3d.update(job, { credits: spent });
    markImage3dPaid(job, { mode: 'credits' });
    return res.json({ paid: true, via: 'credits', credits: users.creditBalance(u), job: image3d.publicView(job) });
  }
  // Paying for immediate delivery: the buyer must waive the withdrawal right (FAGG).
  if (!req.body?.acceptWaiver) return fail(res, 400, 'waiver_required');
  if (!job.waiverAcceptedAt) image3d.update(job, { waiverAcceptedAt: Date.now() });
  const origin = String(req.body.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  try {
    const session = await createImage3dCheckout(job, req.user!, origin, String(req.body.locale || 'en'));
    image3d.update(job, { pendingSessionId: session.id });
    res.json({ url: session.url });
  } catch (e) {
    stripeFailed('image3d checkout', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/image3d/jobs/:id/confirm', express.json(), async (req, res) => {
  const job = requireImage3d(req, res);
  if (!job) return;
  if (!job.paid && config.paymentMode === 'stripe') {
    try {
      const p = await verifyImage3dSession(job.id, String(req.body?.sessionId || ''));
      if (p) markImage3dPaid(job, { mode: 'stripe', ...p });
    } catch (e) {
      log('[stripe] image3d confirm error', e instanceof Error ? e.message : e);
      return fail(res, 502, 'payment_provider_error');
    }
  }
  res.json(image3d.publicView(job));
});

app.get('/api/image3d/jobs/:id', async (req, res) => {
  const job = requireImage3d(req, res);
  if (!job) return;
  image3d.seen(job.id);
  await reconcileImage3d(job);
  res.json(image3d.publicView(job));
});

app.get('/api/image3d/jobs/:id/file/:kind', (req, res) => {
  const job = requireImage3d(req, res);
  if (!job) return;
  const kind = req.params.kind === 'stl' ? 'stl' : req.params.kind === '3mf' ? '3mf' : req.params.kind === 'preview' ? 'preview' : req.params.kind === 'image' ? 'image' : null;
  if (!kind) return fail(res, 404, 'not_found');
  if (kind !== 'image' && job.status !== 'done') return fail(res, 409, 'job_not_ready');
  const file = image3d.file(job, kind);
  if (!file) return fail(res, 404, 'not_found');
  if (kind === 'stl') res.setHeader('Content-Disposition', `attachment; filename="${job.name}_SplitSTL.stl"`);
  if (kind === '3mf') res.setHeader('Content-Disposition', `attachment; filename="${job.name}_SplitSTL_AMS.3mf"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(file);
});

app.get('/api/me/image3d', async (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  const jobs = image3d.byUser(who.uid).slice(0, 30);
  await Promise.all(jobs.map(reconcileImage3d));
  res.json({ jobs: jobs.map((j) => image3d.publicView(j)) });
});

/** Entitlements of the signed-in account (pass, free first export). */
app.get('/api/me', async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  await reconcilePasses(req.user);
  await reconcileBilling(req.user);
  const p = pricingNow();
  const u = users.get(req.user.uid, req.user.email);
  await refreshSub(u);
  users.refreshIncluded(u, includedCredits(u));
  const pass = users.activePass(u);
  const subOn = users.subActive(u);
  // The owner (ADMIN_EMAILS) is shown as Business, with no end date.
  const owner = users.isOwner(u) && !subOn;
  res.json({
    email: req.user.email,
    // "pass" = Pro access (kept under this name for the editor), from a subscription or an older pass.
    pass: owner ? { kind: 'pro', end: Date.now() + 3650 * 864e5 } : subOn ? { kind: 'pro', end: u.sub!.periodEnd ?? Date.now() + 30 * 864e5 } : pass ? { kind: pass.kind, end: pass.end } : null,
    pro: owner
      ? { source: 'sub', plan: 'business', status: 'active', periodEnd: Date.now() + 3650 * 864e5, cancelAtPeriodEnd: false }
      : subOn
      ? { source: 'sub', plan: u.sub!.plan, status: u.sub!.status, periodEnd: u.sub!.periodEnd, cancelAtPeriodEnd: !!u.sub!.cancelAtPeriodEnd }
      : pass
        ? { source: 'pass', plan: pass.kind, status: 'active', periodEnd: pass.end, cancelAtPeriodEnd: true }
        : null,
    credits: users.creditBalance(u),
    switchPending: !!u.subsToCancel?.length,
    canManage: !!u.customerId,
    // Admin accounts see a link to the monitoring page in their menu.
    admin: isAdmin(req),
    passExports30: users.passExportsLast30(u),
    freeExportAvailable: p.freeFirstExport && !u.freeExportUsedAt,
    freeScanAvailable: !u.freeScanUsedAt,
    freeHdAvailable: depthConfig.firstFree && !u.freeHdUsedAt,
    freeSvgAvailable: svgTraceConfig.firstFree && !u.freeSvgUsedAt,
  });
});

// ---------- SplitSTL Pro subscription and credits ----------
/** Keeps the stored subscription in step with Stripe (no webhook needed): at most every 6 hours, or after a period ended. */
async function refreshSub(u: UserRecord, force = false) {
  if (!u.sub || config.paymentMode !== 'stripe') return;
  const due = force || Date.now() - u.sub.checkedAt > 6 * 36e5 || (u.sub.periodEnd !== undefined && Date.now() > u.sub.periodEnd);
  if (!due) return;
  try {
    applySub(u, await retrieveSubscription(u.sub.id), u.sub.plan);
  } catch (e) {
    log('[stripe] subscription refresh error', e instanceof Error ? e.message : e);
  }
  // A plan switch whose old subscription Stripe refused to cancel: try again.
  for (const id of [...(u.subsToCancel ?? [])]) {
    try {
      const old = await retrieveSubscription(id);
      if (!['canceled', 'incomplete_expired'].includes(old.status)) await cancelSubscription(id);
      u.subsToCancel = (u.subsToCancel ?? []).filter((x) => x !== id);
      users.save(u);
      log(`[pro] previous subscription ${id} of ${u.email ?? u.uid} cancelled`);
    } catch (e) {
      log('[stripe] previous subscription cancel retry error', e instanceof Error ? e.message : e);
    }
  }
}

/** Credits included every 30 days with the account's plan. */
const includedCredits = (u: UserRecord) => (users.isBusiness(u) ? pricingNow().businessCredits : pricingNow().proCredits);
const payKind = (plan: ProPlan) => (plan === 'yearly' ? 'pro_yearly' : plan === 'business' ? 'business_monthly' : 'pro_monthly');

/** After a plan switch the previous subscription ends at once, prorated; when Stripe refuses, the account shows it. */
async function cancelPrevious(u: UserRecord, id: string) {
  try {
    await cancelSubscription(id);
    log(`[pro] ${u.email ?? u.uid} switched plan, previous subscription ${id} cancelled`);
  } catch (e) {
    log('[stripe] previous subscription cancel error', e instanceof Error ? e.message : e);
    u.subsToCancel = [...new Set([...(u.subsToCancel ?? []), id])];
    users.save(u);
  }
}

function applySub(u: UserRecord, s: SubInfo, plan: ProPlan) {
  const wasOn = users.subActive(u);
  u.customerId = s.customerId || u.customerId;
  u.sub = { id: s.id, plan, status: s.status, startedAt: u.sub?.id === s.id ? u.sub.startedAt : s.startedAt, periodEnd: s.periodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd, checkedAt: Date.now() };
  users.save(u);
  if (wasOn !== users.subActive(u)) log(`[pro] ${u.email ?? u.uid} ${users.subActive(u) ? 'subscribed' : 'ended'} (${plan}, ${s.status})`);
}

/** A paid subscription Checkout Session: store it once, count the payment, unlock the export it was bought for. */
function grantSubscription(uid: string, v: { sub: SubInfo; plan: ProPlan; cents: number; sessionId: string; jobId?: string; email?: string }) {
  const u = users.get(uid, v.email);
  const first = users.claimSession(u, v.sessionId);
  const previous = u.sub && u.sub.id !== v.sub.id && users.subActive(u) ? u.sub.id : null;
  applySub(u, v.sub, v.plan);
  if (previous) void cancelPrevious(u, previous);
  if (first) stats.recordPayment({ at: Date.now(), kind: payKind(v.plan), cents: v.cents, uid, email: v.email ?? u.email, ref: v.sessionId });
  users.refreshIncluded(u, includedCredits(u));
  const job = v.jobId ? store.get(v.jobId) : undefined;
  if (job && job.uid === uid && job.status === 'done' && !job.paid) unlockWithEntitlement(job, { uid });
}

function grantCredits(uid: string, v: { credits: number; cents: number; sessionId: string; customerId?: string; email?: string }) {
  const u = users.get(uid, v.email);
  if (!users.claimSession(u, v.sessionId)) return;
  u.credits = (u.credits ?? 0) + v.credits;
  if (v.customerId) u.customerId = v.customerId;
  users.save(u);
  stats.recordPayment({ at: Date.now(), kind: 'credits', cents: v.cents, uid, email: v.email ?? u.email, ref: v.sessionId });
  log(`[credits] +${v.credits} for ${u.email ?? uid}`);
}

/** Subscriptions and credit packs paid but never confirmed (tab closed, no webhook). */
async function reconcileBilling(user: { uid: string; email?: string }) {
  const u = users.get(user.uid, user.email);
  if (!u.pendingBilling?.length || config.paymentMode !== 'stripe') return;
  for (const p of [...u.pendingBilling]) {
    try {
      if (p.kind === 'sub') {
        const v = await verifySubscriptionSession(p.sessionId, user.uid);
        if (v) grantSubscription(user.uid, v);
      } else {
        const v = await verifyCreditsSession(p.sessionId, user.uid);
        if (v) grantCredits(user.uid, v);
      }
    } catch (e) {
      log('[stripe] billing reconcile error', e instanceof Error ? e.message : e);
    }
  }
  u.pendingBilling = (u.pendingBilling ?? []).filter((p) => Date.now() - p.at < 2 * 864e5);
  users.save(u);
}

function returnPathOf(body: { returnPath?: unknown }) {
  return typeof body.returnPath === 'string' && PAGE.test(body.returnPath) ? body.returnPath : '/';
}

app.post('/api/pro/checkout', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'pro_unavailable');
  const plan = parsePlan(req.body?.plan);
  if (!plan) return fail(res, 400, 'invalid_plan');
  if (!req.body?.acceptWaiver) return fail(res, 400, 'waiver_required');
  const origin = String(req.body.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  const u = users.get(req.user.uid, req.user.email);
  await refreshSub(u, true);
  // Switching plans is allowed (the previous subscription ends, prorated); the same plan twice is not.
  if (users.subActive(u) && u.sub!.plan === plan) return fail(res, 409, 'already_pro');
  const jobId = typeof req.body.jobId === 'string' && store.get(req.body.jobId)?.uid === req.user.uid ? req.body.jobId : undefined;
  try {
    const p = pricingNow();
    const session = await createSubscriptionCheckout(req.user, plan, plan === 'yearly' ? p.proYearly : plan === 'business' ? p.businessMonthly : p.proMonthly, origin, String(req.body.locale || 'en'), returnPathOf(req.body), { customerId: u.customerId, jobId });
    u.pendingBilling = [...(u.pendingBilling ?? []).filter((x) => Date.now() - x.at < 2 * 864e5), { sessionId: session.id, kind: 'sub', jobId, at: Date.now() }];
    users.save(u);
    res.json({ url: session.url });
  } catch (e) {
    stripeFailed('pro checkout', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/pro/confirm', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'pro_unavailable');
  const sessionId = String(req.body?.sessionId || '');
  const u = users.get(req.user.uid, req.user.email);
  try {
    if (!(u.grantedSessions ?? []).includes(sessionId)) {
      const v = await verifySubscriptionSession(sessionId, req.user.uid);
      if (!v) return fail(res, 402, 'payment_pending');
      grantSubscription(req.user.uid, { ...v, jobId: v.jobId ?? (typeof req.body?.jobId === 'string' ? req.body.jobId : undefined) });
    } else if (typeof req.body?.jobId === 'string') {
      const job = store.get(req.body.jobId);
      if (job && job.uid === req.user.uid && job.status === 'done' && !job.paid) unlockWithEntitlement(job, req.user);
    }
    const job = typeof req.body?.jobId === 'string' ? store.get(req.body.jobId) : undefined;
    res.json({ ok: true, job: job && job.uid === req.user.uid ? store.publicView(job) : null });
  } catch (e) {
    log('[stripe] pro confirm error', e instanceof Error ? e.message : e);
    fail(res, 502, 'payment_provider_error');
  }
});

/** Opens Stripe's customer portal: cancel, change card, invoices. */
app.post('/api/pro/portal', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  const u = users.get(req.user.uid, req.user.email);
  if (!u.customerId || config.paymentMode !== 'stripe') return fail(res, 404, 'no_subscription');
  const origin = String(req.body?.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  try {
    // Their next visit re-reads the subscription (cancellations made in the portal).
    if (u.sub) u.sub.checkedAt = 0;
    users.save(u);
    res.json({ url: await createPortalSession(u.customerId, new URL(returnPathOf(req.body), origin).toString(), String(req.body?.locale || 'en')) });
  } catch (e) {
    stripeFailed('portal', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/credits/checkout', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'credits_unavailable');
  const pack = pricingNow().packs.find((p) => p.credits === Number(req.body?.credits));
  if (!pack) return fail(res, 400, 'invalid_pack');
  if (!req.body?.acceptWaiver) return fail(res, 400, 'waiver_required');
  const origin = String(req.body.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  const u = users.get(req.user.uid, req.user.email);
  try {
    const session = await createCreditsCheckout(req.user, pack.credits, pack.cents, origin, String(req.body.locale || 'en'), returnPathOf(req.body), u.customerId);
    u.pendingBilling = [...(u.pendingBilling ?? []).filter((x) => Date.now() - x.at < 2 * 864e5), { sessionId: session.id, kind: 'credits', at: Date.now() }];
    users.save(u);
    res.json({ url: session.url });
  } catch (e) {
    stripeFailed('credits checkout', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/credits/confirm', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'credits_unavailable');
  const sessionId = String(req.body?.sessionId || '');
  const u = users.get(req.user.uid, req.user.email);
  try {
    if (!(u.grantedSessions ?? []).includes(sessionId)) {
      const v = await verifyCreditsSession(sessionId, req.user.uid);
      if (!v) return fail(res, 402, 'payment_pending');
      grantCredits(req.user.uid, v);
    }
    res.json({ ok: true, credits: users.creditBalance(users.get(req.user.uid)) });
  } catch (e) {
    log('[stripe] credits confirm error', e instanceof Error ? e.message : e);
    fail(res, 502, 'payment_provider_error');
  }
});

/** Buys a pass through Stripe Checkout. */
app.post('/api/passes/checkout', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'passes_unavailable');
  const kind = req.body?.kind === 'year' ? 'year' : req.body?.kind === 'pass30' ? 'pass30' : null;
  if (!kind) return fail(res, 400, 'invalid_pass');
  if (!req.body?.acceptWaiver) return fail(res, 400, 'waiver_required');
  const origin = String(req.body.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  const jobId = typeof req.body.jobId === 'string' && store.get(req.body.jobId)?.uid === req.user.uid ? req.body.jobId : undefined;
  // Back to the page the pass was bought from (site pages only).
  const returnPath = typeof req.body.returnPath === 'string' && PAGE.test(req.body.returnPath) ? req.body.returnPath : '/app.html';
  try {
    const { cents } = passPrice(kind, pricingNow());
    const session = await createPassCheckout(req.user, kind, cents, origin, String(req.body.locale || 'en'), jobId, returnPath);
    const u = users.get(req.user.uid, req.user.email);
    u.pendingPasses = [...(u.pendingPasses ?? []).filter((p) => Date.now() - p.at < 2 * 864e5), { sessionId: session.id, jobId, at: Date.now() }];
    users.save(u);
    res.json({ url: session.url });
  } catch (e) {
    stripeFailed('pass checkout', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

/** Confirms a pass after the return from Stripe and unlocks the export it was bought for. */
app.post('/api/passes/confirm', express.json(), async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'passes_unavailable');
  try {
    const sessionId = String(req.body?.sessionId || '');
    let jobId: string | undefined;
    if (users.get(req.user.uid, req.user.email).passes.some((x) => x.sessionId === sessionId)) {
      // Already granted by the webhook.
      jobId = typeof req.body?.jobId === 'string' ? req.body.jobId : undefined;
    } else {
      const p = await verifyPassSession(sessionId, req.user.uid);
      if (!p) return fail(res, 402, 'payment_pending');
      grantPassOnce(req.user.uid, p.kind, p.cents, p.sessionId, req.user.email);
      jobId = p.jobId;
    }
    const job = jobId ? store.get(jobId) : undefined;
    if (job && job.uid === req.user.uid && job.status === 'done' && !job.paid) unlockWithEntitlement(job, req.user);
    res.json({ ok: true, job: job ? store.publicView(job) : null });
  } catch (e) {
    log('[stripe] pass confirm error', e instanceof Error ? e.message : e);
    fail(res, 502, 'payment_provider_error');
  }
});

/** The signed-in user's exports, newest first; pending Stripe payments are re-checked. */
app.get('/api/me/jobs', async (req, res) => {
  if (!req.user) return fail(res, 401, 'login_required');
  const jobs = store.byUser(req.user.uid).slice(0, 50);
  await Promise.all(jobs.map(reconcile));
  res.json({ jobs: jobs.map((j) => store.publicView(j)) });
});

app.post('/api/jobs/:id/checkout', express.json(), async (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  if (job.status !== 'done') return fail(res, 409, 'job_not_ready');
  if (job.paid) return res.json({ paid: true });
  if (!req.body?.acceptWaiver) return fail(res, 400, 'waiver_required');
  if (!job.waiverAcceptedAt) store.update(job, { waiverAcceptedAt: Date.now() });
  if (config.paymentMode === 'free') {
    markPaid(job, { mode: 'free' });
    return res.json({ paid: true });
  }
  if (config.paymentMode === 'demo') return res.json({ demo: true });
  // Free first export, pass, or free re-export: no payment needed.
  if (req.user) {
    const via = unlockWithEntitlement(job, req.user);
    if (via) return res.json({ paid: true, via });
  }
  if (job.params.mode === 'natural') return fail(res, 402, 'pro_required');
  const origin = String(req.body.origin || '');
  if (!isAllowedOrigin(origin)) return fail(res, 400, 'bad_origin');
  try {
    const session = await createCheckout(job, origin, String(req.body.locale || 'en'), req.user);
    store.update(job, { pendingSessionId: session.id });
    res.json({ url: session.url });
  } catch (e) {
    stripeFailed('checkout', e, log);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/jobs/:id/confirm', express.json(), async (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  if (job.paid) return res.json(store.publicView(job));
  if (config.paymentMode !== 'stripe') return fail(res, 400, 'not_stripe');
  try {
    const p = await verifySession(job, String(req.body?.sessionId || ''));
    if (p) markPaid(job, { mode: 'stripe', ...p });
    res.json(store.publicView(job));
  } catch (e) {
    log('[stripe] confirm error', e instanceof Error ? e.message : e);
    fail(res, 502, 'payment_provider_error');
  }
});

app.post('/api/jobs/:id/demo-pay', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  if (config.paymentMode !== 'demo') return fail(res, 403, 'demo_disabled');
  if (job.status !== 'done') return fail(res, 409, 'job_not_ready');
  markPaid(job, { mode: 'demo' });
  res.json(store.publicView(job));
});

app.get('/api/jobs/:id/download/:kind', (req, res) => {
  const job = requireJob(req, res);
  if (!job) return;
  const kind = req.params.kind === '3mf' ? '3mf' : 'zip';
  if (!job.paid) return fail(res, 402, 'payment_required');
  const path = store.outputPath(job.id, kind);
  if (!path) return fail(res, 404, 'file_missing');
  res.download(path, `${job.name}_SplitSTL.${kind}`);
});

app.post('/api/repair', express.raw({ type: '*/*', limit: config.maxUploadBytes }), async (req, res) => {
  if (!gpuInfo().available) return fail(res, 503, 'repair_unavailable');
  // The GPU is shared: repairs need an account (when accounts are on) and are capped per account, per IP and globally.
  if (config.authEnabled && !req.user) return fail(res, 401, 'login_required');
  const who = req.user?.uid ?? req.ip;
  const repairsPerDay = req.user && users.isBusiness(users.get(req.user.uid, req.user.email)) ? pricingNow().businessRepairsPerDay : config.repairsPerDay;
  if (
    rateLimited('repair:' + who, config.repairsPerHour) ||
    rateLimited('repairday:' + who, repairsPerDay, 864e5) ||
    rateLimited('repairip:' + req.ip, repairsPerDay, 864e5)
  )
    return fail(res, 429, 'rate_limited');
  // The public tunnel ends requests after 100 s: refuse a synchronous repair that would wait too long behind other GPU work.
  const repairUser = req.user ? users.get(req.user.uid, req.user.email) : undefined;
  if (gpuQueue.eta() > 70 || gpuQueue.canAccept(req.user?.uid, !!repairUser && users.isBusiness(repairUser))) return fail(res, 503, 'repair_busy');
  if (config.paymentMode === 'stripe' && req.user) {
    const u = users.get(req.user.uid, req.user.email);
    if (!users.isPro(u) && rateLimited('repairfree:' + req.user.uid, config.repairsFreePerDay, 864e5)) return fail(res, 402, 'repair_pro');
  }
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length < 100) return fail(res, 400, 'empty_upload');
  const resolution = Math.max(128, Math.min(768, Number(req.headers['x-resolution']) || 384));
  const t = Date.now();
  try {
    const { stl, stats } = await repairMesh(body, resolution, { uid: req.user?.uid, priority: !!repairUser && users.isBusiness(repairUser) });
    log(`[repair] ${(body.length / 1e6).toFixed(1)} MB in ${Date.now() - t} ms`, JSON.stringify(stats));
    res.setHeader('X-Repair-Stats', JSON.stringify(stats));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.send(gzipSync(stl, { level: 6 }));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log('[repair] failed', msg);
    fail(res, /^gpu_busy|queue_full|user_queue_full/.test(msg) ? 503 : 500, /^gpu_busy|queue_full|user_queue_full/.test(msg) ? 'repair_busy' : 'repair_failed');
  }
});

// ---------------------------------------------------------------- server-side tool jobs (shared by every tool)

/** Image type from its first bytes (uploads are never trusted by name). */
function imageExt(b: Buffer): 'png' | 'jpg' | 'webp' | 'bmp' | 'tif' | null {
  if (b.length < 16) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if ((b[0] === 0x49 && b[1] === 0x49) || (b[0] === 0x4d && b[1] === 0x4d)) return 'tif';
  return null;
}

/** Params sent in the X-Params header (base64url JSON). */
function headerParams(req: Request): Record<string, unknown> {
  try {
    const v = JSON.parse(Buffer.from(String(req.headers['x-params'] || 'e30'), 'base64url').toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** Photo upscaler (lithophane, photo relief): Pro and Business with a daily cap, one a day without Pro. */
app.post('/api/tools/upscale/jobs', express.raw({ type: () => true, limit: '25mb' }), (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  if (!gpuInfo().available) return fail(res, 503, 'tool_missing');
  const body = req.body as Buffer;
  const ext = Buffer.isBuffer(body) ? imageExt(body) : null;
  if (!ext) return fail(res, 400, 'bad_image');
  const u = users.get(who.uid, who.email);
  const biz = users.isBusiness(u), pro = users.isPro(u);
  if (config.paymentMode === 'stripe') {
    const cap = biz ? config.upscalesBusinessPerDay : pro ? config.upscalesProPerDay : config.upscalesFreePerDay;
    if (rateLimited('upscale:' + who.uid, cap, 864e5)) return fail(res, pro ? 429 : 402, pro ? 'daily_limit' : 'upscale_pro');
  }
  const full = gpuQueue.canAccept(who.uid, biz);
  if (full) return fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  const p = headerParams(req);
  const maxSide = Math.max(1024, Math.min(4096, Number(p.maxSide) || 3072));
  const faceSafe = p.faceSafe === true;
  const out = ext === 'jpg' ? 'upscaled.jpg' : 'upscaled.png';
  const job = toolJobs.create('upscale', who, 'gpu', { maxSide, faceSafe }, { [`input.${ext}`]: body });
  toolJobs.start(job, {
    python: config.gpuPython,
    args: (dir) => [config.upscaleScript, '--in', join(dir, `input.${ext}`), '--out', join(dir, out), '--scale', '4', '--max-side', String(maxSide), ...(faceSafe ? ['--face-safe'] : [])],
    estimateSec: 8, minFreeMb: 1500, timeoutMs: 10 * 60_000, priority: biz, outputs: [out],
  });
  log(`[upscale ${job.id}] by ${who.email ?? who.uid} (${(body.length / 1e6).toFixed(1)} MB ${ext})`);
  res.status(201).json(toolJobs.publicView(job));
});

// HD depth for the photo relief (Depth Anything 3 Mono Large on the GPU, paid with credits): server/depth.ts
mountDepth(app, { log, fail, who: image3dUser, users, toolJobs, imageExt, refreshSub, includedCredits });
// AI tracing for the logo → 3D page (Unlimited SVG on the GPU, paid with credits): server/svgtrace.ts
mountSvgTrace(app, { log, fail, who: image3dUser, users, toolJobs, imageExt, headerParams, refreshSub, includedCredits });

const TOOL_JOB_ID = /^[\w-]{16}$/;
/** The job when this request may see it: jobs of an account are private, anonymous ones are known by their id. */
function requireToolJob(req: Request, res: Response): ToolJob | null {
  const id = String(req.params.id);
  const job = TOOL_JOB_ID.test(id) ? toolJobs.get(id) : undefined;
  // Same identity as when the job was created (the local account when accounts are off).
  if (!job || (job.uid && job.uid !== image3dUser(req)?.uid)) {
    fail(res, 404, 'not_found');
    return null;
  }
  return job;
}

/** Parametric parts: STL free (rate-limited), STEP and 3MF with Pro. Params in X-Params: { kind, params, formats }. */
const CAD_KINDS = new Set(['enclosure', 'hinge', 'thread', 'knob', 'standoff', 'bracket', 'cable_clip']);
app.post('/api/tools/cad/jobs', express.raw({ type: () => true, limit: '64kb' }), (req, res) => {
  if (!existsSync(config.cadPython)) return fail(res, 503, 'tool_missing');
  const p = headerParams(req);
  const kind = String(p.kind || '');
  if (!CAD_KINDS.has(kind)) return fail(res, 400, 'bad_kind');
  const formats = ['stl', ...(Array.isArray(p.formats) ? p.formats : []).filter((f): f is string => f === 'step' || f === '3mf')];
  const params = p.params && typeof p.params === 'object' ? p.params : {};
  const json = JSON.stringify(params);
  if (json.length > 20_000) return fail(res, 400, 'bad_params');
  const who = req.user ?? (config.authEnabled ? null : { uid: 'local' });
  const u = who ? users.get(who.uid, (who as { email?: string }).email) : null;
  const pro = !!u && users.isPro(u), biz = !!u && users.isBusiness(u);
  if (config.paymentMode === 'stripe' && formats.length > 1 && !pro) return fail(res, who ? 402 : 401, who ? 'cad_pro' : 'login_required');
  if (config.paymentMode === 'stripe' && rateLimited('cad:' + (who?.uid ?? req.ip), pro ? 300 : config.cadFreePerDay, 864e5)) return fail(res, 429, 'daily_limit');
  const full = cpuQueue.canAccept(who?.uid, biz);
  if (full) return fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  const job = toolJobs.create('cad', who ?? {}, 'cpu', { kind, formats }, { 'params.json': Buffer.from(json) });
  toolJobs.start(job, {
    python: config.cadPython,
    args: (dir) => [config.cadScript, '--kind', kind, '--params', '@' + join(dir, 'params.json'), '--out', dir, '--formats', formats.join(','), '--name', kind],
    estimateSec: 8, timeoutMs: 120_000, priority: biz, outputs: formats.map((f) => `${kind}.${f}`),
  });
  res.status(201).json(toolJobs.publicView(job));
});

/** Resin hollowing: once a day with the default settings without Pro; custom wall, holes and plugs with Pro. */
app.post('/api/tools/hollow/jobs', express.raw({ type: () => true, limit: config.maxUploadBytes }), (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  if (!existsSync(config.meshPython)) return fail(res, 503, 'tool_missing');
  const body = req.body as Buffer;
  const ext = /\.(stl|obj|3mf|glb|ply)$/i.exec(decodeURIComponent(String(req.headers['x-file-name'] || 'model.stl')))?.[1]?.toLowerCase() ?? 'stl';
  if (!Buffer.isBuffer(body) || body.length < 84) return fail(res, 400, 'empty_upload');
  const p = headerParams(req);
  const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
  const wall = clamp(p.wall, 0.8, 6, 2), holes = Math.round(clamp(p.holes, 0, 4, 2)), holeD = clamp(p.holeD, 1.5, 8, 3);
  const side = p.side === 'top' || p.side === 'auto' ? p.side : 'bottom';
  const plugs = p.plugs !== false;
  const u = users.get(who.uid, who.email);
  const pro = users.isPro(u), biz = users.isBusiness(u);
  const custom = wall !== 2 || holes !== 2 || holeD !== 3 || side !== 'bottom';
  if (config.paymentMode === 'stripe') {
    if (custom && !pro) return fail(res, 402, 'hollow_pro');
    if (rateLimited('hollow:' + who.uid, pro ? config.hollowsProPerDay : config.hollowsFreePerDay, 864e5)) return fail(res, pro ? 429 : 402, pro ? 'daily_limit' : 'hollow_pro');
  }
  const full = cpuQueue.canAccept(who.uid, biz);
  if (full) return fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  const job = toolJobs.create('hollow', who, 'cpu', { wall, holes, holeD, side, plugs }, { [`input.${ext}`]: body });
  toolJobs.start(job, {
    python: config.meshPython,
    args: (dir) => [config.hollowScript, '--in', join(dir, `input.${ext}`), '--out', dir, '--wall', String(wall), '--holes', String(holes), '--hole-d', String(holeD), '--hole-side', side, ...(plugs ? [] : ['--no-plugs'])],
    estimateSec: 15, timeoutMs: 6 * 60_000, priority: biz, outputs: ['hollow.stl', 'plugs.stl'],
  });
  log(`[hollow ${job.id}] by ${who.email ?? who.uid} (${(body.length / 1e6).toFixed(1)} MB ${ext})`);
  res.status(201).json(toolJobs.publicView(job));
});

/**
 * STL converter, STEP on our PC (OpenCascade, cpuQueue): mesh (STL/OBJ/3MF) → STEP, or STEP/STP → STL + 3MF.
 * Same sign-in rule as hollowing. Mesh → STEP: free up to STEP_FREE_TRIANGLES, Pro up to STEP_PRO_TRIANGLES (402
 * step_pro in between); STEP input up to STEP_MAX_INPUT_MB. Params in X-Params: { deflection } (STEP → STL, mm).
 * The uploaded file is deleted when the job ends (server/step.ts).
 */
app.post('/api/tools/step/jobs', express.raw({ type: () => true, limit: config.maxUploadBytes }), (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  if (!stepAvailable()) return fail(res, 503, 'tool_missing');
  if (rateLimited('steppost:' + req.ip, stepConfig.perIpPerHour)) return fail(res, 429, 'rate_limited');
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length < 84) return fail(res, 400, 'empty_upload');
  let fileName = 'model.stl';
  try {
    fileName = decodeURIComponent(String(req.headers['x-file-name'] || fileName)).slice(0, 200);
  } catch {
    /* keep the default */
  }
  const input = sniffUpload(body, fileName);
  if (!input) return fail(res, 400, 'bad_file');
  if (body.length > (input.kind === 'step' ? stepConfig.maxStepMb : stepConfig.maxMeshMb) * 1048576) return fail(res, 413, 'file_too_large');
  const u = users.get(who.uid, who.email);
  const pro = users.isPro(u), biz = users.isBusiness(u);
  // Pro sizes are free while payments are off (beta), like the other Pro options.
  const limit = pro || config.paymentMode !== 'stripe' ? stepConfig.proTriangles : stepConfig.freeTriangles;
  if (input.kind === 'mesh' && input.triangles !== null && input.triangles > limit)
    return fail(res, input.triangles <= stepConfig.proTriangles ? 402 : 413, input.triangles <= stepConfig.proTriangles ? 'step_pro' : 'too_many_triangles');
  if (config.paymentMode === 'stripe' && rateLimited('step:' + who.uid, pro ? stepConfig.proPerDay : stepConfig.freePerDay, 864e5)) return fail(res, 429, 'daily_limit');
  const full = cpuQueue.canAccept(who.uid, biz);
  if (full) return fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  const toStep = input.kind === 'mesh';
  const deflection = stepDeflection(headerParams(req).deflection);
  const name = safeBaseName(fileName);
  const inputName = `input.${input.ext}`;
  const job = toolJobs.create('step', who, 'cpu', toStep ? { direction: 'to-step', triangles: input.triangles, limit } : { direction: 'from-step', deflection }, { [inputName]: body });
  toolJobs.start(
    job,
    {
      python: stepConfig.python,
      args: (dir) => [
        stepConfig.script, toStep ? '--to-step' : '--from-step', '--in', join(dir, inputName), '--out', dir, '--name', name,
        ...(toStep ? ['--max-triangles', String(limit)] : ['--deflection', String(deflection), '--formats', 'stl,3mf', '--max-triangles', String(stepConfig.meshMaxTriangles)]),
      ],
      estimateSec: stepEstimateSec(input, body.length), timeoutMs: stepConfig.timeoutMin * 60_000, priority: biz,
      outputs: toStep ? ['model.step', 'model.step.zip'] : ['model.stl', 'model.3mf'],
      env: { STEP_MEMORY_MB: String(stepConfig.memoryMb) },
    },
    (j) => deleteStepInput(toolJobs.folder(j.id)),
  );
  log(`[step ${job.id}] by ${who.email ?? who.uid}: ${toStep ? `${input.ext} → STEP${input.triangles !== null ? `, ${input.triangles} triangles` : ''}` : `STEP → STL, ${deflection} mm`} (${(body.length / 1e6).toFixed(1)} MB)`);
  res.status(201).json(toolJobs.publicView(job));
});

// ---------- photo scan (photogrammetry) ----------
/** The engine is there (or a test stub replaces it). */
function scanAvailable() {
  if (!existsSync(config.scanPython) || !existsSync(config.scanScript)) return false;
  return !config.scanScript.endsWith(join('gpu', 'scan.py')) || existsSync(join(config.scanMeshroomDir, 'aliceVision', 'bin'));
}

const SCAN_MIN_PHOTOS = 20, SCAN_MAX_PHOTOS = 100, SCAN_MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const SCAN_NAME = /^[\w-][\w.-]{0,99}$/;
const SCAN_EXT = /\.(jpe?g|png|webp|tiff?|bmp)$/i;

/** camera.json from the page (EXIF read in the browser before resizing): only known photos and plain values are kept. */
function scanCameras(raw: Uint8Array | undefined, photos: Set<string>): Record<string, Record<string, string | number>> | null {
  if (!raw || raw.length > 256 * 1024) return null;
  try {
    const j = JSON.parse(Buffer.from(raw).toString('utf8')) as Record<string, Record<string, unknown>>;
    const out: Record<string, Record<string, string | number>> = {};
    for (const [name, c] of Object.entries(j ?? {})) {
      if (!photos.has(name) || !c || typeof c !== 'object') continue;
      const e: Record<string, string | number> = {};
      for (const k of ['make', 'model'] as const) if (typeof c[k] === 'string' && c[k]) e[k] = String(c[k]).replace(/[^\w .,()+/-]/g, '').slice(0, 64);
      for (const [k, max] of [['focal_mm', 1000], ['focal35', 2000]] as const) {
        const v = Number(c[k]);
        if (Number.isFinite(v) && v > 0 && v < max) e[k] = v;
      }
      if (Object.keys(e).length) out[name] = e;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

/**
 * Photo scan: one ZIP (stored, built in the browser) of 20–100 photos plus an optional camera.json → watertight STL
 * (gpu/scan.py, AliceVision on the GPU, through gpuQueue). Params in X-Params: { quality: 'fast'|'standard',
 * sizeMm: 0 | 10–2000, axis: 'longest'|'x'|'y'|'z', keepGround }. Paid mode: each account's first scan is free, then
 * `scanCredits` credits (402 credits_required), at most SCANS_PER_DAY a day (Business: SCANS_PER_DAY_BUSINESS).
 */
app.post('/api/tools/scan/jobs', express.raw({ type: () => true, limit: config.maxUploadBytes }), async (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  if (!scanAvailable()) return fail(res, 503, 'tool_missing');
  if (rateLimited('scanpost:' + who.uid, 30)) return fail(res, 429, 'rate_limited');
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || body.length < 100) return fail(res, 400, 'empty_upload');
  // Read the archive: flat, safe names, images only (checked by their bytes), each one at most 15 MB.
  let problem = '';
  let count = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(body.buffer, body.byteOffset, body.length), {
      filter: (f) => {
        if (f.name.endsWith('/')) return false;
        if (f.name === 'camera.json') return f.originalSize <= 256 * 1024;
        if (!SCAN_NAME.test(f.name) || !SCAN_EXT.test(f.name) || f.originalSize > SCAN_MAX_PHOTO_BYTES) {
          problem ||= 'bad_image';
          return false;
        }
        if (++count > SCAN_MAX_PHOTOS) {
          problem ||= 'too_many_images';
          return false;
        }
        return true;
      },
    });
  } catch {
    return fail(res, 400, 'bad_upload');
  }
  if (problem) return fail(res, 400, problem);
  const photos = Object.keys(files).filter((n) => n !== 'camera.json');
  for (const n of photos) if (!imageExt(Buffer.from(files[n].buffer, files[n].byteOffset, files[n].length))) return fail(res, 400, 'bad_image');
  if (photos.length < SCAN_MIN_PHOTOS) return fail(res, 400, 'too_few_images');
  const p = headerParams(req);
  const quality = p.quality === 'fast' ? 'fast' : 'standard';
  const sizeMm = Number(p.sizeMm) || 0;
  if (sizeMm && (sizeMm < 10 || sizeMm > 2000)) return fail(res, 400, 'bad_params');
  const axis = ['x', 'y', 'z'].includes(String(p.axis)) ? String(p.axis) : 'longest';
  const keepGround = p.keepGround === true;
  const u = users.get(who.uid, who.email);
  const biz = users.isBusiness(u);
  const full = gpuQueue.canAccept(who.uid, biz);
  if (full) return fail(res, 503, full.code === 'user_queue_full' ? 'user_queue_full' : 'server_busy');
  // Payment: free mode, else the first scan of the account, else credits.
  let paidVia = 'free';
  let credits: ToolJob['credits'];
  if (config.paymentMode === 'stripe') {
    const today = toolJobs.byUser(who.uid, 'scan').filter((j) => j.status !== 'error' && Date.now() - j.createdAt < 864e5).length;
    if (today >= (biz ? config.scansPerDayBusiness : config.scansPerDay)) return fail(res, 429, 'daily_limit');
    await refreshSub(u);
    users.refreshIncluded(u, includedCredits(u));
    if (!u.freeScanUsedAt) {
      u.freeScanUsedAt = Date.now();
      users.save(u);
      paidVia = 'first_free';
    } else {
      const spent = users.spendCredits(u, pricingNow().scanCredits);
      if (!spent) return fail(res, 402, 'credits_required');
      credits = spent;
      paidVia = 'credits';
    }
  }
  const job = toolJobs.create('scan', { ...who, emailOk: req.user?.emailVerified === true, lang: pickLang(p.lang) }, 'gpu', { quality, sizeMm, axis, keepGround, photos: photos.length });
  const dir = toolJobs.folder(job.id);
  mkdirSync(join(dir, 'images'), { recursive: true });
  for (const n of photos) writeFileSync(join(dir, 'images', n), files[n]);
  const cams = scanCameras(files['camera.json'], new Set(photos));
  if (cams) writeFileSync(join(dir, 'images', 'camera.json'), JSON.stringify(cams));
  toolJobs.update(job, { paidVia, credits });
  const timeoutMs = config.scanTimeoutMin * 60_000;
  toolJobs.start(
    job,
    {
      python: config.scanPython,
      args: (d) => [
        config.scanScript, '--images', join(d, 'images'), '--out', d, '--quality', quality,
        ...(sizeMm ? ['--size-mm', String(sizeMm), '--axis', axis] : []), ...(keepGround ? ['--keep-ground'] : []),
        // scan.py stops itself (error "timeout") a little before the queue would kill it
        '--timeout', String(Math.max(60, timeoutMs / 1000 - 120)),
      ],
      estimateSec: quality === 'fast' ? 180 : 240, minFreeMb: config.scanMinFreeMb, timeoutMs, priority: biz, outputs: ['scan.stl', 'preview.stl'],
    },
    (j) => rmSync(join(toolJobs.folder(j.id), 'images'), { recursive: true, force: true }),
  );
  log(`[scan ${job.id}] by ${who.email ?? who.uid} (${photos.length} photos, ${(body.length / 1e6).toFixed(1)} MB, ${quality}${sizeMm ? `, ${sizeMm} mm ${axis}` : ''}${keepGround ? ', base kept' : ''}, ${paidVia})`);
  res.status(201).json(toolJobs.publicView(job));
});

app.get('/api/tools/jobs/:id', (req, res) => {
  const job = requireToolJob(req, res);
  if (job) toolJobs.seen(job.id);
  if (job) res.json(toolJobs.publicView(job));
});

app.get('/api/tools/jobs/:id/files/:name', (req, res) => {
  const job = requireToolJob(req, res);
  if (!job) return;
  const path = toolJobs.file(job, String(req.params.name));
  if (!path) return fail(res, 404, 'not_found');
  res.download(path, `${job.tool}-${job.id.slice(0, 6)}-${String(req.params.name)}`);
});

app.delete('/api/tools/jobs/:id', (req, res) => {
  const job = requireToolJob(req, res);
  if (!job) return;
  toolJobs.cancel(job);
  res.json({ ok: true });
});

app.get('/api/me/tools', (req, res) => {
  const who = image3dUser(req);
  if (!who) return fail(res, 401, 'login_required');
  const tool = typeof req.query.tool === 'string' ? req.query.tool : undefined;
  res.json({ jobs: toolJobs.byUser(who.uid, tool).slice(0, 30).map((j) => toolJobs.publicView(j)) });
});

/** Where the shared GPU queue stands, for pages that show "n jobs before yours". */
app.get('/api/gpu/queue', (_req, res) => {
  const s = gpuQueue.snapshot();
  res.json({ running: s.running.map((t) => t.kind), waiting: s.waiting.length, etaSec: gpuQueue.eta() });
});

// Optional plugins (PLUGINS in .env): APIs of other sites that share the GPU queue, mounted before the /api 404 handler.
app.use(pluginRouter);
await loadPlugins({
  log, rateLimited, isAllowedOrigin, engineAvailable, imageType, imageSize,
  isOwner: (uid, email) => users.isOwner(users.get(uid, email)),
});

app.use('/api', (_req, res) => fail(res, 404, 'not_found'));

// Local all-in-one mode: serve the built website too.
if (existsSync(config.staticDir)) app.use(express.static(config.staticDir, { extensions: ['html'] }));

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as { type?: string; status?: number };
  if (e?.type === 'entity.too.large') return fail(res, 413, 'file_too_large');
  log('[http] error', err);
  fail(res, e?.status && e.status < 500 ? e.status : 500, 'internal');
});

store.cleanup();
setInterval(() => store.cleanup(), 36e5).unref();
image3d.cleanup();
setInterval(() => image3d.cleanup(), 36e5).unref();
toolJobs.cleanup();
setInterval(() => toolJobs.cleanup(), 36e5).unref();

app.listen(config.port, (err?: Error) => {
  // Express 5 calls back with the error when the port can't be taken: exit, so the launcher starts us again in 3 s
  // (staying alive without listening left the API down for good).
  if (err) {
    log(`cannot listen on port ${config.port}: ${err.message}`);
    process.exit(1);
  }
  log(`SplitSTL API v${VERSION} on http://localhost:${config.port} — payments: ${config.paymentMode}, workers: ${config.workers}`);
  probeGpu().then((g) => log(g.available ? `[gpu] repair ready on ${g.device ?? 'CPU'}${g.cuda ? ' (CUDA)' : ''}` : '[gpu] repair unavailable'));
  // The owner gets an e-mail when the Stripe key stops working (checked now, then every 6 h) and, through the heartbeat, when the API stops.
  void checkStripeKey(log);
  setInterval(() => void checkStripeKey(log), 6 * 3600_000).unref();
  startHeartbeat(log);
});
