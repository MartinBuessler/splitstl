import type { ProgressFn, SplitParams, SplitResult } from '../shared/types';

interface Pending {
  resolve: (v: any) => void;
  reject: (e: any) => void;
  onProgress?: ProgressFn;
}

export class EngineCallError extends Error {
  constructor(public code: string, public params: Record<string, string | number> = {}) {
    super(code);
  }
}

/** Promise wrapper around the engine web worker. */
export class EngineClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent) => {
      const { id, type } = e.data;
      const p = this.pending.get(id);
      if (!p) return;
      if (type === 'progress') {
        p.onProgress?.(e.data.stage, e.data.fraction);
        return;
      }
      this.pending.delete(id);
      if (type === 'error') p.reject(new EngineCallError(e.data.code, e.data.params));
      else p.resolve(e.data.result);
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new EngineCallError('worker_crashed', { message: e.message }));
      this.pending.clear();
    };
  }

  private call<T>(msg: object, transfer: Transferable[] = [], onProgress?: ProgressFn): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.worker.postMessage({ id, ...msg }, transfer);
    });
  }

  load(soup: Float32Array) {
    const copy = soup.slice();
    return this.call<void>({ type: 'load', soup: copy }, [copy.buffer]);
  }

  check() {
    return this.call<{ volume: number; triangles: number; genus: number; repaired: boolean }>({ type: 'check' });
  }

  split(params: SplitParams, onProgress?: ProgressFn) {
    return this.call<SplitResult>({ type: 'split', params }, [], onProgress);
  }

  smart(params: SplitParams) {
    return this.call<[number[], number[], number[]]>({ type: 'smart', params });
  }

  sample(name: string) {
    return this.call<Float32Array>({ type: 'sample', name });
  }
}
