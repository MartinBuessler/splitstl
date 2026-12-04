import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import type { WorkRequest } from './split-worker';

export type WorkerMessage =
  | { jobId: string; type: 'progress'; stage: string; fraction: number }
  | { jobId: string; type: 'done'; summary: any }
  | { jobId: string; type: 'error'; code: string; message: string };

interface Slot {
  worker: Worker;
  busy: string | null;
  jobsRun: number;
}

const WORKER_URL = new URL('./split-worker.mjs', import.meta.url);
// Recycle workers now and then so WASM heap fragmentation never builds up.
const JOBS_PER_WORKER = 25;

/** Fixed-size pool of split workers with a FIFO queue. */
export class SplitPool {
  private slots: Slot[] = [];
  private queue: WorkRequest[] = [];

  constructor(size: number, private onMessage: (m: WorkerMessage) => void) {
    for (let i = 0; i < size; i++) this.slots.push(this.spawn());
  }

  private spawn(): Slot {
    const slot: Slot = { worker: new Worker(fileURLToPath(WORKER_URL)), busy: null, jobsRun: 0 };
    slot.worker.on('message', (m: WorkerMessage) => {
      this.onMessage(m);
      if (m.type === 'done' || m.type === 'error') {
        slot.busy = null;
        slot.jobsRun++;
        if (slot.jobsRun >= JOBS_PER_WORKER || m.type === 'error') this.replace(slot);
        this.pump();
      }
    });
    slot.worker.on('error', (err) => {
      if (slot.busy) this.onMessage({ jobId: slot.busy, type: 'error', code: 'internal', message: String(err) });
      slot.busy = null;
      this.replace(slot);
      this.pump();
    });
    return slot;
  }

  private replace(slot: Slot) {
    const i = this.slots.indexOf(slot);
    if (i < 0) return;
    slot.worker.removeAllListeners();
    slot.worker.terminate().catch(() => {});
    this.slots[i] = this.spawn();
  }

  submit(req: WorkRequest) {
    this.queue.push(req);
    this.pump();
  }

  position(jobId: string): number {
    return this.queue.findIndex((r) => r.jobId === jobId);
  }

  get pending() {
    return this.queue.length + this.slots.filter((s) => s.busy).length;
  }

  private pump() {
    for (const slot of this.slots) {
      if (slot.busy || !this.queue.length) continue;
      const req = this.queue.shift()!;
      slot.busy = req.jobId;
      slot.worker.postMessage(req);
    }
  }
}
