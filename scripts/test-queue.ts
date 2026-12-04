// Shared task queue: one GPU task at a time, Business first, per-account and total limits, VRAM wait, time limit
// that kills the tool's process tree, cancel. node scripts/run-ts.mjs scripts/test-queue.ts
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueueFull, runTool, TaskQueue } from '../server/tasks';
import { config } from '../server/config';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 1. Order: one at a time, priority tasks jump ahead of standard ones (but not ahead of earlier priority ones).
{
  const q = new TaskQueue({ name: 't', concurrency: 1, maxWaiting: 10, perUser: 5 });
  const order: string[] = [];
  let concurrent = 0, maxConcurrent = 0;
  const task = (name: string, ms = 40) => async () => {
    concurrent++;
    maxConcurrent = Math.max(maxConcurrent, concurrent);
    await sleep(ms);
    order.push(name);
    concurrent--;
    return name;
  };
  const a = q.submit({ kind: 'k', uid: 'u1', estimateSec: 1, timeoutMs: 5000, run: task('a') });
  q.submit({ kind: 'k', uid: 'u2', estimateSec: 1, timeoutMs: 5000, run: task('b') });
  q.submit({ kind: 'k', uid: 'u3', estimateSec: 1, timeoutMs: 5000, run: task('c') });
  const p1 = q.submit({ kind: 'k', uid: 'u4', priority: true, estimateSec: 1, timeoutMs: 5000, run: task('p1') });
  const p2 = q.submit({ kind: 'k', uid: 'u5', priority: true, estimateSec: 1, timeoutMs: 5000, run: task('p2') });
  check(q.position(a.id) === 0 && q.position(p1.id) === 1 && q.position(p2.id) === 2, `positions: running 0, Business tasks next (${q.position(p1.id)}, ${q.position(p2.id)})`);
  check(q.eta(p2.id) >= 2, `eta of the 3rd task counts the work before it (${q.eta(p2.id)} s)`);
  await p2.done;
  await sleep(150);
  check(order.join(',') === 'a,p1,p2,b,c', `run order ${order.join(',')}`);
  check(maxConcurrent === 1, 'never two tasks at once on a concurrency-1 queue');
}

// 2. Limits: per account and in total.
{
  const q = new TaskQueue({ name: 't', concurrency: 1, maxWaiting: 3, perUser: 2 });
  const slow = () => sleep(300);
  q.submit({ kind: 'k', uid: 'x', estimateSec: 1, timeoutMs: 5000, run: slow });
  q.submit({ kind: 'k', uid: 'x', estimateSec: 1, timeoutMs: 5000, run: slow });
  let err: unknown = null;
  try {
    q.submit({ kind: 'k', uid: 'x', estimateSec: 1, timeoutMs: 5000, run: slow });
  } catch (e) {
    err = e;
  }
  check(err instanceof QueueFull && err.code === 'user_queue_full', 'third task of one account refused (user_queue_full)');
  q.submit({ kind: 'k', uid: 'y', estimateSec: 1, timeoutMs: 5000, run: slow });
  q.submit({ kind: 'k', uid: 'z', estimateSec: 1, timeoutMs: 5000, run: slow });
  err = null;
  try {
    q.submit({ kind: 'k', uid: 'w', estimateSec: 1, timeoutMs: 5000, run: slow });
  } catch (e) {
    err = e;
  }
  check(err instanceof QueueFull && err.code === 'queue_full', 'queue full for everybody past maxWaiting');
  check(q.canAccept('v', true) === null, 'a Business task is still accepted when the standard queue is full');
}

// 3. VRAM guard: waits until enough memory is free, asks to release once.
{
  let free = 1000, released = 0;
  const q = new TaskQueue({
    name: 'gpu', concurrency: 1, maxWaiting: 5, perUser: 5,
    vram: { probe: async () => free, release: async () => void released++, waitMs: 60_000 },
  });
  const t0 = Date.now();
  setTimeout(() => (free = 9000), 3500);
  const r = q.submit({ kind: 'k', estimateSec: 1, minFreeMb: 8000, timeoutMs: 60_000, run: async () => Date.now() });
  const startedAt = await r.done;
  check(released === 1 && startedAt - t0 >= 3000, `waited for free VRAM (${((startedAt - t0) / 1000).toFixed(1)} s) after one release request`);
  const q2 = new TaskQueue({ name: 'gpu', concurrency: 1, maxWaiting: 5, perUser: 5, vram: { probe: async () => 500, waitMs: 1000 } });
  let busy = '';
  await q2.submit({ kind: 'k', estimateSec: 1, minFreeMb: 8000, timeoutMs: 60_000, run: async () => 1 }).done.catch((e: Error) => (busy = e.message));
  check(/^gpu_busy/.test(busy), `gives up with gpu_busy when memory never frees (${busy.slice(0, 40)})`);
}

// 4. Time limit and cancel kill the tool process (a Python child that sleeps).
{
  const dir = resolve('node_modules/.cache/test-queue');
  mkdirSync(dir, { recursive: true });
  const script = `${dir}/sleeper.py`;
  writeFileSync(script, 'import sys, time, json\nprint("PROGRESS 0.5 sleeping", flush=True)\ntime.sleep(float(sys.argv[1]))\nprint(json.dumps({"ok": True, "slept": float(sys.argv[1])}), flush=True)\n');
  const py = config.gpuPython;
  const q = new TaskQueue({ name: 't', concurrency: 1, maxWaiting: 5, perUser: 5 });
  let stage = '';
  const quick = await q.submit({ kind: 'tool', estimateSec: 2, timeoutMs: 30_000, run: (signal) => runTool(py, [script, '0.2'], { signal, onProgress: (_f, s) => (stage = s) }) }).done;
  check(quick.ok === true && quick.slept === 0.2 && stage === 'sleeping', `tool contract: progress + final JSON (${JSON.stringify(quick)})`);
  const t0 = Date.now();
  const slow = await q.submit({ kind: 'tool', estimateSec: 2, timeoutMs: 1500, run: (signal) => runTool(py, [script, '30'], { signal }) }).done;
  check(slow.ok === false && slow.error === 'timeout' && Date.now() - t0 < 8000, `time limit kills the process (${slow.error}, ${Date.now() - t0} ms)`);
  const c = q.submit({ kind: 'tool', estimateSec: 2, timeoutMs: 30_000, run: (signal) => runTool(py, [script, '30'], { signal }) });
  setTimeout(() => q.cancel(c.id), 800);
  const canceled = await c.done;
  check(canceled.ok === false && canceled.error === 'canceled', `cancel kills the running tool (${canceled.error})`);
  const w = q.submit({ kind: 'tool', estimateSec: 2, timeoutMs: 30_000, run: (signal) => runTool(py, [script, '5'], { signal }) });
  const w2 = q.submit({ kind: 'tool', estimateSec: 2, timeoutMs: 30_000, run: async () => ({ ok: true }) });
  q.cancel(w2.id);
  let why = '';
  await w2.done.catch((e: Error) => (why = e.message));
  q.cancel(w.id);
  await w.done;
  check(why === 'canceled', 'cancelling a waiting task removes it from the queue');
}

console.log(failed ? `${failed} queue check(s) failed` : 'all queue checks passed');
process.exit(failed ? 1 : 0);
