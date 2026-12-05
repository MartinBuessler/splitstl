// Image → 3D figure jobs: stored on disk, run through the shared GPU queue (one GPU task at a time, every tool).
// While ComfyUI is down (paused at night, crashed, restarting), paid jobs wait in a hold list instead of failing: they
// go to the GPU queue as soon as the engine answers again, and fail (credits back) after IMAGE3D_HOLD_HOURS.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config } from './config';
import type { Lang } from './notify';
import { gpuQueue, QueueFull, runTool } from './tasks';

export type Image3dStatus = 'awaiting_payment' | 'queued' | 'running' | 'done' | 'error';
/** figure: a photo as it is · gift: a photo in high quality, for a figurine on a base · text: drawn from a description first. */
export type Image3dMode = 'figure' | 'gift' | 'text';

/** Gift figurines, text → 3D and AMS colours cost the premium price (more GPU time). */
export const isPremium = (j: { mode?: Image3dMode; colors?: number }) => j.mode === 'gift' || j.mode === 'text' || (j.colors ?? 0) > 0;

export interface Image3dJob {
  id: string;
  createdAt: number;
  updatedAt: number;
  uid: string;
  email?: string;
  name: string;
  ext: 'png' | 'jpg' | 'webp';
  sizeMm: number;
  quality: 'quick' | 'standard';
  mode?: Image3dMode;
  /** Filaments of the multicolour 3MF (0 or absent: none). */
  colors?: number;
  /** Text mode: what to draw. */
  prompt?: string;
  status: Image3dStatus;
  stage: string;
  fraction: number;
  paid: boolean;
  paidVia?: string;
  /** Credits spent on this figure (given back if the generation fails). */
  credits?: { included: number; purchased: number };
  priceCents: number;
  pendingSessionId?: string;
  waiverAcceptedAt?: number;
  startedAt?: number;
  result?: { sizeMm: number[]; faces: number; volumeCm3: number | null; watertight: boolean; seconds: number; palette?: string[] };
  error?: string;
  /** Language of the page that ordered it (e-mails). */
  lang?: Lang;
  /** The account's address is verified: we may e-mail it when the figure is ready. */
  emailOk?: boolean;
  /** The job had to wait for the engine (it then always gets an e-mail at the end). */
  held?: boolean;
  heldSince?: number;
  /** Times the engine or the GPU was missing when the job went to run. */
  retries?: number;
  /** The end-of-job e-mail went out. */
  notified?: boolean;
}

const dir = () => join(config.dataDir, 'image3d');

export class Image3dStore {
  private jobs = new Map<string, Image3dJob>();
  /** Job id → its task in the GPU queue. */
  private tasks = new Map<string, string>();
  /** SplitSTL Business jobs go before standard ones. */
  priority: (job: Image3dJob) => boolean = () => false;
  /** Called at most every check while the engine is down (the owner's alert decides how often to e-mail). */
  onEngineDown: (heldJobs: number, downMinutes: number) => void = () => {};
  /** Jobs waiting for the engine, oldest first. */
  private heldIds: string[] = [];
  /** gpu_busy: the job waits for the card to be free again before its next try. */
  private retryAt = new Map<string, number>();
  /** Last time the page asked about a job (no e-mail while someone watches it). */
  private seenAt = new Map<string, number>();
  private downSince = 0;
  private timer: ReturnType<typeof setInterval>;

  constructor(
    private onDone: (job: Image3dJob) => void = () => {},
    private onFail: (job: Image3dJob) => void = () => {},
  ) {
    mkdirSync(dir(), { recursive: true });
    for (const id of readdirSync(dir())) {
      try {
        const job = JSON.parse(readFileSync(join(dir(), id, 'job.json'), 'utf8')) as Image3dJob;
        this.jobs.set(job.id, job);
      } catch {
        /* ignore broken dirs */
      }
    }
    // Jobs interrupted by a restart run again (they wait for the first engine check).
    for (const job of [...this.jobs.values()].sort((a, b) => a.createdAt - b.createdAt))
      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'queued';
        this.enqueue(job, true);
      }
    this.timer = setInterval(() => void this.watch(), config.image3dCheckMs);
    this.timer.unref?.();
  }

  close() {
    clearInterval(this.timer);
  }

  /** The page asked about this job just now. */
  seen(id: string) {
    this.seenAt.set(id, Date.now());
  }

  /** Milliseconds since the page last asked about the job (Infinity: never since the server started). */
  unseenFor(id: string) {
    const t = this.seenAt.get(id);
    return t === undefined ? Infinity : Date.now() - t;
  }

  heldCount() {
    return this.heldIds.length;
  }

  private hold(job: Image3dJob) {
    if (!this.heldIds.includes(job.id)) this.heldIds.push(job.id);
    this.update(job, { status: 'queued', stage: 'waiting_engine', fraction: 0, held: true, heldSince: job.heldSince ?? Date.now() });
  }

  private unhold(id: string) {
    this.heldIds = this.heldIds.filter((x) => x !== id);
  }

  /** Every check: jobs that waited too long fail, the others go to the GPU queue once the engine answers. */
  private async watch() {
    const up = await engineAvailable();
    const now = Date.now();
    if (up) this.downSince = 0;
    else if (!this.downSince) this.downSince = now;
    for (const id of [...this.heldIds]) {
      const job = this.jobs.get(id);
      if (!job) this.unhold(id);
      else if (now - (job.heldSince ?? now) > config.image3dHoldHours * 3600_000) {
        this.unhold(id);
        this.fail(job, new Error('engine_offline: waited too long'), true);
      }
    }
    if (up)
      for (const id of [...this.heldIds]) {
        if ((this.retryAt.get(id) ?? 0) > now) continue;
        const job = this.jobs.get(id);
        this.unhold(id);
        this.retryAt.delete(id);
        if (job) this.enqueue(job, true);
      }
    if (!up && now - this.downSince >= config.image3dDownAlertMin * 60_000) this.onEngineDown(this.heldIds.length, Math.round((now - this.downSince) / 60_000));
  }

  folder(id: string) {
    return join(dir(), id);
  }

  /** `image` is null in text mode: the worker draws input.png from the prompt. */
  create(job: Omit<Image3dJob, 'id' | 'createdAt' | 'updatedAt'>, image: Buffer | null): Image3dJob {
    const full: Image3dJob = { ...job, id: randomBytes(12).toString('base64url'), createdAt: Date.now(), updatedAt: Date.now() };
    mkdirSync(this.folder(full.id), { recursive: true });
    if (image) writeFileSync(join(this.folder(full.id), `input.${full.ext}`), image);
    if (full.prompt) writeFileSync(join(this.folder(full.id), 'prompt.txt'), full.prompt);
    this.save(full);
    this.jobs.set(full.id, full);
    return full;
  }

  get(id: string) {
    return this.jobs.get(id);
  }

  byUser(uid: string) {
    return [...this.jobs.values()].filter((j) => j.uid === uid).sort((a, b) => b.createdAt - a.createdAt);
  }

  all() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  update(job: Image3dJob, patch: Partial<Image3dJob>, persist = true) {
    Object.assign(job, patch, { updatedAt: Date.now() });
    if (persist) this.save(job);
  }

  private save(job: Image3dJob) {
    const f = join(this.folder(job.id), 'job.json');
    writeFileSync(f + '.tmp', JSON.stringify(job, null, 1));
    renameSync(f + '.tmp', f);
  }

  file(job: Image3dJob, kind: 'stl' | 'preview' | '3mf' | 'image'): string | null {
    // The coloured preview (GLB) replaces the plain one when the figure has AMS colours.
    const names = kind === 'stl' ? ['figure.stl'] : kind === '3mf' ? ['figure.3mf'] : kind === 'preview' ? ['preview.glb', 'preview.stl'] : [`input.${job.ext}`];
    for (const n of names) {
      const p = join(this.folder(job.id), n);
      if (existsSync(p)) return p;
    }
    return null;
  }

  /** Jobs waiting before this one (0 = running); a job waiting for the engine comes after every GPU task. */
  position(id: string) {
    const h = this.heldIds.indexOf(id);
    if (h >= 0) return gpuQueue.size() + h;
    return gpuQueue.position(this.tasks.get(id));
  }

  /** Seconds until this job should be done (0: unknown, for example while it waits for the engine). */
  eta(id: string) {
    const t = this.tasks.get(id);
    return t ? gpuQueue.eta(t) : 0;
  }

  pending() {
    return gpuQueue.size('image3d');
  }

  /** Null when the GPU queue (or, while the engine is down, the hold list) would take a new job from this account. */
  canAccept(uid: string, priority: boolean): QueueFull | null {
    const full = gpuQueue.canAccept(uid, priority);
    if (full) return full;
    if (this.heldIds.length >= config.image3dMaxHeld) return new QueueFull('queue_full');
    const snap = gpuQueue.snapshot();
    const mine = [...snap.running, ...snap.waiting].filter((t) => t.uid === uid).length + this.heldIds.filter((id) => this.jobs.get(id)?.uid === uid).length;
    return mine >= config.gpuPerUser * (priority ? 2 : 1) ? new QueueFull('user_queue_full') : null;
  }

  /** Paid jobs go to the GPU queue. */
  enqueue(job: Image3dJob, force = true) {
    if (this.tasks.has(job.id) || this.heldIds.includes(job.id)) return;
    // The engine is down (or the card was busy a moment ago): the job waits for the next check.
    if (!engineUp || (this.retryAt.get(job.id) ?? 0) > Date.now()) return this.hold(job);
    this.update(job, { status: 'queued', stage: 'queued', fraction: 0 });
    const estimate = (job.mode === 'gift' ? 330 : job.quality === 'quick' ? 130 : 220) + (job.mode === 'text' ? 70 : 0) + (job.colors ? 190 : 0);
    const { id, done } = gpuQueue.submit({
      kind: 'image3d', uid: job.uid, label: job.mode ?? 'figure', priority: this.priority(job), estimateSec: estimate, force,
      minFreeMb: config.image3dMinFreeMb, timeoutMs: config.image3dTimeoutMin * 60_000,
      run: (signal) => this.run(job, signal),
    });
    this.tasks.set(job.id, id);
    // Refused before running (no free VRAM in time, cancelled): the job fails and its credits come back.
    done.catch((e) => this.fail(job, e)).finally(() => this.tasks.delete(job.id));
  }

  /** `final`: no more waiting (the hold time is over). */
  private fail(job: Image3dJob, e: unknown, final = false) {
    if (job.status === 'error' || job.status === 'done') return;
    const msg = e instanceof Error ? e.message : String(e);
    const engineGone = msg.startsWith('engine_offline'), cardBusy = msg.startsWith('gpu_busy');
    if (engineGone) markEngineDown();
    // The engine went away or the card stayed busy: wait for the service instead of failing (3 tries).
    if (!final && (engineGone || cardBusy) && (job.retries ?? 0) < 3 && Date.now() - (job.heldSince ?? Date.now()) < config.image3dHoldHours * 3600_000) {
      job.retries = (job.retries ?? 0) + 1;
      if (cardBusy) this.retryAt.set(job.id, Date.now() + 10 * 60_000);
      this.hold(job);
      console.log(new Date().toISOString(), `[image3d ${job.id}] waits for the service (${msg.slice(0, 120)}), try ${job.retries}`);
      return;
    }
    this.update(job, { status: 'error', stage: 'error', error: msg.startsWith('engine_offline') ? 'engine_offline' : msg.startsWith('gpu_busy') ? 'server_busy' : 'generation_failed' });
    console.log(new Date().toISOString(), `[image3d ${job.id}] failed: ${msg.slice(0, 400)}`);
    this.onFail(job);
  }

  private async run(job: Image3dJob, signal: AbortSignal) {
    this.update(job, { status: 'running', stage: 'starting', fraction: 0.01, startedAt: Date.now() });
    try {
      const out = await runWorker(job, this.folder(job.id), (fraction, stage) => this.update(job, { fraction, stage }, false), signal);
      if (!out.ok) throw new Error(out.error || 'generation_failed');
      this.update(job, {
        status: 'done', stage: 'done', fraction: 1,
        result: {
          sizeMm: out.size_mm, faces: out.faces, volumeCm3: out.volume_cm3, watertight: out.watertight, seconds: Math.round((Date.now() - (job.startedAt ?? Date.now())) / 1000),
          ...(out.palette?.length ? { palette: out.palette } : {}),
        },
      });
      this.onDone(job);
    } catch (e) {
      this.fail(job, e);
    }
  }

  /** Removes old jobs (paid results are kept like exports). */
  cleanup() {
    const now = Date.now();
    for (const job of this.jobs.values()) {
      const age = now - job.createdAt;
      const expired = job.paid ? age > config.paidTtlDays * 864e5 : age > config.unpaidTtlHours * 36e5;
      if (!expired || job.status === 'running' || job.status === 'queued') continue;
      rmSync(this.folder(job.id), { recursive: true, force: true });
      this.jobs.delete(job.id);
    }
  }

  publicView(job: Image3dJob) {
    return {
      id: job.id, createdAt: job.createdAt, name: job.name, status: job.status, stage: job.stage, fraction: job.fraction,
      sizeMm: job.sizeMm, quality: job.quality, mode: job.mode ?? 'figure', colors: job.colors ?? 0, prompt: job.prompt?.slice(0, 160), paid: job.paid, paidVia: job.paidVia, priceCents: job.priceCents, result: job.result, error: job.error,
      position: this.position(job.id), etaSec: job.status === 'queued' || job.status === 'running' ? this.eta(job.id) : 0,
      waitingEngine: this.heldIds.includes(job.id), emailNotify: !!(job.emailOk && job.email), expiresAt: job.createdAt + (job.paid ? config.paidTtlDays * 864e5 : config.unpaidTtlHours * 36e5),
    };
  }
}

interface WorkerResult {
  ok: boolean;
  error?: string;
  size_mm: number[];
  faces: number;
  volume_cm3: number | null;
  watertight: boolean;
  palette?: string[];
}

/** Runs gpu/image3d.py with the engine's Python and streams its progress lines. */
async function runWorker(job: Image3dJob, folder: string, progress: (f: number, stage: string) => void, signal: AbortSignal): Promise<WorkerResult> {
  if (!existsSync(config.image3dPython)) return { ok: false, error: 'engine_offline: python missing' } as WorkerResult;
  const args = [config.image3dScript, join(folder, `input.${job.ext}`), folder, '--quality', job.mode === 'gift' ? 'high' : job.quality, '--size', String(job.sizeMm)];
  if (job.colors) args.push('--colors', String(job.colors));
  if (job.mode === 'text') args.push('--prompt-file', join(folder, 'prompt.txt'));
  const out = await runTool(config.image3dPython, args, { signal, cwd: resolve('.'), env: { IMAGE3D_ENGINE_DIR: config.image3dEngineDir }, onProgress: progress });
  if (!out.ok && (out.error === 'tool_failed' || out.error === 'timeout')) return { ...out, error: `generation_failed: ${out.error} ${String(out.detail ?? '').slice(-400)}` } as unknown as WorkerResult;
  if (!out.ok && out.error === 'tool_missing') return { ok: false, error: 'engine_offline: ' + out.detail } as WorkerResult;
  return out as unknown as WorkerResult;
}

/**
 * Background removal: the Trellis2 preprocessing node calls rembg.remove() without a session, so rembg's default model
 * runs. rembg 2.0.76 defaults to u2net (Apache 2.0); newer releases default to bria-rmbg (RMBG-2.0, CC BY-NC). If the
 * engine's rembg ever defaults to a model outside this list, image → 3D stays off (same rule as scripts/licence-guard.mjs).
 */
const REMBG_OK = new Set(['u2net', 'u2netp', 'silueta', 'isnet-general-use', 'birefnet-general', 'birefnet-general-lite', 'birefnet-dynamic']);
let rembgOk = true, rembgCheckedAt = 0;
function rembgDefaultAllowed(): boolean {
  if (Date.now() - rembgCheckedAt < 300_000) return rembgOk;
  rembgCheckedAt = Date.now();
  const file = join(dirname(config.image3dPython), '..', 'Lib', 'site-packages', 'rembg', 'session_factory.py');
  if (!existsSync(file)) return (rembgOk = true); // no rembg: nothing runs a default model
  const model = /def new_session\(\s*model_name: str = "([^"]+)"/.exec(readFileSync(file, 'utf8'))?.[1];
  const ok = !!model && REMBG_OK.has(model);
  if (!ok && rembgOk) console.log(new Date().toISOString(), `[image3d] OFF: rembg default model "${model ?? 'unreadable'}" is not on the licence allowlist`);
  return (rembgOk = ok);
}

/** True when ComfyUI answers (checked at most every IMAGE3D_CHECK_MS) and the background removal is licence-clean. */
let engineUp = false, checkedAt = 0;
export async function engineAvailable(): Promise<boolean> {
  if (engineOff()) return false;
  if (Date.now() - checkedAt < config.image3dCheckMs) return engineUp;
  checkedAt = Date.now();
  try {
    const r = await fetch(config.comfyHealthUrl, { signal: AbortSignal.timeout(2000) });
    engineUp = r.ok;
  } catch {
    engineUp = false;
  }
  return engineUp;
}

/** The engine cannot run at all (files missing, background removal off the licence list): no job is taken. */
function engineOff() {
  return !existsSync(config.image3dPython) || !existsSync(config.image3dEngineDir) || !rembgDefaultAllowed();
}

/** up: ComfyUI answers · down: it doesn't (paused, crashed, restarting), jobs wait for it · off: image → 3D can't run. */
export async function engineState(): Promise<'up' | 'down' | 'off'> {
  if (engineOff()) return 'off';
  return (await engineAvailable()) ? 'up' : 'down';
}

/** A job just found the engine gone: trust that until the next check. */
function markEngineDown() {
  engineUp = false;
  checkedAt = Date.now();
}
