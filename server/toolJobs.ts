// Jobs of the server-side tools (upscale, stylize, scan, rig, CAD generators, hollowing, async repair): stored on
// disk, run through the GPU or CPU queue, polled by the page, results downloadable for a few days.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config';
import type { Lang } from './notify';
import { runTool, type TaskQueue, type ToolResult } from './tasks';

export type ToolJobStatus = 'queued' | 'running' | 'done' | 'error';

export interface ToolJob {
  id: string;
  tool: string;
  uid?: string;
  email?: string;
  createdAt: number;
  updatedAt: number;
  status: ToolJobStatus;
  stage: string;
  fraction: number;
  queue: 'gpu' | 'cpu';
  taskId?: string;
  startedAt?: number;
  finishedAt?: number;
  params: Record<string, unknown>;
  /** Files the page may download (names inside the job folder). */
  files: string[];
  result?: Record<string, unknown>;
  error?: string;
  /** Credits spent (given back when the job fails). */
  credits?: { included: number; purchased: number };
  paidVia?: string;
  /** E-mail at the end (server/notify.ts): page language, verified address, sent once. */
  lang?: Lang;
  emailOk?: boolean;
  notified?: boolean;
}

export interface ToolRun {
  python: string;
  /** Arguments; `dir` is the job folder (inputs written there by create()). */
  args: (dir: string) => string[];
  estimateSec: number;
  minFreeMb?: number;
  timeoutMs: number;
  priority?: boolean;
  /** Output files to publish when the tool succeeds (missing ones are skipped). */
  outputs: string[];
  env?: Record<string, string>;
}

const root = () => join(config.dataDir, 'tools');
const KEEP_DAYS = 7;

export class ToolJobStore {
  private jobs = new Map<string, ToolJob>();
  /** Last time the page asked about a job (the end-of-job e-mail only goes to people who left). */
  private seenAt = new Map<string, number>();
  /** Called when a started job ends, done or failed (after onFail). */
  onFinish: (job: ToolJob) => void = () => {};

  constructor(
    private queues: { gpu: TaskQueue; cpu: TaskQueue },
    private onFail: (job: ToolJob) => void = () => {},
    private log: (...a: unknown[]) => void = console.log,
  ) {
    mkdirSync(root(), { recursive: true });
    for (const id of readdirSync(root())) {
      try {
        const job = JSON.parse(readFileSync(join(root(), id, 'job.json'), 'utf8')) as ToolJob;
        // A restart interrupts running work: fail it cleanly (credits come back) rather than rerun blindly.
        if (job.status === 'queued' || job.status === 'running') {
          job.status = 'error';
          job.error = 'interrupted';
          this.onFail(job);
          this.save(job);
        }
        this.jobs.set(job.id, job);
      } catch {
        /* broken folder */
      }
    }
  }

  folder(id: string) {
    return join(root(), id);
  }

  create(tool: string, who: { uid?: string; email?: string; emailOk?: boolean; lang?: Lang }, queue: 'gpu' | 'cpu', params: Record<string, unknown>, inputs: Record<string, Buffer> = {}): ToolJob {
    const now = Date.now();
    const job: ToolJob = {
      id: randomBytes(12).toString('base64url'), tool, uid: who.uid, email: who.email, createdAt: now, updatedAt: now, status: 'queued', stage: 'queued', fraction: 0, queue, params, files: [],
      ...(who.emailOk ? { emailOk: true } : {}), ...(who.lang ? { lang: who.lang } : {}),
    };
    mkdirSync(this.folder(job.id), { recursive: true });
    for (const [name, buf] of Object.entries(inputs)) writeFileSync(join(this.folder(job.id), name), buf);
    this.save(job);
    this.jobs.set(job.id, job);
    return job;
  }

  /** Puts the job on its queue; throws QueueFull when the queue is full (the caller then refunds and deletes). */
  start(job: ToolJob, run: ToolRun, onDone: (job: ToolJob, out: ToolResult) => void = () => {}) {
    const q = this.queues[job.queue];
    const dir = resolve(this.folder(job.id));
    const { id, done } = q.submit({
      kind: job.tool, uid: job.uid, label: job.tool, priority: run.priority, estimateSec: run.estimateSec, minFreeMb: run.minFreeMb, timeoutMs: run.timeoutMs,
      run: async (signal) => {
        this.update(job, { status: 'running', stage: 'starting', fraction: 0.01, startedAt: Date.now() });
        return runTool(run.python, run.args(dir), { signal, cwd: resolve('.'), env: run.env, onProgress: (fraction, stage) => this.update(job, { fraction, stage }, false) });
      },
    });
    this.update(job, { taskId: id });
    done
      .then((out) => {
        if (!out.ok) throw Object.assign(new Error(out.error || 'tool_failed'), { detail: out.detail });
        const files = run.outputs.filter((f) => existsSync(join(dir, f)));
        this.update(job, { status: 'done', stage: 'done', fraction: 1, finishedAt: Date.now(), files, result: out });
        onDone(job, out);
        this.onFinish(job);
      })
      .catch((e: Error & { detail?: string }) => {
        const code = /^[a-z_]+/.exec(e.message)?.[0] ?? 'tool_failed';
        this.update(job, { status: 'error', stage: 'error', finishedAt: Date.now(), error: code }, false);
        this.log(`[tool ${job.tool} ${job.id}] failed: ${e.message.slice(0, 200)} ${String(e.detail ?? '').slice(-300)}`);
        this.onFail(job);
        this.save(job);
        this.onFinish(job);
      });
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

  get(id: string) {
    return this.jobs.get(id);
  }

  byUser(uid: string, tool?: string) {
    return [...this.jobs.values()].filter((j) => j.uid === uid && (!tool || j.tool === tool)).sort((a, b) => b.createdAt - a.createdAt);
  }

  all() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  update(job: ToolJob, patch: Partial<ToolJob>, persist = true) {
    Object.assign(job, patch, { updatedAt: Date.now() });
    if (persist) this.save(job);
  }

  cancel(job: ToolJob) {
    if (job.taskId) this.queues[job.queue].cancel(job.taskId);
  }

  /** Path of a published output file, or null. */
  file(job: ToolJob, name: string): string | null {
    if (!job.files.includes(name)) return null;
    const p = join(this.folder(job.id), name);
    return existsSync(p) ? p : null;
  }

  publicView(job: ToolJob) {
    const q = this.queues[job.queue];
    return {
      id: job.id, tool: job.tool, status: job.status, stage: job.stage, fraction: job.fraction, createdAt: job.createdAt,
      position: job.status === 'queued' || job.status === 'running' ? q.position(job.taskId) : -1,
      etaSec: job.status === 'queued' || job.status === 'running' ? q.eta(job.taskId) : 0,
      files: job.files, result: job.result ? publicResult(job.result) : undefined, error: job.error, paidVia: job.paidVia,
      expiresAt: job.createdAt + KEEP_DAYS * 864e5,
    };
  }

  cleanup() {
    const now = Date.now();
    for (const job of this.jobs.values()) {
      if (job.status === 'queued' || job.status === 'running' || now - job.createdAt < KEEP_DAYS * 864e5) continue;
      rmSync(this.folder(job.id), { recursive: true, force: true });
      this.jobs.delete(job.id);
    }
  }

  save(job: ToolJob) {
    const f = join(this.folder(job.id), 'job.json');
    writeFileSync(f + '.tmp', JSON.stringify(job, null, 1));
    renameSync(f + '.tmp', f);
  }
}

/** Tool results go to the page without server paths. */
function publicResult(r: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (k === 'ok' || k === 'detail') continue;
    if (typeof v === 'string' && /[\\/]/.test(v) && /\.\w{2,4}$/.test(v)) continue;
    out[k] = v;
  }
  return out;
}
