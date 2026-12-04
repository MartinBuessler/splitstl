// Print-quote engine, main-thread side. Slices an STL with Kiri:Moto (GridSpace, MIT) inside a
// module worker and returns print time, filament and layer count for a machine/material profile.
//
//   const est = await estimatePrint(buf, machineById('bambu-p1s')!, materialById('pla')!,
//     { layerHeight: 0.2, infill: 15, walls: 2, supports: false }, p => bar.value = p.pct);
//   const price = priceQuote(est, shopRates);
//
// The engine files are static (public/kiri/: kiri-work.js, kiri-pool.js, kiri-lib-<hash>.js,
// kiri-conf.js, ~300 KB gzipped) and are fetched on the first estimate only; call warmUp() when
// the quote form opens to hide that latency.
import type { MachineProfile, MaterialProfile } from './profiles';
import { ENGINE_REV } from './engine-rev';

export interface EstimateOptions {
  /** mm, e.g. 0.2 */
  layerHeight: number;
  /** Sparse infill density in percent (0–100). */
  infill: number;
  /** Number of perimeters. */
  walls: number;
  /** Automatic supports under overhangs. */
  supports: boolean;
  /** Uniform scale applied to the file (e.g. 10 for a file drawn in cm, 25.4 for inches). */
  scale?: number;
  /** Raw Kiri:Moto process settings applied last (sliceFillType, sliceTopLayers…), for tuning. */
  kiriProcess?: Record<string, unknown>;
}

export const DEFAULT_OPTIONS: EstimateOptions = { layerHeight: 0.2, infill: 15, walls: 2, supports: false };

/**
 * Warning codes (translate them in the UI):
 * - too_big: does not fit the build volume, even turned 90° (estimate still returned)
 * - rotate_90: fits only after turning it 90° on the plate
 * - needs_supports: noticeable overhangs while supports are off
 * - tiny_check_units: under 5 mm, the file is probably in cm, inches or metres (see opts.scale)
 * - very_detailed_mesh: over 1.5 M triangles, slicing is slow
 */
export type QuoteWarning = 'too_big' | 'rotate_90' | 'needs_supports' | 'tiny_check_units' | 'very_detailed_mesh';

export interface PrintEstimate {
  /** Machine time: printing + startup (heating, homing, levelling), seconds. */
  timeSec: number;
  /** Filament length, mm. */
  filamentMm: number;
  grams: number;
  layers: number;
  /** Bounding box, mm (X, Y, Z as in the file, Z up). */
  sizeMm: [number, number, number];
  fits: boolean;
  warnings: QuoteWarning[];
  detail: {
    printSec: number;
    startupSec: number;
    /** Kiri's own estimate (Σ length / feed × 1.5), for comparison. */
    kiriSec: number;
    travelMm: number;
    extrudeMm: number;
    retracts: number;
    volumeCm3: number;
    /** Kiri feature names: shells, solid fill, sparse infill, thin fill, support, brim… */
    gramsByFeature: Record<string, number>;
    triangles: number;
    timings: { sliceMs: number; prepareMs: number; totalMs: number };
  };
}

export type QuotePhase = 'load' | 'slice' | 'prepare' | 'analyse';
export interface QuoteProgress { phase: QuotePhase; /** 0–100 over the whole job */ pct: number }

export type WorkerRequest = EstimateRequest | { type: 'warm'; engineUrl: string; engineRev: string };

export type EstimateRequest = {
  type: 'estimate';
  id: number;
  stl: ArrayBuffer;
  machine: MachineProfile;
  material: MaterialProfile;
  opts: EstimateOptions;
  /** Absolute URL of the folder holding kiri-work.js, kiri-pool.js and kiri-conf.js. */
  engineUrl: string;
  /** Cache-busting query for the engine files (they are not content-hashed). */
  engineRev: string;
};

export type WorkerReply =
  | { type: 'progress'; id: number; phase: QuotePhase; pct: number }
  | { type: 'result'; id: number; result: PrintEstimate }
  | { type: 'error'; id: number; message: string };

export class QuoteCancelled extends Error {
  constructor() { super('cancelled'); this.name = 'QuoteCancelled'; }
}

let engineBase = '/kiri/';
/** Where the Kiri files are served from (default /kiri/ on the page's origin). */
export function setEngineBase(url: string) {
  engineBase = url.endsWith('/') ? url : url + '/';
}

interface Pending {
  resolve: (r: PrintEstimate) => void;
  reject: (e: Error) => void;
  onProgress?: (p: QuoteProgress) => void;
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'quote' });
  w.onmessage = (e: MessageEvent<WorkerReply>) => {
    const msg = e.data;
    const job = pending.get(msg.id);
    if (!job) return;
    if (msg.type === 'progress') {
      job.onProgress?.({ phase: msg.phase, pct: msg.pct });
    } else if (msg.type === 'result') {
      pending.delete(msg.id);
      job.resolve(msg.result);
    } else {
      pending.delete(msg.id);
      job.reject(new Error(msg.message));
    }
  };
  w.onerror = (e: ErrorEvent) => {
    e.preventDefault();
    failAll(new Error(e.message || 'quote worker crashed'));
  };
  worker = w;
  return w;
}

function failAll(err: Error) {
  worker?.terminate();
  worker = null;
  const jobs = [...pending.values()];
  pending.clear();
  for (const j of jobs) j.reject(err);
}

/**
 * Slice `stl` and estimate the print. The ArrayBuffer is transferred to the worker (it becomes
 * detached here); pass `stl.slice(0)` to keep a copy. Rejects with QuoteCancelled on cancel().
 */
export function estimatePrint(
  stl: ArrayBuffer,
  machine: MachineProfile,
  material: MaterialProfile,
  opts: Partial<EstimateOptions> = {},
  onProgress?: (p: QuoteProgress) => void,
): Promise<PrintEstimate> {
  const o: EstimateOptions = { ...DEFAULT_OPTIONS, ...opts };
  if (!(o.layerHeight > 0.03 && o.layerHeight <= machine.nozzle * 0.8)) {
    return Promise.reject(new Error(`layerHeight must be between 0.04 and ${machine.nozzle * 0.8} mm`));
  }
  o.infill = Math.max(0, Math.min(100, o.infill));
  o.walls = Math.max(1, Math.min(20, Math.round(o.walls)));
  if (o.scale !== undefined && !(o.scale > 0 && o.scale < 10000)) return Promise.reject(new Error('scale must be > 0'));
  const id = ++seq;
  return new Promise<PrintEstimate>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    const req: WorkerRequest = {
      type: 'estimate', id, stl, machine, material, opts: o,
      engineUrl: new URL(engineBase, location.href).href,
      engineRev: ENGINE_REV,
    };
    getWorker().postMessage(req, [stl]);
  });
}

/** Stop every running or queued estimate (the worker and its slicing pool are killed). */
export function cancel() {
  failAll(new QuoteCancelled());
}

/** Start the worker, load the engine and its slicing pool ahead of the first estimate. */
export function warmUp() {
  const msg: WorkerRequest = { type: 'warm', engineUrl: new URL(engineBase, location.href).href, engineRev: ENGINE_REV };
  getWorker().postMessage(msg);
}
