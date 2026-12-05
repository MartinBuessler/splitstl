// G-code reader for the G-code viewer: a streaming parser (G0/G1/G2/G3, G90/G91, M82/M83, G92, G20/G21, G28, T0–T15),
// layers from slicer comments (PrusaSlicer, OrcaSlicer, Bambu Studio, Cura, Simplify3D) or from Z, feature types,
// retractions, and the slicer's own estimates when the file carries them. Also reads .gcode.3mf (Bambu Studio,
// OrcaSlicer: Metadata/plate_N.gcode) and Prusa binary G-code (.bgcode: Deflate or Heatshrink blocks, MeatPack).
// The toolpath is one polyline: vertex i ends move i (kind 0 = travel, else a FEATURES index).
import { Inflate, inflateSync, unzlibSync } from 'fflate';

export const FEATURES = ['travel', 'outer', 'inner', 'overhang', 'solid', 'top', 'bottom', 'infill', 'bridge', 'gap', 'skirt', 'support', 'supportInterface', 'ironing', 'tower', 'custom', 'other'] as const;
export type Feature = (typeof FEATURES)[number];
const F = Object.fromEntries(FEATURES.map((f, i) => [f, i])) as Record<Feature, number>;

/** Feature index of a slicer label ("External perimeter", "Outer wall", "WALL-OUTER", "Sparse infill"…). */
export function featureOf(label: string): number {
  const s = label.trim().toLowerCase();
  if (!s) return F.other;
  if (s.includes('support')) return /interface|roof|floor/.test(s) ? F.supportInterface : F.support;
  if (s.includes('ironing')) return F.ironing;
  if (s.includes('bridge')) return F.bridge;
  if (s.includes('overhang')) return F.overhang;
  if (s.includes('outer') || s.includes('external')) return F.outer;
  if (s.includes('gap')) return F.gap;
  if (s.includes('top')) return F.top;
  if (s.includes('bottom')) return F.bottom;
  if (s.includes('solid') || s.includes('skin')) return F.solid;
  if (s.includes('infill') || s.includes('fill')) return F.infill;
  if (s.includes('inner') || s.includes('perimeter') || s.includes('wall') || s.includes('shell')) return F.inner;
  if (s.includes('skirt') || s.includes('brim')) return F.skirt;
  if (s.includes('tower') || s.includes('prime') || s.includes('wipe')) return F.tower;
  if (s.includes('custom')) return F.custom;
  return F.other;
}

export interface GcodeStats {
  slicer: string | null;
  printerModel: string | null;
  /** Segments in the polyline (after merging collinear moves of the same kind). */
  segments: number;
  lines: number;
  layers: number;
  /** Layer count written by the slicer, when present. */
  declaredLayers: number | null;
  /** Extrusion bounding box, mm. */
  min: [number, number, number];
  max: [number, number, number];
  /** Filament pushed (net E), mm, per tool. */
  filamentMm: number;
  filamentByTool: number[];
  /** From the slicer's comments, when present. */
  filamentMmComment: number | null;
  filamentGComment: number | null;
  timeComment: number | null;
  /** From the feedrates with a simple acceleration model, seconds. */
  timeFeed: number;
  diameter: number;
  density: number;
  nozzle: number;
  tools: number[];
  toolColors: string[];
  /** Extruded path length per feature index, mm. */
  featureMm: number[];
  extrudeMm: number;
  travelMm: number;
  retractions: number;
  arcs: number;
  /** Feedrate range of extrusion moves, mm/s. */
  feedMin: number;
  feedMax: number;
}

export interface GcodeResult {
  /** Vertices in the polyline. */
  count: number;
  pos: Float32Array;
  kind: Uint8Array;
  tool: Uint8Array;
  /** Feedrate of the move ending at the vertex, mm/min (capped at 65535). */
  feed: Uint16Array;
  /** Layer L holds the moves ending at vertices layerStart[L]+1 … layerStart[L+1]. */
  layerStart: Uint32Array;
  layerZ: Float32Array;
  stats: GcodeStats;
}

/** Duration text from slicer comments ("1d 2h 3m 4s", "11h 36m 53s", "1 hours 2 minutes", "01:02:03") → seconds. */
export function parseDuration(s: string): number | null {
  let t = 0, found = false;
  const re = /(\d+(?:\.\d+)?)\s*(d|days?|h|hours?|m|min|minutes?|s|sec|seconds?)\b/gi;
  for (let m: RegExpExecArray | null; (m = re.exec(s)); ) {
    const v = parseFloat(m[1]), u = m[2][0].toLowerCase();
    t += u === 'd' ? v * 86400 : u === 'h' ? v * 3600 : u === 'm' ? v * 60 : v;
    found = true;
  }
  if (found) return t;
  const hms = /^\s*(\d+):(\d{1,2}):(\d{1,2})\s*$/.exec(s);
  if (hms) return +hms[1] * 3600 + +hms[2] * 60 + +hms[3];
  const n = /^\s*(\d+(?:\.\d+)?)\s*$/.exec(s);
  return n ? parseFloat(n[1]) : null;
}

const sumList = (s: string, scale = 1) =>
  s
    .split(/[,;]/)
    .map((x) => parseFloat(x))
    .filter((x) => Number.isFinite(x))
    .reduce((a, b) => a + b * scale, 0);

class Grow {
  pos = new Float32Array(3 << 16);
  kind = new Uint8Array(1 << 16);
  tool = new Uint8Array(1 << 16);
  feed = new Uint16Array(1 << 16);
  n = 0;
  push(x: number, y: number, z: number, k: number, t: number, f: number) {
    if (this.n === this.kind.length) this.grow();
    const i = this.n++;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.kind[i] = k;
    this.tool[i] = t;
    this.feed[i] = f;
  }
  private grow() {
    const cap = this.kind.length * 2;
    const p = new Float32Array(cap * 3);
    p.set(this.pos);
    this.pos = p;
    const k = new Uint8Array(cap);
    k.set(this.kind);
    this.kind = k;
    const t = new Uint8Array(cap);
    t.set(this.tool);
    this.tool = t;
    const f = new Uint16Array(cap);
    f.set(this.feed);
    this.feed = f;
  }
}

class Ints {
  a = new Uint32Array(1024);
  f = new Float32Array(1024);
  n = 0;
  push(v: number, z: number) {
    if (this.n === this.a.length) {
      const a = new Uint32Array(this.n * 2), f = new Float32Array(this.n * 2);
      a.set(this.a);
      f.set(this.f);
      this.a = a;
      this.f = f;
    }
    this.a[this.n] = v;
    this.f[this.n++] = z;
  }
}

/** Streaming G-code parser: push() text chunks (any split), then finish(). */
export class GcodeParser {
  private v = new Grow();
  private x = 0;
  private y = 0;
  private z = 0;
  private e = 0;
  private f = 1500; // mm/min
  private absPos = true;
  private absE = true;
  /** M82/M83 seen: G90/G91 no longer change the extruder mode (Klipper keeps it; slicers send M82/M83 after G90). */
  private eExplicit = false;
  private unit = 1;
  private toolNo = 0;
  private feature = F.custom;
  private rest = '';
  private lines = 0;
  private retracted = false;
  // Marker layers
  private markers = 0;
  /** A layer comment was read and nothing was extruded since: further layer comments belong to the same change. */
  private inMarker = false;
  private mStart = new Ints();
  private mHasExtr: number[] = [];
  private mZ: number[] = [];
  // Z layers (used when the file has no layer comments)
  private zEv = new Ints();
  private lastEvZ = NaN;
  private boundary = 0;
  // Stats
  private s: GcodeStats = {
    slicer: null, printerModel: null, segments: 0, lines: 0, layers: 0, declaredLayers: null,
    min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity],
    filamentMm: 0, filamentByTool: [], filamentMmComment: null, filamentGComment: null, timeComment: null, timeFeed: 0,
    diameter: 1.75, density: 1.24, nozzle: 0.4, tools: [], toolColors: [], featureMm: FEATURES.map(() => 0),
    extrudeMm: 0, travelMm: 0, retractions: 0, arcs: 0, feedMin: Infinity, feedMax: 0,
  };
  private usedTools = new Set<number>();
  private timeNormal: number | null = null;
  private timeOther: number | null = null;
  private gTotal: number | null = null;
  private gSum: number | null = null;
  private colorsExtruder: string[] = [];
  private colorsFilament: string[] = [];

  constructor() {
    this.mStart.push(0, NaN);
    this.mHasExtr.push(0);
    this.mZ.push(NaN);
  }

  push(chunk: string) {
    let text = this.rest + chunk;
    let start = 0;
    for (;;) {
      const nl = text.indexOf('\n', start);
      if (nl < 0) break;
      this.line(text, start, nl);
      start = nl + 1;
    }
    this.rest = text.slice(start);
    text = '';
  }

  /** "key=value" metadata lines (binary G-code), read like header comments. */
  pushMeta(text: string) {
    for (const l of text.split(/\r?\n/)) if (l.trim()) this.comment(l.trim());
  }

  private line(t: string, a: number, b: number) {
    this.lines++;
    while (a < b && (t.charCodeAt(a) === 32 || t.charCodeAt(a) === 9)) a++;
    if (b > a && t.charCodeAt(b - 1) === 13) b--;
    if (a >= b) return;
    let c = t.charCodeAt(a);
    if (c === 59) {
      this.comment(t.slice(a + 1, b).trim());
      return;
    }
    // Line numbers (N123 …) and checksums (*45)
    if (c === 78 || c === 110) {
      a++;
      while (a < b && t.charCodeAt(a) !== 32 && !this.isLetter(t.charCodeAt(a))) a++;
      while (a < b && t.charCodeAt(a) === 32) a++;
      if (a >= b) return;
      c = t.charCodeAt(a);
    }
    // End of the command: a ';' comment or a '*' checksum, searched within this line only.
    let semi = -1, end = b;
    for (let i = a; i < b; i++) {
      const ch = t.charCodeAt(i);
      if (ch === 59) {
        semi = i;
        if (i < end) end = i;
        break;
      }
      if (ch === 42 && end === b) end = i;
    }
    if (semi >= 0) {
      const cm = t.slice(semi + 1, b).trim();
      if (cm.length && (cm.startsWith('TYPE:') || cm.startsWith('FEATURE:'))) this.comment(cm);
    }
    const letter = c | 32; // lower case
    this.p = a + 1;
    const code = this.number(t, end);
    if (Number.isNaN(code)) return;
    if (letter === 103) this.gcode(code, t, this.p, end);
    else if (letter === 109) {
      if (code === 82) (this.absE = true), (this.eExplicit = true);
      else if (code === 83) (this.absE = false), (this.eExplicit = true);
      else if (code === 204) {
        this.params(t, this.p, end);
        const acc = !Number.isNaN(this.ps) ? this.ps : this.pp;
        if (acc > 0) this.accel = acc;
      }
    } else if (letter === 116) {
      if (code >= 0 && code <= 15 && Number.isInteger(code)) this.toolNo = code;
    }
  }

  private isLetter(c: number) {
    return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  }

  private p = 0;
  /** Number at this.p (digits, '.', sign), moves this.p past it; NaN if none. */
  private number(t: string, end: number): number {
    let i = this.p;
    while (i < end && t.charCodeAt(i) === 32) i++;
    let sign = 1;
    let c = t.charCodeAt(i);
    if (c === 45) {
      sign = -1;
      i++;
    } else if (c === 43) i++;
    let v = 0, digits = 0, scale = 0;
    for (; i < end; i++) {
      c = t.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        v = v * 10 + (c - 48);
        digits++;
        if (scale) scale *= 10;
      } else if (c === 46 && !scale) scale = 1;
      else break;
    }
    this.p = i;
    if (!digits) return NaN;
    return (sign * v) / (scale || 1);
  }

  // Parameters of the current command (NaN = absent)
  private px = NaN;
  private py = NaN;
  private pz = NaN;
  private pe = NaN;
  private pf = NaN;
  private pi = NaN;
  private pj = NaN;
  private pr = NaN;
  private ps = NaN;
  private pp = NaN;

  private params(t: string, a: number, end: number) {
    this.px = this.py = this.pz = this.pe = this.pf = this.pi = this.pj = this.pr = this.ps = this.pp = NaN;
    let i = a;
    while (i < end) {
      const c = t.charCodeAt(i) | 32;
      if (c < 97 || c > 122) {
        i++;
        continue;
      }
      this.p = i + 1;
      const v = this.number(t, end);
      i = Math.max(this.p, i + 1);
      if (Number.isNaN(v)) continue;
      switch (c) {
        case 120: this.px = v; break;
        case 121: this.py = v; break;
        case 122: this.pz = v; break;
        case 101: this.pe = v; break;
        case 102: this.pf = v; break;
        case 105: this.pi = v; break;
        case 106: this.pj = v; break;
        case 114: this.pr = v; break;
        case 115: this.ps = v; break;
        case 112: this.pp = v; break;
      }
    }
  }

  private gcode(code: number, t: string, a: number, end: number) {
    switch (code) {
      case 0:
      case 1:
      case 2:
      case 3: {
        this.params(t, a, end);
        const u = this.unit;
        if (!Number.isNaN(this.pf) && this.pf > 0) this.f = this.pf * u;
        const nx = Number.isNaN(this.px) ? this.x : this.absPos ? this.px * u : this.x + this.px * u;
        const ny = Number.isNaN(this.py) ? this.y : this.absPos ? this.py * u : this.y + this.py * u;
        const nz = Number.isNaN(this.pz) ? this.z : this.absPos ? this.pz * u : this.z + this.pz * u;
        let de = 0;
        if (!Number.isNaN(this.pe)) {
          const ev = this.pe * u;
          de = this.absE ? ev - this.e : ev;
          this.e = this.absE ? ev : this.e + ev;
        }
        if (code >= 2 && (!Number.isNaN(this.pi) || !Number.isNaN(this.pj) || !Number.isNaN(this.pr))) this.arc(code === 2, nx, ny, nz, de);
        else this.move(nx, ny, nz, de);
        break;
      }
      case 90:
        this.absPos = true;
        if (!this.eExplicit) this.absE = true;
        break;
      case 91:
        this.absPos = false;
        if (!this.eExplicit) this.absE = false;
        break;
      case 20:
        this.unit = 25.4;
        break;
      case 21:
        this.unit = 1;
        break;
      case 92: {
        this.params(t, a, end);
        const u = this.unit;
        if (!Number.isNaN(this.pe)) this.e = this.pe * u;
        if (!Number.isNaN(this.px) || !Number.isNaN(this.py) || !Number.isNaN(this.pz)) {
          if (!Number.isNaN(this.px)) this.x = this.px * u;
          if (!Number.isNaN(this.py)) this.y = this.py * u;
          if (!Number.isNaN(this.pz)) this.z = this.pz * u;
          this.jump();
        }
        break;
      }
      case 28: {
        this.params(t, a, end);
        const all = Number.isNaN(this.px) && Number.isNaN(this.py) && Number.isNaN(this.pz);
        if (all || !Number.isNaN(this.px)) this.x = 0;
        if (all || !Number.isNaN(this.py)) this.y = 0;
        if (all || !Number.isNaN(this.pz)) this.z = 0;
        this.jump();
        break;
      }
    }
  }

  /** Position changed without a move (G28, G92 X/Y/Z): a travel segment keeps the polyline continuous. */
  private jump() {
    this.flush(0);
    if (this.v.n) this.v.push(this.x, this.y, this.z, 0, this.toolNo, Math.min(65535, Math.round(this.f)));
  }

  private arc(cw: boolean, nx: number, ny: number, nz: number, de: number) {
    const sx = this.x, sy = this.y, sz = this.z;
    let cx: number, cy: number;
    if (!Number.isNaN(this.pr) && Number.isNaN(this.pi) && Number.isNaN(this.pj)) {
      const r = this.pr * this.unit;
      const dx = nx - sx, dy = ny - sy, d = Math.hypot(dx, dy);
      if (d < 1e-9) return this.move(nx, ny, nz, de);
      const h = Math.sqrt(Math.max(0, r * r - (d * d) / 4));
      const sgn = cw !== r < 0 ? -1 : 1;
      cx = (sx + nx) / 2 + (sgn * h * -dy) / d;
      cy = (sy + ny) / 2 + (sgn * h * dx) / d;
    } else {
      cx = sx + (Number.isNaN(this.pi) ? 0 : this.pi * this.unit);
      cy = sy + (Number.isNaN(this.pj) ? 0 : this.pj * this.unit);
    }
    const r = Math.hypot(sx - cx, sy - cy);
    const a0 = Math.atan2(sy - cy, sx - cx), a1 = Math.atan2(ny - cy, nx - cx);
    let sweep = a1 - a0;
    const closed = Math.hypot(nx - sx, ny - sy) < 1e-6;
    if (cw) {
      if (sweep >= -1e-9 || closed) sweep -= 2 * Math.PI;
      if (closed && sweep < -2 * Math.PI - 1e-9) sweep += 2 * Math.PI;
    } else {
      if (sweep <= 1e-9 || closed) sweep += 2 * Math.PI;
      if (closed && sweep > 2 * Math.PI + 1e-9) sweep -= 2 * Math.PI;
    }
    this.s.arcs++;
    const len = Math.abs(sweep) * r;
    const n = Math.max(1, Math.min(720, Math.ceil(Math.max(len / 2, Math.abs(sweep) / (Math.PI / 12)))));
    for (let k = 1; k <= n; k++) {
      const a = a0 + (sweep * k) / n;
      const last = k === n;
      this.move(last ? nx : cx + r * Math.cos(a), last ? ny : cy + r * Math.sin(a), sz + ((nz - sz) * k) / n, de / n);
    }
  }

  private move(nx: number, ny: number, nz: number, de: number) {
    const dx = nx - this.x, dy = ny - this.y, dz = nz - this.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const s = this.s;
    const fs = this.f / 60;
    if (de) {
      s.filamentMm += de;
      s.filamentByTool[this.toolNo] = (s.filamentByTool[this.toolNo] ?? 0) + de;
      if (de < 0 && !this.retracted) {
        s.retractions++;
        this.retracted = true;
      } else if (de > 0) this.retracted = false;
    }
    if (dist < 1e-7) {
      this.flush(0);
      if (de && fs > 0) s.timeFeed += Math.abs(de) / fs;
      return;
    }
    if (fs > 0) this.timed(dist, dx / dist, dy / dist, dz / dist, fs);
    const extruding = de > 1e-7;
    const feedU = Math.min(65535, Math.round(this.f));
    const v = this.v;
    if (!v.n) v.push(this.x, this.y, this.z, 0, this.toolNo, feedU);
    let k = 0;
    if (extruding) {
      k = this.feature;
      s.featureMm[k] += dist;
      s.extrudeMm += dist;
      if (fs < s.feedMin) s.feedMin = fs;
      if (fs > s.feedMax) s.feedMax = fs;
      this.usedTools.add(this.toolNo);
      // bounding box, current marker layer, Z layers
      const mn = s.min, mx = s.max;
      if (nx < mn[0]) mn[0] = nx;
      if (nx > mx[0]) mx[0] = nx;
      if (ny < mn[1]) mn[1] = ny;
      if (ny > mx[1]) mx[1] = ny;
      if (nz < mn[2]) mn[2] = nz;
      if (nz > mx[2]) mx[2] = nz;
      if (this.x < mn[0]) mn[0] = this.x;
      if (this.x > mx[0]) mx[0] = this.x;
      if (this.y < mn[1]) mn[1] = this.y;
      if (this.y > mx[1]) mx[1] = this.y;
      if (this.z < mn[2]) mn[2] = this.z;
      if (this.z > mx[2]) mx[2] = this.z;
      this.inMarker = false;
      const L = this.mHasExtr.length - 1;
      this.mHasExtr[L]++;
      if (Number.isNaN(this.mZ[L])) this.mZ[L] = nz;
      if (Number.isNaN(this.lastEvZ) || Math.abs(nz - this.lastEvZ) >= 0.02) {
        this.zEv.push(v.n - 1, nz);
        this.lastEvZ = nz;
        this.boundary = v.n - 1;
      }
    } else s.travelMm += dist;
    // Merge with the previous segment when it is the same kind, tool and speed, and collinear.
    const n = v.n;
    if (n >= 2 && n - 1 > this.boundary && v.kind[n - 1] === k && v.tool[n - 1] === this.toolNo && v.feed[n - 1] === feedU) {
      const p = v.pos, i0 = (n - 2) * 3, i1 = (n - 1) * 3;
      const ax = p[i1] - p[i0], ay = p[i1 + 1] - p[i0 + 1], az = p[i1 + 2] - p[i0 + 2];
      const bx = nx - p[i1], by = ny - p[i1 + 1], bz = nz - p[i1 + 2];
      const cxp = ay * bz - az * by, cyp = az * bx - ax * bz, czp = ax * by - ay * bx;
      const aa = ax * ax + ay * ay + az * az, bb = bx * bx + by * by + bz * bz;
      if (ax * bx + ay * by + az * bz > 0 && cxp * cxp + cyp * cyp + czp * czp <= 1e-10 * aa * bb) {
        p[i1] = nx;
        p[i1 + 1] = ny;
        p[i1 + 2] = nz;
        this.x = nx;
        this.y = ny;
        this.z = nz;
        return;
      }
    }
    v.push(nx, ny, nz, k, this.toolNo, feedU);
    this.x = nx;
    this.y = ny;
    this.z = nz;
  }

  // Time model: each move a trapezoid (acceleration from M204, default 1500 mm/s²), entry and exit speeds limited at
  // the junctions like Klipper (square corner velocity 5 mm/s, centripetal limit), one move of look-ahead.
  private accel = 1500;
  private pd = 0;
  private pv = 0;
  private pv0 = 0;
  private pa = 1500;
  private pux = 0;
  private puy = 0;
  private puz = 0;

  private trap(d: number, v0: number, v: number, v1: number, a: number): number {
    v0 = Math.min(v0, v);
    v1 = Math.min(v1, v);
    const da = (v * v - v0 * v0) / (2 * a), dd = (v * v - v1 * v1) / (2 * a);
    if (da + dd <= d) return (v - v0) / a + (v - v1) / a + (d - da - dd) / v;
    const vp = Math.sqrt((2 * a * d + v0 * v0 + v1 * v1) / 2);
    if (vp < Math.max(v0, v1)) return (2 * d) / (v0 + v1);
    return (vp - v0) / a + (vp - v1) / a;
  }

  private flush(exit: number) {
    if (this.pd > 0) {
      this.s.timeFeed += this.trap(this.pd, this.pv0, this.pv, exit, this.pa);
      this.pd = 0;
    }
  }

  private timed(d: number, ux: number, uy: number, uz: number, v: number) {
    let vj = 0;
    if (this.pd > 0) {
      const cosT = -(ux * this.pux + uy * this.puy + uz * this.puz);
      if (cosT < -0.999999) vj = Math.min(v, this.pv);
      else if (cosT < 0.999999) {
        const sd2 = Math.sqrt(0.5 * (1 - cosT));
        const tan = sd2 / Math.sqrt(0.5 * (1 + cosT));
        const corner = (sd2 / (1 - sd2)) * 25 * (Math.SQRT2 - 1);
        vj = Math.sqrt(Math.min(corner, 0.5 * d * tan * this.accel, 0.5 * this.pd * tan * this.pa, v * v, this.pv * this.pv));
      }
      this.flush(vj);
    }
    this.pd = d;
    this.pv = v;
    this.pv0 = vj;
    this.pa = this.accel;
    this.pux = ux;
    this.puy = uy;
    this.puz = uz;
  }

  private layerMarker() {
    if (this.inMarker) return; // ;LAYER_CHANGE ;Z: ;HEIGHT: … = one layer change
    this.inMarker = true;
    this.markers++;
    if (this.markers === 1) {
      // Moves before the first marker (start G-code, purge line) belong to the first layer; its Z is the first print move's.
      this.mZ[0] = NaN;
      return;
    }
    const L = this.mHasExtr.length - 1;
    if (!this.mHasExtr[L]) return; // several marker comments in a row: one layer
    const start = Math.max(0, this.v.n - 1);
    this.mStart.push(start, NaN);
    this.mHasExtr.push(0);
    this.mZ.push(NaN);
    this.boundary = Math.max(this.boundary, start);
  }

  private comment(c: string) {
    if (!c) return;
    const c0 = c.charCodeAt(0);
    // Feature types
    if (c.startsWith('TYPE:')) return void (this.feature = featureOf(c.slice(5)));
    if (c.startsWith('FEATURE:')) return void (this.feature = featureOf(c.slice(8)));
    if ((c0 === 102 || c0 === 70) && /^feature\s/i.test(c)) return void (this.feature = featureOf(c.slice(8)));
    // Layer changes
    if (c === 'LAYER_CHANGE' || c === 'CHANGE_LAYER' || c.startsWith('LAYER:') || c.startsWith('Z:') || /^layer \d+, Z = /i.test(c) || c.startsWith('BEGIN_LAYER')) {
      if (c.startsWith('LAYER:') && !/^LAYER:-?\d/.test(c)) return;
      return this.layerMarker();
    }
    if (c0 === 59) return; // ";;" separators
    // Header and footer values
    let m: RegExpExecArray | null;
    if (!this.s.slicer && (m = /(?:generated (?:by|with)|^Producer\s*=)\s*(.+)$/i.exec(c) || /^((?:BambuStudio|OrcaSlicer|PrusaSlicer|SuperSlicer|Cura_SteamEngine|Simplify3D|ideaMaker|KISSlicer|Slic3r)[\s(][^,;]*)/i.exec(c)))
      this.s.slicer = m[1].replace(/\s+on\s+\d{4}-.*$/, '').trim().slice(0, 60);
    if ((m = /^estimated printing time \(normal mode\)\s*[=:]\s*(.+)$/i.exec(c))) this.timeNormal = parseDuration(m[1]);
    else if ((m = /total estimated time:\s*([^;]+)/i.exec(c))) this.timeNormal = parseDuration(m[1]);
    else if ((m = /^estimated printing time[^=:]*[=:]\s*(.+)$/i.exec(c))) this.timeOther ??= parseDuration(m[1]);
    else if ((m = /^(?:PRINT\.)?TIME:(\d+(?:\.\d+)?)\s*$/.exec(c))) this.timeOther ??= parseFloat(m[1]);
    else if ((m = /^Print Time:\s*(\d+(?:\.\d+)?)\s*$/i.exec(c))) this.timeOther ??= parseFloat(m[1]);
    else if ((m = /^Build time:\s*(.+)$/i.exec(c))) this.timeOther ??= parseDuration(m[1]);
    else if ((m = /^(?:total )?filament used \[mm\]\s*[=:]\s*(.+)$/i.exec(c)) || (m = /^total filament length \[mm\]\s*[=:]\s*(.+)$/i.exec(c))) this.s.filamentMmComment = sumList(m[1]);
    else if ((m = /^Filament used:\s*(.+)$/i.exec(c))) this.s.filamentMmComment = sumList(m[1].replace(/m\b/g, ''), 1000);
    else if ((m = /^Filament length:\s*([\d.]+)\s*mm/i.exec(c))) this.s.filamentMmComment = parseFloat(m[1]);
    else if ((m = /^total filament (?:used|weight) \[g\]\s*[=:]\s*(.+)$/i.exec(c))) this.gTotal = sumList(m[1]);
    else if ((m = /^filament used \[g\]\s*[=:]\s*(.+)$/i.exec(c))) this.gSum = sumList(m[1]);
    else if ((m = /^Plastic weight:\s*([\d.]+)\s*g/i.exec(c))) this.gTotal = parseFloat(m[1]);
    else if ((m = /^filament_diameter\s*[=:]\s*([\d.]+)/i.exec(c))) this.s.diameter = parseFloat(m[1]) || 1.75;
    else if ((m = /^filament_density\s*[=:]\s*([\d.]+)/i.exec(c))) this.s.density = parseFloat(m[1]) || 1.24;
    else if ((m = /^nozzle_diameter\s*[=:]\s*([\d.]+)/i.exec(c))) this.s.nozzle = parseFloat(m[1]) || 0.4;
    else if ((m = /^extruder_colou?r\s*[=:]\s*(.+)$/i.exec(c))) this.colorsExtruder = (m[1].match(/#[0-9a-f]{6}/gi) ?? []).map((x) => x.toLowerCase());
    else if ((m = /^filament_colou?r\s*[=:]\s*(.+)$/i.exec(c))) this.colorsFilament = (m[1].match(/#[0-9a-f]{6}/gi) ?? []).map((x) => x.toLowerCase());
    else if ((m = /^total layer number:\s*(\d+)/i.exec(c)) || (m = /^LAYER_COUNT:(\d+)/.exec(c)) || (m = /^layer num\/total_layer_count:\s*\d+\/(\d+)/i.exec(c))) this.s.declaredLayers = parseInt(m[1], 10);
    else if ((m = /^printer_model\s*[=:]\s*(.+)$/i.exec(c)) || (m = /^printer_settings_id\s*[=:]\s*(.+)$/i.exec(c))) this.s.printerModel ??= m[1].replace(/^"|"$/g, '').trim() || null;
  }

  finish(): GcodeResult {
    if (this.rest) {
      const r = this.rest;
      this.rest = '';
      this.line(r, 0, r.length);
    }
    this.flush(0);
    const s = this.s, v = this.v;
    s.lines = this.lines;
    // Layers: from the slicer's comments when there are any, else from Z.
    let starts: number[] = [], zs: number[] = [];
    if (this.markers) {
      for (let i = 0; i < this.mHasExtr.length; i++)
        if (this.mHasExtr[i]) {
          starts.push(starts.length ? this.mStart.a[i] : 0);
          zs.push(this.mZ[i]);
        }
    } else
      for (let i = 0; i < this.zEv.n; i++) {
        starts.push(i ? this.zEv.a[i] : 0);
        zs.push(this.zEv.f[i]);
      }
    if (!starts.length) {
      starts = [0];
      zs = [0];
    }
    s.layers = s.extrudeMm > 0 ? starts.length : 0;
    s.segments = Math.max(0, v.n - 1);
    s.timeComment = this.timeNormal ?? this.timeOther;
    s.filamentGComment = this.gTotal ?? this.gSum;
    s.tools = [...this.usedTools].sort((a, b) => a - b);
    s.toolColors = this.colorsExtruder.length ? this.colorsExtruder : this.colorsFilament;
    if (!Number.isFinite(s.feedMin)) s.feedMin = 0;
    if (!(s.extrudeMm > 0)) {
      s.min = [0, 0, 0];
      s.max = [0, 0, 0];
    }
    return {
      count: v.n,
      pos: v.pos,
      kind: v.kind,
      tool: v.tool,
      feed: v.feed,
      layerStart: Uint32Array.from(starts),
      layerZ: Float32Array.from(zs),
      stats: s,
    };
  }
}

/** Weight in grams of `mm` of filament. */
export const filamentGrams = (mm: number, diameter = 1.75, density = 1.24) => ((Math.PI * (diameter / 2) ** 2 * mm) / 1000) * density;

// ---------------------------------------------------------------------------------------------------------------
// Binary G-code (.bgcode, PrusaSlicer 2.7+): blocks, Heatshrink, MeatPack
// ---------------------------------------------------------------------------------------------------------------

export class GcodeFileError extends Error {}

/** Heatshrink decoder (LZSS, bit stream MSB first): 1 + 8 bits = literal, 0 + index + count = back-reference. */
export function heatshrinkDecode(src: Uint8Array, windowBits: number, lookaheadBits: number, outSize: number): Uint8Array {
  const out = new Uint8Array(outSize);
  let o = 0, bit = 0;
  const total = src.length * 8;
  const read = (n: number) => {
    if (bit + n > total) return -1;
    let v = 0;
    for (let k = 0; k < n; k++, bit++) v = (v << 1) | ((src[bit >>> 3] >>> (7 - (bit & 7))) & 1);
    return v;
  };
  while (o < outSize) {
    const tag = read(1);
    if (tag < 0) break;
    if (tag) {
      const b = read(8);
      if (b < 0) break;
      out[o++] = b;
    } else {
      const idx = read(windowBits);
      if (idx < 0) break;
      const cnt = read(lookaheadBits);
      if (cnt < 0) break;
      const off = idx + 1;
      for (let k = 0; k <= cnt && o < outSize; k++, o++) out[o] = o - off >= 0 ? out[o - off] : 0;
    }
  }
  return o === outSize ? out : out.subarray(0, o);
}

const MP_TABLE = [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 46, 32, 10, 71, 88]; // 0-9 . space \n G X

/** MeatPack decoder (Marlin's packing of two common G-code characters per byte; 0xFF 0xFF + command byte). */
export function meatpackDecode(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(src.length * 2 + 16);
  let o = 0, active = false, noSpaces = false, cmdCount = 0, cmdNext = false, full = 0, second = -1;
  const get = (n: number) => (n === 11 && noSpaces ? 69 : MP_TABLE[n]);
  const inner = (c: number) => {
    if (!active) {
      out[o++] = c;
      return;
    }
    if (full === 0) {
      const lo = c & 15, hi = c >>> 4;
      if (lo === 15) {
        full++;
        if (hi === 15) full++;
        else second = get(hi);
      } else {
        const a = get(lo);
        out[o++] = a;
        if (a !== 10) {
          if (hi === 15) full++;
          else out[o++] = get(hi);
        }
      }
    } else {
      out[o++] = c;
      if (second >= 0) {
        out[o++] = second;
        second = -1;
      }
      full--;
    }
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === 0xff) {
      if (cmdCount) {
        cmdNext = true;
        cmdCount = 0;
      } else cmdCount = 1;
      continue;
    }
    if (cmdNext) {
      if (c === 251) active = true;
      else if (c === 250) active = false;
      else if (c === 249) active = noSpaces = false;
      else if (c === 247) noSpaces = true;
      else if (c === 246) noSpaces = false;
      cmdNext = false;
      continue;
    }
    if (cmdCount) {
      inner(0xff);
      cmdCount = 0;
    }
    inner(c);
  }
  return out.subarray(0, o);
}

/** Reads a .bgcode file: G-code blocks go to `onGcode`, metadata blocks (key=value lines) to `onMeta`. */
export function readBgcode(buf: Uint8Array, onGcode: (text: string) => void, onMeta: (text: string) => void, onProgress?: (done: number) => void) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 10 || dv.getUint32(0, true) !== 0x45444347) throw new GcodeFileError('bgcode_magic');
  const checksum = dv.getUint16(8, true);
  if (checksum > 1) throw new GcodeFileError('bgcode_unsupported');
  const td = new TextDecoder();
  let p = 10;
  while (p + 8 <= buf.length) {
    const type = dv.getUint16(p, true), comp = dv.getUint16(p + 2, true), size = dv.getUint32(p + 4, true);
    if (type > 5 || comp > 3) throw new GcodeFileError('bgcode_unsupported');
    let q = p + 8;
    let csize = size;
    const paramLen = type === 5 ? 6 : 2;
    if (q + (comp ? 4 : 0) + paramLen > buf.length) throw new GcodeFileError('bgcode_truncated');
    if (comp) {
      csize = dv.getUint32(q, true);
      q += 4;
    }
    const encoding = dv.getUint16(q, true);
    q += paramLen;
    if (q + csize > buf.length) throw new GcodeFileError('bgcode_truncated');
    const data = buf.subarray(q, q + csize);
    p = q + csize + (checksum === 1 ? 4 : 0);
    if (type === 5) continue; // thumbnail
    let raw: Uint8Array;
    if (comp === 0) raw = data;
    else if (comp === 1) {
      try {
        raw = unzlibSync(data);
      } catch {
        raw = inflateSync(data);
      }
    } else raw = heatshrinkDecode(data, comp === 2 ? 11 : 12, 4, size);
    if (type === 1) {
      if (encoding > 2) throw new GcodeFileError('bgcode_unsupported');
      onGcode(td.decode(encoding ? meatpackDecode(raw) : raw));
    } else onMeta(td.decode(raw));
    onProgress?.(p);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Files: plain text (streamed), .gcode.3mf (zip, one plate streamed through Inflate), .bgcode
// ---------------------------------------------------------------------------------------------------------------

export interface ZipEntry {
  name: string;
  method: number;
  csize: number;
  size: number;
  offset: number;
}

/** Entries of a zip archive, from its central directory (zip64 sizes and offsets understood). */
export async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  const tdv = new DataView(tail.buffer);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--)
    if (tdv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new GcodeFileError('zip_bad');
  let cdSize = tdv.getUint32(eocd + 12, true), cdOff = tdv.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff && eocd >= 20 && tdv.getUint32(eocd - 20, true) === 0x07064b50) {
    const z64 = Number(tdv.getBigUint64(eocd - 20 + 8, true));
    const rec = new DataView(await file.slice(z64, z64 + 56).arrayBuffer());
    cdSize = Number(rec.getBigUint64(40, true));
    cdOff = Number(rec.getBigUint64(48, true));
  }
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dv = new DataView(cd.buffer);
  const td = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let p = 0; p + 46 <= cd.length && dv.getUint32(p, true) === 0x02014b50; ) {
    const method = dv.getUint16(p + 10, true);
    let csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    let offset = dv.getUint32(p + 42, true);
    const name = td.decode(cd.subarray(p + 46, p + 46 + nl));
    for (let x = p + 46 + nl; x + 4 <= p + 46 + nl + xl; ) {
      const id = dv.getUint16(x, true), len = dv.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (size === 0xffffffff) (size = Number(dv.getBigUint64(q, true))), (q += 8);
        if (csize === 0xffffffff) (csize = Number(dv.getBigUint64(q, true))), (q += 8);
        if (offset === 0xffffffff) offset = Number(dv.getBigUint64(q, true));
      }
      x += 4 + len;
    }
    out.push({ name, method, csize, size, offset });
    p += 46 + nl + xl + cl;
  }
  return out;
}

/** G-code entries of a .gcode.3mf: Metadata/plate_N.gcode by plate number, or any .gcode file. */
export function gcodeEntries(entries: ZipEntry[]): { plate: number; entry: ZipEntry }[] {
  const plates = entries
    .map((e) => ({ m: /^Metadata\/plate_(\d+)\.gcode$/i.exec(e.name), e }))
    .filter((x) => x.m)
    .map((x) => ({ plate: parseInt(x.m![1], 10), entry: x.e }))
    .sort((a, b) => a.plate - b.plate);
  if (plates.length) return plates;
  return entries.filter((e) => /\.gcode$/i.test(e.name)).map((entry, i) => ({ plate: i + 1, entry }));
}

export type FileKind = 'gcode' | '3mf' | 'bgcode';

export async function fileKind(file: Blob & { name?: string }): Promise<FileKind> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x47 && head[1] === 0x43 && head[2] === 0x44 && head[3] === 0x45) return 'bgcode';
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return '3mf';
  return 'gcode';
}

export interface ParseOptions {
  /** Plate number in a .gcode.3mf (first plate when absent). */
  plate?: number;
  onProgress?: (fraction: number) => void;
}

export interface ParsedFile extends GcodeResult {
  format: FileKind;
  plates: number[];
  plate: number | null;
  bytes: number;
}

async function streamText(stream: ReadableStream<Uint8Array>, parser: GcodeParser, total: number, onProgress?: (f: number) => void) {
  const reader = stream.getReader();
  const td = new TextDecoder();
  let done = 0, last = 0;
  for (;;) {
    const r = await reader.read();
    if (r.done) break;
    done += r.value.length;
    parser.push(td.decode(r.value, { stream: true }));
    if (onProgress && done - last > 4 << 20) {
      last = done;
      onProgress(Math.min(0.99, done / total));
    }
  }
  parser.push(td.decode());
}

/** Reads a .gcode, .gcode.3mf or .bgcode file (a File or Blob) into a toolpath. */
export async function parseGcodeFile(file: Blob & { name?: string }, opts: ParseOptions = {}): Promise<ParsedFile> {
  const format = await fileKind(file);
  const parser = new GcodeParser();
  let plates: number[] = [], plate: number | null = null, bytes = file.size;
  if (format === 'gcode') await streamText(file.stream() as ReadableStream<Uint8Array>, parser, file.size, opts.onProgress);
  else if (format === 'bgcode') {
    const buf = new Uint8Array(await file.arrayBuffer());
    readBgcode(buf, (t) => parser.push(t), (t) => parser.pushMeta(t), (p) => opts.onProgress?.(Math.min(0.99, p / buf.length)));
  } else {
    const list = gcodeEntries(await zipEntries(file));
    if (!list.length) throw new GcodeFileError('no_gcode_in_3mf');
    plates = list.map((x) => x.plate);
    const pick = list.find((x) => x.plate === opts.plate) ?? list[0];
    plate = pick.plate;
    const e = pick.entry;
    bytes = e.size;
    const head = new DataView(await file.slice(e.offset, e.offset + 30).arrayBuffer());
    if (head.getUint32(0, true) !== 0x04034b50) throw new GcodeFileError('zip_bad');
    const start = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    const body = file.slice(start, start + e.csize);
    if (e.method === 0) await streamText(body.stream() as ReadableStream<Uint8Array>, parser, e.size, opts.onProgress);
    else if (e.method === 8) {
      const td = new TextDecoder();
      let done = 0, last = 0;
      const inf = new Inflate((chunk) => {
        done += chunk.length;
        parser.push(td.decode(chunk, { stream: true }));
        if (opts.onProgress && done - last > 4 << 20) {
          last = done;
          opts.onProgress(Math.min(0.99, done / Math.max(1, e.size)));
        }
      });
      const reader = (body.stream() as ReadableStream<Uint8Array>).getReader();
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        inf.push(r.value, false);
      }
      inf.push(new Uint8Array(0), true);
      parser.push(td.decode());
    } else throw new GcodeFileError('zip_method');
  }
  const res = parser.finish();
  opts.onProgress?.(1);
  return { ...res, format, plates, plate, bytes };
}
