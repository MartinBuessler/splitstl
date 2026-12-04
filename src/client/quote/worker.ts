/// <reference lib="webworker" />
// Print-quote worker: parses the STL, runs Kiri:Moto's FDM slicer (vendored in /kiri/, loaded at
// run time) and turns its toolpaths into print time and filament with an acceleration-aware
// motion planner. Kiri's own minion pool (nested workers) does the heavy slicing in parallel.
import type { EstimateOptions, EstimateRequest, PrintEstimate, QuotePhase, QuoteWarning, WorkerReply, WorkerRequest } from './slicer';
import type { MachineProfile, MaterialProfile } from './profiles';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

let kiri: Any = null;
let kiriConf: Any = null;
let loading: Promise<void> | null = null;
let busy = false;
const queue: EstimateRequest[] = [];

const noopSend = { data() {}, done() {} };

function post(msg: WorkerReply, transfer?: Transferable[]) {
  ctx.postMessage(msg, transfer ?? []);
}

ctx.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg?.type === 'warm') {
    loadKiri(msg.engineUrl, msg.engineRev).catch(err => console.warn('[quote] engine preload failed', err));
    return;
  }
  if (!msg || msg.type !== 'estimate') return;
  queue.push(msg);
  void pump();
});

async function pump() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  try {
    const result = await estimate(job);
    post({ type: 'result', id: job.id, result });
  } catch (err) {
    console.error('[quote]', err);
    post({ type: 'error', id: job.id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    try { kiri?.dispatch.clear({}, noopSend); } catch { /* ignore */ }
    busy = false;
    void pump();
  }
}

async function loadKiri(base: string, rev: string) {
  const url = (file: string) => new URL(`${file}?v=${encodeURIComponent(rev)}`, base).href;
  if (kiri) return;
  loading ??= (async () => {
    // in this order: kiri-conf.js relies on Object.clone, which kiri-work.js installs
    await import(/* @vite-ignore */ url('kiri-work.js'));
    const conf = await import(/* @vite-ignore */ url('kiri-conf.js'));
    // kiri-work.js installs its own message dispatcher; this worker drives it directly instead
    ctx.onmessage = null;
    const k = (self as Any).kiri_worker;
    if (!k?.drivers?.FDM || !conf.conf?.defaults?.fdm) throw new Error('Kiri engine failed to load');
    k.dispatch.pool_start({ url: url('kiri-pool.js') }, noopSend);
    kiriConf = conf.conf;
    kiri = k;
  })();
  try {
    await loading;
  } catch (err) {
    loading = null;
    throw err;
  }
}

// ---------------------------------------------------------------- STL

interface Mesh {
  vertices: Float32Array; // centred on X/Y, resting on Z = 0
  triangles: number;
  size: [number, number, number];
  area: number;
  overhangArea: number;
}

function parseStl(buf: ArrayBuffer): Float32Array {
  const dv = new DataView(buf);
  if (buf.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === buf.byteLength && n > 0) {
      const out = new Float32Array(n * 9);
      for (let i = 0, o = 84, k = 0; i < n; i++, o += 50) {
        for (let j = 0; j < 9; j++) out[k++] = dv.getFloat32(o + 12 + j * 4, true);
      }
      return out;
    }
  }
  const text = new TextDecoder().decode(new Uint8Array(buf));
  if (!/^\s*solid/.test(text.slice(0, 512)) && buf.byteLength >= 84) {
    // binary with a wrong header count or trailing bytes: trust the size
    const n = Math.floor((buf.byteLength - 84) / 50);
    const out = new Float32Array(n * 9);
    for (let i = 0, o = 84, k = 0; i < n; i++, o += 50) {
      for (let j = 0; j < 9; j++) out[k++] = dv.getFloat32(o + 12 + j * 4, true);
    }
    return out;
  }
  const nums: number[] = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
  const tri = Math.floor(nums.length / 9);
  return new Float32Array(nums.slice(0, tri * 9));
}

function prepareMesh(buf: ArrayBuffer, scale: number): Mesh {
  const v = parseStl(buf);
  if (scale !== 1) for (let i = 0; i < v.length; i++) v[i] *= scale;
  const triangles = v.length / 9;
  if (!triangles) throw new Error('No triangles found in the STL file');
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new Error('The STL file contains invalid coordinates');
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  for (let i = 0; i < v.length; i += 3) {
    v[i] -= cx; v[i + 1] -= cy; v[i + 2] -= minZ;
  }
  // surface and downward-facing area away from the bed (overhangs steeper than 45°)
  let area = 0, overhangArea = 0;
  const lim = Math.SQRT1_2;
  for (let i = 0; i < v.length; i += 9) {
    const ax = v[i + 3] - v[i], ay = v[i + 4] - v[i + 1], az = v[i + 5] - v[i + 2];
    const bx = v[i + 6] - v[i], by = v[i + 7] - v[i + 1], bz = v[i + 8] - v[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (!len) continue;
    const a = len / 2;
    area += a;
    if (nz / len < -lim && Math.min(v[i + 2], v[i + 5], v[i + 8]) > 0.3) overhangArea += a;
  }
  return { vertices: v, triangles, size: [maxX - minX, maxY - minY, maxZ - minZ], area, overhangArea };
}

// ---------------------------------------------------------------- Kiri settings

function buildSettings(machine: MachineProfile, material: MaterialProfile, o: EstimateOptions, bounds: Any) {
  const d = kiriConf.defaults.fdm;
  const h = o.layerHeight;
  const first = Math.max(h, machine.firstLayerHeight);
  // Kiri spaces neighbouring lines one line width apart; a slicer's 0.42 mm extrusion overlaps its
  // neighbour by h·(1 − π/4), so the spacing (and Kiri's line width) is w − h·(1 − π/4).
  const spacing = machine.lineWidth - h * (1 - Math.PI / 4);
  const flow = Math.min(machine.maxFlow, material.maxFlow);
  const device = {
    ...structuredClone(d.d),
    mode: 'FDM',
    deviceName: machine.name,
    bedWidth: machine.bed[0],
    bedDepth: machine.bed[1],
    maxHeight: machine.bed[2],
    originCenter: false,
    gcodePre: [], gcodePost: [], gcodeLayer: [], gcodeFan: [], gcodeTrack: [], gcodeFeature: [],
    extruders: [{ extFilament: machine.filamentDiameter, extNozzle: machine.nozzle, extOffsetX: 0, extOffsetY: 0 }],
  };
  const process = {
    ...structuredClone(d.p),
    processName: 'quote',
    sliceHeight: h,
    firstSliceHeight: first,
    sliceLineWidth: spacing,
    sliceShells: Math.max(1, Math.round(o.walls)),
    // top ≥ 1.0 mm and bottom ≥ 0.6 mm, as Bambu Studio's 0.20 mm Standard (5 + 3 layers)
    sliceTopLayers: Math.max(4, Math.ceil(1.0 / h - 1e-6)),
    sliceBottomLayers: Math.max(3, Math.ceil(0.6 / h - 1e-6)),
    // ×1.05: Kiri insets the fill region and rounds the line count down, which leaves 14.0 % of
    // the volume at 15 % and 29.5 % at 30 % (50 mm cube); this brings it back to the nominal value.
    sliceFillSparse: Math.min(1, Math.max(0, (o.infill / 100) * (o.infill >= 99.5 ? 1 : 1.05))),
    // Kiri's 'linear' (rectilinear, 0°/90° on alternate layers) lays exactly the requested fraction
    // of the volume, like grid/rectilinear in Bambu Studio or PrusaSlicer; Kiri's grid, hex and
    // triangle patterns lay 1.3–2× more and gyroid far less at the same density value.
    sliceFillType: 'linear',
    sliceFillAngle: 45,
    sliceSupportType: o.supports ? 'automatic' : 'disabled',
    sliceSupportDensity: 0.15,
    sliceSupportAngle: 45,
    outputFeedrate: machine.speeds.innerWall,
    outputFinishrate: machine.speeds.outerWall,
    outputSeekrate: machine.speeds.travel,
    firstLayerRate: machine.speeds.firstLayer,
    firstLayerFillRate: machine.speeds.firstLayerInfill,
    outputMaxFlowrate: flow,
    outputMinLayerTime: material.minLayerTime,
    outputMinSpeed: material.minSpeed,
    outputShellMult: 1,
    outputFillMult: 1,
    outputSparseMult: 1,
    outputRetractDist: machine.retract.length,
    outputRetractSpeed: machine.retract.speed,
    outputRetractDwell: 0,
    outputLayerRetract: true,
    zHopDistance: machine.retract.zHop,
    outputBrimCount: 0,
    outputRaft: false,
    outputTemp: material.nozzleTemp,
    outputBedTemp: material.bedTemp,
    ...(o.kiriProcess ?? {}),
  };
  return {
    mode: 'FDM',
    render: false,
    filter: { FDM: 'internal' },
    controller: { threaded: true, devel: false, assembly: false, lineType: 'line', healMesh: false, units: 'mm' },
    device,
    process,
    widget: {},
    bounds,
    time: Date.now(),
  };
}

// ---------------------------------------------------------------- estimate

async function estimate(job: EstimateRequest): Promise<PrintEstimate> {
  const { id, machine, material, opts } = job;
  const t0 = performance.now();
  let lastPct = -1;
  const progress = (phase: QuotePhase, pct: number) => {
    // Kiri's slice progress can step back between its sub-phases; never report a lower value
    const p = Math.round(Math.max(0, Math.min(100, pct)));
    if (p > lastPct) { lastPct = p; post({ type: 'progress', id, phase, pct: p }); }
  };

  progress('load', 0);
  const loadP = loadKiri(job.engineUrl, job.engineRev);
  loadP.catch(() => {}); // awaited below; avoids an unhandled rejection if the STL fails first
  const mesh = prepareMesh(job.stl, opts.scale ?? 1);
  progress('load', 4);
  await loadP;
  progress('load', 5);

  const warnings: QuoteWarning[] = [];
  const [sx, sy, sz] = mesh.size;
  const [bx, by, bz] = machine.bed;
  const fitsAsIs = sx <= bx && sy <= by && sz <= bz;
  const fitsRotated = sy <= bx && sx <= by && sz <= bz;
  const fits = fitsAsIs || fitsRotated;
  if (!fits) warnings.push('too_big');
  else if (!fitsAsIs) warnings.push('rotate_90');
  if (Math.max(sx, sy, sz) < 5) warnings.push('tiny_check_units');
  if (!opts.supports && mesh.overhangArea > Math.max(25, mesh.area * 0.02)) warnings.push('needs_supports');
  if (mesh.triangles > 1_500_000) warnings.push('very_detailed_mesh');

  const tSlice = performance.now();
  const box = { w: sx, h: sy, d: sz };
  const settings: Any = buildSettings(machine, material, opts, null);
  const wid = 'q' + id;
  kiri.dispatch.clear({}, noopSend);
  kiri.dispatch.sync({
    id: wid,
    group: wid,
    vertices: mesh.vertices,
    meta: { url: null, file: 'model.stl', saved: false, vertices: mesh.vertices.length / 3 },
    anno: {},
    track: {
      box, scale: { x: 1, y: 1, z: 1 }, rot: { x: 0, y: 0, z: 0 }, pos: { x: 0, y: 0, z: 0 },
      top: sz, mirror: false, indexed: false, indexRad: 0,
    },
  }, noopSend);
  const widget = kiri.cache[wid];
  const FDM = kiri.drivers.FDM;
  kiri.current.print = null;
  kiri.current.mode = 'FDM';
  widget.settings = settings;
  widget.clearSlices();
  await new Promise<void>((resolve, reject) => {
    try {
      FDM.slice(settings, widget, (u: number) => progress('slice', 5 + (u || 0) * 65), (err: unknown) => {
        if (err) reject(new Error(String(err))); else resolve();
      });
    } catch (err) {
      reject(err);
    }
  });
  widget.points = undefined;
  if (!widget.slices?.length) throw new Error('The model produced no printable layers');
  try { FDM.slicePost(settings, () => {}); } catch { /* grid ids only */ }
  const sliceMs = performance.now() - tSlice;

  const tPrep = performance.now();
  await FDM.prepare(Object.values(kiri.cache), settings, (u: number) => progress('prepare', 70 + Math.min(1, (u || 0) * 2) * 25));
  const print = kiri.current.print;
  const prepareMs = performance.now() - tPrep;
  progress('analyse', 95);

  const stats = analyse(print.output, settings, machine, material);
  progress('analyse', 100);

  const filamentArea = Math.PI * (machine.filamentDiameter / 2) ** 2;
  const filamentMm = stats.volumeMm3 / filamentArea;
  const grams = (stats.volumeMm3 / 1000) * material.density;
  const timeSec = stats.printSec + machine.startupSec;
  if (stats.layers === 0) throw new Error('The model produced no printable layers');

  return {
    timeSec: Math.round(timeSec),
    filamentMm: Math.round(filamentMm),
    grams: Math.round(grams * 100) / 100,
    layers: stats.layers,
    sizeMm: [round2(sx), round2(sy), round2(sz)],
    fits,
    warnings,
    detail: {
      printSec: Math.round(stats.printSec),
      startupSec: machine.startupSec,
      kiriSec: Math.round(stats.kiriSec),
      travelMm: Math.round(stats.travelMm),
      extrudeMm: Math.round(stats.extrudeMm),
      retracts: stats.retracts,
      volumeCm3: Math.round(stats.volumeMm3) / 1000,
      gramsByFeature: Object.fromEntries(Object.entries(stats.volumeByType).map(([k, v]) => [k, Math.round((v / 1000) * material.density * 100) / 100])),
      triangles: mesh.triangles,
      timings: { sliceMs: Math.round(sliceMs), prepareMs: Math.round(prepareMs), totalMs: Math.round(performance.now() - t0) },
    },
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- motion planner
//
// Kiri's export estimates time as Σ distance / feed × 1.5. Here the same toolpath is replayed
// through a look-ahead trapezoid planner (Klipper's junction-deviation model), which is what
// firmware does and what Bambu Studio / PrusaSlicer / Orca approximate in their estimators.

interface Stats {
  printSec: number;
  kiriSec: number;
  volumeMm3: number;
  volumeByType: Record<string, number>;
  travelMm: number;
  extrudeMm: number;
  retracts: number;
  layers: number;
}

class Planner {
  // current run of moves without a full stop: unit direction, length, cruise speed², accel
  private n = 0;
  private ux = new Float64Array(4096);
  private uy = new Float64Array(4096);
  private len = new Float64Array(4096);
  private v2 = new Float64Array(4096);
  private acc = new Float64Array(4096);
  private jd = new Float64Array(4096);
  time = 0;
  private scv2: number;

  constructor(cornerVelocity: number) {
    this.scv2 = cornerVelocity * cornerVelocity * (Math.SQRT2 - 1);
  }

  private grow() {
    const g = (a: Float64Array) => { const b = new Float64Array(a.length * 2); b.set(a); return b; };
    this.ux = g(this.ux); this.uy = g(this.uy); this.len = g(this.len);
    this.v2 = g(this.v2); this.acc = g(this.acc); this.jd = g(this.jd);
  }

  move(dx: number, dy: number, speed: number, accel: number) {
    const l = Math.hypot(dx, dy);
    if (l < 1e-6 || !(speed > 0)) return;
    if (this.n === this.len.length) this.grow();
    const i = this.n++;
    this.ux[i] = dx / l; this.uy[i] = dy / l; this.len[i] = l;
    this.v2[i] = speed * speed; this.acc[i] = accel;
    this.jd[i] = this.scv2 / accel; // junction deviation
  }

  /** Full stop (retraction, Z move, dwell): plan and time the buffered run. */
  flush() {
    const n = this.n;
    if (!n) return;
    const { ux, uy, len, v2, acc, jd } = this;
    // max entry speed² of each move from the junction with the previous one
    const entry = new Float64Array(n + 1);
    entry[0] = 0;
    for (let i = 1; i < n; i++) {
      const cos = -(ux[i - 1] * ux[i] + uy[i - 1] * uy[i]);
      let lim = Math.min(v2[i - 1], v2[i]);
      if (cos > 0.999999) {
        lim = 0;
      } else if (cos > -0.999999) {
        const sin2 = Math.sqrt(0.5 * (1 - cos));
        const r = sin2 / (1 - sin2);
        const tan2 = sin2 / Math.sqrt(0.5 * (1 + cos));
        lim = Math.min(
          lim,
          r * jd[i] * acc[i], r * jd[i - 1] * acc[i - 1],
          0.5 * len[i] * tan2 * acc[i], 0.5 * len[i - 1] * tan2 * acc[i - 1],
        );
      }
      entry[i] = lim;
    }
    entry[n] = 0;
    // backward pass: must be able to decelerate into the next entry
    for (let i = n - 1; i >= 0; i--) {
      const max = entry[i + 1] + 2 * acc[i] * len[i];
      if (entry[i] > max) entry[i] = max;
    }
    // forward pass: must be reachable from the previous entry
    for (let i = 0; i < n; i++) {
      const max = entry[i] + 2 * acc[i] * len[i];
      if (entry[i + 1] > max) entry[i + 1] = max;
    }
    let t = 0;
    for (let i = 0; i < n; i++) {
      const a = acc[i], l = len[i], vm2 = v2[i];
      const s0 = entry[i], s1 = entry[i + 1];
      const v0 = Math.sqrt(s0), v1 = Math.sqrt(s1), vm = Math.sqrt(vm2);
      const da = (vm2 - s0) / (2 * a), dd = (vm2 - s1) / (2 * a);
      if (da + dd <= l) {
        t += (vm - v0) / a + (vm - v1) / a + (l - da - dd) / vm;
      } else {
        const vp = Math.sqrt(Math.max(s0, s1, (2 * a * l + s0 + s1) / 2));
        t += (vp - v0) / a + (vp - v1) / a;
      }
    }
    this.time += t;
    this.n = 0;
  }

  wait(sec: number) {
    this.flush();
    this.time += sec;
  }
}

function analyse(layers: Any[], settings: Any, machine: MachineProfile, material: MaterialProfile): Stats {
  const { process } = settings;
  const lineWidth: number = process.sliceLineWidth;
  const firstH: number = process.firstSliceHeight || process.sliceHeight;
  const seek: number = machine.speeds.travel;
  const ret = machine.retract;
  const planner = new Planner(machine.accel.cornerVelocity);
  const volumeByType: Record<string, number> = {};
  let volume = 0, travel = 0, extrude = 0, retracts = 0, kiriSec = 0;
  let retracted = true; // Kiri retracts before the first move
  let lx = NaN, ly = NaN, z = 0;
  let type = 'other';
  let count = 0;

  for (let li = 0; li < layers.length; li++) {
    const layer = layers[li];
    if (!layer?.length) continue;
    count++;
    const h: number = li === 0 ? firstH : (layer.height || process.sliceHeight);
    const area = lineWidth * h * material.flowRatio; // mm² of filament laid per mm of path
    const first = li === 0;
    const printAccel = first ? machine.accel.firstLayer : machine.accel.print;
    const travelAccel = first ? machine.accel.firstLayer : machine.accel.travel;
    // layer change: Z move
    const lz = layer.z ?? z;
    if (lz !== z) {
      planner.wait(Math.abs(lz - z) / machine.zSpeed);
      z = lz;
    }
    for (let i = 0; i < layer.length; i++) {
      const out = layer[i];
      if (out.type) type = String(out.type);
      const p = out.point;
      if (!p) {
        // dwell, speed holds milliseconds
        planner.wait((out.speed || 0) / 1000);
        continue;
      }
      if (out.emit === -1) continue;
      const emitting = out.emit > 0 && !Number.isNaN(lx);
      if (emitting && retracted) {
        // unretract (and drop the z-hop)
        planner.wait(ret.length / ret.speed + (ret.zHop ? ret.zHop / machine.zSpeed : 0));
        retracted = false;
      }
      if (!Number.isNaN(lx)) {
        const dx = p.x - lx, dy = p.y - ly;
        const d = Math.hypot(dx, dy);
        if (d > 0) {
          if (emitting) {
            const speed = out.speed || process.outputFeedrate;
            planner.move(dx, dy, speed, printAccel);
            const vol = d * area * out.emit;
            volume += vol;
            volumeByType[type] = (volumeByType[type] || 0) + vol;
            extrude += d;
            kiriSec += (d / speed) * 1.5;
          } else {
            planner.move(dx, dy, seek, travelAccel);
            travel += d;
            kiriSec += (d / seek) * 1.5;
          }
        }
      }
      lx = p.x; ly = p.y;
      if (out.retract && !retracted) {
        planner.wait(ret.length / ret.speed + (ret.zHop ? ret.zHop / machine.zSpeed : 0));
        retracted = true;
        retracts++;
      }
    }
  }
  planner.flush();
  kiriSec += retracts * 4 * (ret.length / ret.speed);
  return { printSec: planner.time, kiriSec, volumeMm3: volume, volumeByType, travelMm: travel, extrudeMm: extrude, retracts, layers: count };
}
