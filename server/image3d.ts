// Image → 3D figure jobs: stored on disk, run through the shared GPU queue (one GPU task at a time, every tool).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config } from './config';
import { gpuQueue, runTool, type QueueFull } from './tasks';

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
}

const dir = () => join(config.dataDir, 'image3d');

export class Image3dStore {
  private jobs = new Map<string, Image3dJob>();
  /** Job id → its task in the GPU queue. */
  private tasks = new Map<string, string>();
  /** SplitSTL Business jobs go before standard ones. */
  priority: (job: Image3dJob) => boolean = () => false;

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
    // Jobs interrupted by a restart run again.
    for (const job of [...this.jobs.values()].sort((a, b) => a.createdAt - b.createdAt))
      if (job.status === 'queued' || job.status === 'running') {
        job.status = 'queued';
        this.enqueue(job, true);
      }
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

  /** Jobs waiting before this one (0 = running). */
  position(id: string) {
    return gpuQueue.position(this.tasks.get(id));
  }

  /** Seconds until this job should be done. */
  eta(id: string) {
    const t = this.tasks.get(id);
    return t ? gpuQueue.eta(t) : 0;
  }

  pending() {
    return gpuQueue.size('image3d');
  }

  /** Null when the GPU queue would take a new job from this account. */
  canAccept(uid: string, priority: boolean): QueueFull | null {
    return gpuQueue.canAccept(uid, priority);
  }

  /** Paid jobs go to the GPU queue. */
  enqueue(job: Image3dJob, force = true) {
    if (this.tasks.has(job.id)) return;
    this.update(job, { status: 'queued', stage: 'queued', fraction: 0 });
    const estimate = (job.mode === 'gift' ? 330 : job.quality === 'quick' ? 130 : 220) + (job.mode === 'text' ? 40 : 0) + (job.colors ? 190 : 0);
    const { id, done } = gpuQueue.submit({
      kind: 'image3d', uid: job.uid, label: job.mode ?? 'figure', priority: this.priority(job), estimateSec: estimate, force,
      minFreeMb: config.image3dMinFreeMb, timeoutMs: config.image3dTimeoutMin * 60_000,
      run: (signal) => this.run(job, signal),
    });
    this.tasks.set(job.id, id);
    // Refused before running (no free VRAM in time, cancelled): the job fails and its credits come back.
    done.catch((e) => this.fail(job, e)).finally(() => this.tasks.delete(job.id));
  }

  private fail(job: Image3dJob, e: unknown) {
    if (job.status === 'error' || job.status === 'done') return;
    const msg = e instanceof Error ? e.message : String(e);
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
      position: this.position(job.id), etaSec: job.status === 'queued' || job.status === 'running' ? this.eta(job.id) : 0, expiresAt: job.createdAt + (job.paid ? config.paidTtlDays * 864e5 : config.unpaidTtlHours * 36e5),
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

/** True when ComfyUI answers (checked at most every 30 s) and the background removal is licence-clean. */
let engineUp = false, checkedAt = 0;
export async function engineAvailable(): Promise<boolean> {
  if (!existsSync(config.image3dPython) || !existsSync(config.image3dEngineDir)) return false;
  if (!rembgDefaultAllowed()) return false;
  if (Date.now() - checkedAt < 30_000) return engineUp;
  checkedAt = Date.now();
  try {
    const r = await fetch(config.comfyHealthUrl, { signal: AbortSignal.timeout(2000) });
    engineUp = r.ok;
  } catch {
    engineUp = false;
  }
  return engineUp;
}
