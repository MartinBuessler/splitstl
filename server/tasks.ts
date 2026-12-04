// Shared work queues. Every GPU tool (image → 3D, repair, upscale, stylize, scan, rig…) goes through one GPU queue,
// so the card never runs two jobs at once; heavy CPU tools (CAD, hollowing) share a small pool. The GPU queue waits
// for enough free VRAM before starting a task (the owner's other programs can hold several GB) and kills a task's
// whole process tree when it runs past its time limit.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { config } from './config';

export interface TaskInfo {
  id: string;
  kind: string;
  uid?: string;
  label?: string;
  priority: boolean;
  enqueuedAt: number;
  startedAt?: number;
  estimateSec: number;
  /** "waiting_vram" while the GPU queue waits for memory. */
  state?: string;
}

interface Task<T> extends TaskInfo {
  minFreeMb: number;
  timeoutMs: number;
  run: (signal: AbortSignal) => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
  ctrl: AbortController;
}

export interface SubmitOptions<T> {
  kind: string;
  uid?: string;
  label?: string;
  /** SplitSTL Business: goes after other priority tasks, before every standard one. */
  priority?: boolean;
  estimateSec: number;
  /** GPU only: free VRAM needed before starting (MB). */
  minFreeMb?: number;
  timeoutMs: number;
  /** Jobs restored after a restart skip the size limits. */
  force?: boolean;
  run: (signal: AbortSignal) => Promise<T>;
}

export class QueueFull extends Error {
  constructor(public code: 'queue_full' | 'user_queue_full') {
    super(code);
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason ?? new Error('aborted'))), { once: true });
  });

export interface QueueOptions {
  name: string;
  concurrency: number;
  maxWaiting: number;
  perUser: number;
  vram?: { probe: () => Promise<number | null>; release?: (kind: string) => Promise<void>; waitMs: number };
}

export class TaskQueue {
  private waiting: Task<unknown>[] = [];
  private running = new Map<string, Task<unknown>>();
  /** Average run time per kind (seconds), for waiting-time estimates. */
  private avg = new Map<string, number>();

  constructor(private o: QueueOptions) {}

  /** Whether a new task from this account would be accepted right now. */
  canAccept(uid?: string, priority = false): QueueFull | null {
    if (!priority && this.waiting.length >= this.o.maxWaiting) return new QueueFull('queue_full');
    if (uid) {
      const mine = this.waiting.filter((t) => t.uid === uid).length + [...this.running.values()].filter((t) => t.uid === uid).length;
      if (mine >= this.o.perUser * (priority ? 2 : 1)) return new QueueFull('user_queue_full');
    }
    return null;
  }

  submit<T>(s: SubmitOptions<T>): { id: string; done: Promise<T> } {
    if (!s.force) {
      const full = this.canAccept(s.uid, !!s.priority);
      if (full) throw full;
    }
    const id = randomBytes(8).toString('hex');
    let resolve!: (v: T) => void, reject!: (e: unknown) => void;
    const done = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
    const task: Task<T> = {
      id, kind: s.kind, uid: s.uid, label: s.label, priority: !!s.priority, enqueuedAt: Date.now(), estimateSec: this.estimate(s.kind, s.estimateSec),
      minFreeMb: s.minFreeMb ?? 0, timeoutMs: s.timeoutMs, run: s.run, resolve, reject, ctrl: new AbortController(),
    };
    if (task.priority) {
      const i = this.waiting.findIndex((t) => !t.priority);
      this.waiting.splice(i < 0 ? this.waiting.length : i, 0, task as Task<unknown>);
    } else this.waiting.push(task as Task<unknown>);
    this.pump();
    return { id, done };
  }

  /** 0 = running, n = tasks before it, -1 = unknown (done or never queued). */
  position(id: string | undefined): number {
    if (!id) return -1;
    if (this.running.has(id)) return 0;
    const i = this.waiting.findIndex((t) => t.id === id);
    return i < 0 ? -1 : i + this.running.size;
  }

  /** Estimated seconds before this task finishes (or before a new task would start when `id` is undefined). */
  eta(id?: string): number {
    const now = Date.now();
    let s = [...this.running.values()].reduce((n, t) => n + Math.max(10, t.estimateSec - (now - (t.startedAt ?? now)) / 1000), 0) / Math.max(1, this.o.concurrency);
    for (const t of this.waiting) {
      if (t.id === id) return Math.round(s + t.estimateSec);
      s += t.estimateSec / Math.max(1, this.o.concurrency);
    }
    const r = id ? this.running.get(id) : undefined;
    if (r) return Math.round(Math.max(10, r.estimateSec - (now - (r.startedAt ?? now)) / 1000));
    return Math.round(s);
  }

  cancel(id: string): boolean {
    const i = this.waiting.findIndex((t) => t.id === id);
    if (i >= 0) {
      const [t] = this.waiting.splice(i, 1);
      t.reject(new Error('canceled'));
      return true;
    }
    const r = this.running.get(id);
    if (r) {
      r.ctrl.abort(new Error('canceled'));
      return true;
    }
    return false;
  }

  snapshot() {
    const view = ({ id, kind, uid, label, priority, enqueuedAt, startedAt, estimateSec, state }: TaskInfo) => ({ id, kind, uid, label, priority, enqueuedAt, startedAt, estimateSec, state });
    return { name: this.o.name, running: [...this.running.values()].map(view), waiting: this.waiting.map(view), averages: Object.fromEntries(this.avg) };
  }

  size(kind?: string) {
    const all = [...this.running.values(), ...this.waiting];
    return kind ? all.filter((t) => t.kind === kind).length : all.length;
  }

  private estimate(kind: string, fallback: number) {
    return Math.round(this.avg.get(kind) ?? fallback);
  }

  private learn(kind: string, seconds: number) {
    const prev = this.avg.get(kind);
    this.avg.set(kind, prev === undefined ? seconds : prev * 0.7 + seconds * 0.3);
  }

  private pump() {
    while (this.running.size < this.o.concurrency && this.waiting.length) {
      const t = this.waiting.shift()!;
      this.running.set(t.id, t);
      void this.exec(t);
    }
  }

  private async exec(t: Task<unknown>) {
    t.startedAt = Date.now();
    const timer = setTimeout(() => t.ctrl.abort(new Error('timeout')), t.timeoutMs);
    try {
      if (this.o.vram && t.minFreeMb > 0) await this.waitForVram(t);
      t.state = 'running';
      t.startedAt = Date.now();
      const v = await t.run(t.ctrl.signal);
      this.learn(t.kind, (Date.now() - t.startedAt) / 1000);
      t.resolve(v);
    } catch (e) {
      t.reject(e);
    } finally {
      clearTimeout(timer);
      this.running.delete(t.id);
      this.pump();
    }
  }

  /** Waits until the card has enough free memory: first asks ComfyUI to unload its models, then polls. */
  private async waitForVram(t: Task<unknown>) {
    const v = this.o.vram!;
    const deadline = Date.now() + v.waitMs;
    let released = false;
    for (;;) {
      const free = await v.probe();
      if (free === null || free >= t.minFreeMb) return;
      if (!released && v.release) {
        released = true;
        await v.release(t.kind);
        await sleep(3000, t.ctrl.signal);
        continue;
      }
      if (Date.now() > deadline) throw new Error(`gpu_busy: ${free} MB free, ${t.minFreeMb} MB needed`);
      t.state = 'waiting_vram';
      await sleep(15_000, t.ctrl.signal);
    }
  }
}

// ---------------------------------------------------------------- GPU memory

let vramCache: { at: number; free: number | null } = { at: 0, free: null };

/** Free VRAM in MB from nvidia-smi (cached 2 s); null when unknown (no NVIDIA tools: don't block). */
export function probeFreeVram(): Promise<number | null> {
  if (Date.now() - vramCache.at < 2000) return Promise.resolve(vramCache.free);
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      const free = err ? null : Number(String(out).trim().split(/\r?\n/)[0]);
      vramCache = { at: Date.now(), free: Number.isFinite(free) ? free : null };
      resolve(vramCache.free);
    });
  });
}

/** Asks ComfyUI (the image → 3D engine) to unload its models when another tool needs the card. */
async function releaseComfy(kind: string) {
  if (kind === 'image3d') return;
  try {
    await fetch(new URL('/free', config.comfyUrl), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(20_000) });
  } catch {
    /* ComfyUI not running: nothing to free */
  }
}

export const gpuQueue = new TaskQueue({
  name: 'gpu',
  concurrency: 1,
  maxWaiting: config.gpuMaxWaiting,
  perUser: config.gpuPerUser,
  vram: config.vramGuard ? { probe: probeFreeVram, release: releaseComfy, waitMs: config.vramWaitMin * 60_000 } : undefined,
});

export const cpuQueue = new TaskQueue({ name: 'cpu', concurrency: config.cpuToolWorkers, maxWaiting: config.cpuMaxWaiting, perUser: config.cpuPerUser });

// ---------------------------------------------------------------- tool processes

export interface ToolResult {
  ok: boolean;
  error?: string;
  detail?: string;
  [k: string]: unknown;
}

/** Kills a process and everything it started (photogrammetry spawns its own executables). */
function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
  else
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
}

/**
 * Runs a Python tool that prints `PROGRESS <0..1> <stage>` lines and one final JSON line (the contract of every
 * script in gpu/ and py/). Aborting the signal (time limit, cancel) kills the whole process tree.
 */
export function runTool(
  python: string, args: string[],
  opts: { signal: AbortSignal; cwd?: string; env?: Record<string, string>; onProgress?: (fraction: number, stage: string) => void },
): Promise<ToolResult> {
  return new Promise((resolve) => {
    if (opts.signal.aborted) return resolve({ ok: false, error: 'canceled' });
    const p = spawn(python, args, {
      cwd: opts.cwd, windowsHide: true, detached: process.platform !== 'win32',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ...opts.env },
    });
    let last = '', err = '', buf = '';
    p.stdout.on('data', (d) => {
      buf += String(d);
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const m = /^PROGRESS ([\d.]+) (\S+)/.exec(line);
        if (m) opts.onProgress?.(Number(m[1]), m[2]);
        else if (line.startsWith('{')) last = line;
      }
    });
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    const onAbort = () => killTree(p.pid);
    opts.signal.addEventListener('abort', onAbort, { once: true });
    p.on('close', () => {
      opts.signal.removeEventListener('abort', onAbort);
      if (buf.startsWith('{')) last = buf;
      if (opts.signal.aborted) {
        const why = String((opts.signal.reason as Error | undefined)?.message ?? 'canceled');
        return resolve({ ok: false, error: why === 'timeout' ? 'timeout' : 'canceled', detail: err.slice(-600) });
      }
      try {
        resolve(JSON.parse(last) as ToolResult);
      } catch {
        resolve({ ok: false, error: 'tool_failed', detail: err.slice(-600) });
      }
    });
    p.on('error', (e) => {
      opts.signal.removeEventListener('abort', onAbort);
      resolve({ ok: false, error: 'tool_missing', detail: e.message });
    });
  });
}
