// Colour split: a textured or vertex-coloured model becomes N filament colours, painted per triangle and per
// sub-triangle the way PrusaSlicer, Bambu Studio and OrcaSlicer store multi-material painting in a 3MF.
// Pure TypeScript: the browser tool (src/client/tools/colorsplit.ts) and the Node test (scripts/test-colorsplit.ts)
// share it. The 3MF encoding is the one of gpu/paint3mf.py, plus sub-triangles:
//   - `paint_color` (Bambu Studio, OrcaSlicer) and `slic3rpe:mmu_segmentation` (PrusaSlicer) on every triangle hold
//     the TriangleSelector bitstream of the slicers (TriangleSelector::serialize / deserialize, PrusaSlicer 2.9 and
//     Bambu Studio sources): nibbles written as hex digits, last digit first. A leaf is `xxyy` with yy = 0 and
//     xx = state (1 = filament 1, 2 = filament 2), or xx = 0b11 followed by a nibble with state - 3. A split node is
//     yy = number of split sides (3 here: four children, special side 0), then its children in reverse order.
//   - children of a 3-side split of (v0, v1, v2), as TriangleSelector::perform_split makes them:
//     c0 = (v0, m01, m20), c1 = (m01, v1, m12), c2 = (m12, v2, m20), c3 = (m01, m12, m20).
//   - the slicers flip every triangle of a volume whose signed volume is negative, which would mirror the
//     sub-triangles: `place()` turns the mesh outward first.
//   - base materials with one colour per filament, so plain 3MF viewers show the colours too.
import { strToU8, Zip, ZipDeflate } from 'fflate';

export type Wrap = 'repeat' | 'clamp' | 'mirror';

/** RGBA8 picture, sRGB, row 0 at the top. */
export interface TexImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface PartTexture {
  image: TexImage;
  /** true: v = 0 is the bottom row of the picture (OBJ/MTL); false: the top row (glTF). */
  flipY: boolean;
  wrapS: Wrap;
  wrapT: Wrap;
  /** 3 × 3 UV transform, column-major (three.js Matrix3.elements), or none. */
  uvMatrix?: ArrayLike<number> | null;
}

/** One coloured piece of the model: a mesh, or one material group of a mesh. */
export interface ColorPart {
  positions: Float32Array;
  /** Three per triangle; none = consecutive vertices. */
  indices?: Uint32Array | null;
  uvs?: Float32Array | null;
  /** Linear RGB(A) per vertex. */
  colors?: Float32Array | null;
  colorSize?: number;
  /** Linear RGB multiplier (the material colour); white when absent. */
  factor?: [number, number, number];
  texture?: PartTexture | null;
}

export interface ColorModel {
  parts: ColorPart[];
  /** Welded positions (file units). */
  vertices: Float32Array;
  tris: Uint32Array;
  /** Part of each triangle, and the three source vertices in that part. */
  part: Uint32Array;
  corner: Uint32Array;
  /** Degenerate triangles dropped while welding. */
  dropped: number;
}

export type RGB = [number, number, number];

// ---------------------------------------------------------------- colours
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
export const srgbToLinear = (v8: number) => LIN[v8];
export function linearToSrgb8(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 1) return 255;
  return Math.round((x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255);
}

/** CIE L*a*b* (D65) of an sRGB colour, 0–255 channels. */
export function srgbToLab(r: number, g: number, b: number): RGB {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047;
  const y = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  const z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export const hex = (c: ArrayLike<number>) => '#' + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
export function parseHex(h: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  const n = m ? parseInt(m[1], 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------- mesh
/**
 * Joins every part into one mesh: vertices closer than a millionth of the model's size are shared (UV and colour
 * seams duplicate vertices, sometimes with rounding noise), degenerate triangles are dropped.
 */
export function prepare(parts: ColorPart[]): ColorModel {
  let total = 0, bound = 0;
  const seenArrays = new Set<Float32Array>();
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    total += (p.indices ? p.indices.length : p.positions.length / 3) / 3;
    if (!seenArrays.has(p.positions)) {
      seenArrays.add(p.positions);
      bound += p.positions.length / 3;
      const v = p.positions;
      for (let i = 0; i < v.length; i += 3)
        for (let r = 0; r < 3; r++) {
          if (v[i + r] < lo[r]) lo[r] = v[i + r];
          if (v[i + r] > hi[r]) hi[r] = v[i + r];
        }
    }
  }
  total = Math.floor(total);
  const step = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), 1e-12) * 1e-6;
  let cap = 16;
  while (cap < bound * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const verts = new Float32Array(Math.min(bound, total * 3) * 3);
  const keys = new Int32Array(verts.length);
  let nv = 0;
  const tris = new Uint32Array(total * 3), part = new Uint32Array(total), corner = new Uint32Array(total * 3);
  let nt = 0, dropped = 0;
  const id = [0, 0, 0];
  parts.forEach((p, pi) => {
    const pos = p.positions;
    const n = p.indices ? p.indices.length / 3 : pos.length / 9;
    const vertexOf = (src: number) => {
      const x = Math.round((pos[src * 3] - lo[0]) / step), y = Math.round((pos[src * 3 + 1] - lo[1]) / step), z = Math.round((pos[src * 3 + 2] - lo[2]) / step);
      let slot = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y ^ (y >>> 15), 0x85ebca77) ^ Math.imul(z ^ (z >>> 13), 0xc2b2ae3d)) & (cap - 1);
      for (;;) {
        const e = table[slot];
        if (e === -1) {
          table[slot] = nv;
          keys[nv * 3] = x;
          keys[nv * 3 + 1] = y;
          keys[nv * 3 + 2] = z;
          verts[nv * 3] = pos[src * 3] + 0;
          verts[nv * 3 + 1] = pos[src * 3 + 1] + 0;
          verts[nv * 3 + 2] = pos[src * 3 + 2] + 0;
          return nv++;
        }
        if (keys[e * 3] === x && keys[e * 3 + 1] === y && keys[e * 3 + 2] === z) return e;
        slot = (slot + 1) & (cap - 1);
      }
    };
    for (let t = 0; t < n; t++) {
      const s0 = p.indices ? p.indices[t * 3] : t * 3, s1 = p.indices ? p.indices[t * 3 + 1] : t * 3 + 1, s2 = p.indices ? p.indices[t * 3 + 2] : t * 3 + 2;
      id[0] = vertexOf(s0);
      id[1] = vertexOf(s1);
      id[2] = vertexOf(s2);
      if (id[0] === id[1] || id[1] === id[2] || id[0] === id[2]) {
        dropped++;
        continue;
      }
      tris[nt * 3] = id[0];
      tris[nt * 3 + 1] = id[1];
      tris[nt * 3 + 2] = id[2];
      corner[nt * 3] = s0;
      corner[nt * 3 + 1] = s1;
      corner[nt * 3 + 2] = s2;
      part[nt++] = pi;
    }
  });
  return { parts, vertices: verts.slice(0, nv * 3), tris: tris.slice(0, nt * 3), part: part.slice(0, nt), corner: corner.slice(0, nt * 3), dropped };
}

/** Largest side of the model's bounding box, in file units, with Y or Z up. */
export function modelSize(model: ColorModel): RGB {
  const v = model.vertices, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3)
    for (let r = 0; r < 3; r++) {
      if (v[i + r] < lo[r]) lo[r] = v[i + r];
      if (v[i + r] > hi[r]) hi[r] = v[i + r];
    }
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}

export interface Placement {
  /** File units → millimetres. */
  scale: number;
  /** 'y': the file is Y-up (glTF), turned Z-up for the printer. */
  up: 'y' | 'z';
}

/** The mesh at print size, centred on the bed, turned outward, with its edges checked. */
export interface Placed {
  vertices: Float32Array;
  tris: Uint32Array;
  corner: Uint32Array;
  part: Uint32Array;
  area: Float32Array;
  longest: Float32Array;
  /** Triangle across each edge (edge k = corner k → corner k + 1), -1 at a hole or a non-manifold edge. */
  adj: Int32Array;
  size: RGB;
  volume: number;
  openEdges: number;
  nonManifoldEdges: number;
  flipped: boolean;
}

export function place(model: ColorModel, pl: Placement): Placed {
  const src = model.vertices, n = src.length / 3, v = new Float32Array(src.length);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
    const p = pl.up === 'y' ? [x, -z, y] : [x, y, z];
    for (let r = 0; r < 3; r++) {
      const c = p[r] * pl.scale;
      v[i * 3 + r] = c;
      if (c < lo[r]) lo[r] = c;
      if (c > hi[r]) hi[r] = c;
    }
  }
  const off = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]];
  for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) v[i * 3 + r] = Math.fround(v[i * 3 + r] - off[r]) + 0;
  const tris = model.tris.slice(), corner = model.corner.slice(), nt = tris.length / 3;
  // Signed volume as the slicers compute it, on the written coordinates (rounded like the XML).
  const q = (x: number) => Math.round(x * 1e4) / 1e4;
  let vol = 0;
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ax = q(v[a]), ay = q(v[a + 1]), az = q(v[a + 2]), bx = q(v[b]), by = q(v[b + 1]), bz = q(v[b + 2]), cx = q(v[c]), cy = q(v[c + 1]), cz = q(v[c + 2]);
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  vol /= 6;
  const flipped = vol < 0;
  if (flipped)
    for (let t = 0; t < nt; t++) {
      let s = tris[t * 3 + 1];
      tris[t * 3 + 1] = tris[t * 3 + 2];
      tris[t * 3 + 2] = s;
      s = corner[t * 3 + 1];
      corner[t * 3 + 1] = corner[t * 3 + 2];
      corner[t * 3 + 2] = s;
    }
  const area = new Float32Array(nt), longest = new Float32Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2];
    const wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    area[t] = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    const ex = v[c] - v[b], ey = v[c + 1] - v[b + 1], ez = v[c + 2] - v[b + 2];
    longest[t] = Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, wx * wx + wy * wy + wz * wz, ex * ex + ey * ey + ez * ez));
  }
  // Edges: a map from the vertex pair to the first triangle edge that used it.
  const adj = new Int32Array(nt * 3).fill(-1);
  const edges = new Map<number, number>();
  let nonManifold = 0;
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = tris[t * 3 + k], b = tris[t * 3 + ((k + 1) % 3)];
      const key = a < b ? a * n + b : b * n + a;
      const e = edges.get(key);
      if (e === undefined) edges.set(key, t * 3 + k);
      else if (e >= 0) {
        adj[e] = t;
        adj[t * 3 + k] = Math.floor(e / 3);
        edges.set(key, -1);
      } else {
        if (e === -1) nonManifold++;
        edges.set(key, -2);
      }
    }
  let open = 0;
  for (const e of edges.values()) if (e >= 0) open++;
  return {
    vertices: v, tris, corner, part: model.part, area, longest, adj,
    size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
    volume: Math.abs(vol), openEdges: open, nonManifoldEdges: nonManifold, flipped,
  };
}

// ---------------------------------------------------------------- sub-triangles
export const MAX_DEPTH = 6;
/** Barycentric corners of every sub-triangle at each depth, 9 numbers each, in the slicers' child order. */
const TPL: Float32Array[] = [new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])];
for (let d = 1; d <= MAX_DEPTH; d++) {
  const prev = TPL[d - 1], np = prev.length / 9, out = new Float32Array(np * 36);
  for (let i = 0; i < np; i++) {
    const P = (k: number) => [prev[i * 9 + k * 3], prev[i * 9 + k * 3 + 1], prev[i * 9 + k * 3 + 2]];
    const v0 = P(0), v1 = P(1), v2 = P(2);
    const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const m01 = mid(v0, v1), m12 = mid(v1, v2), m20 = mid(v2, v0);
    [[v0, m01, m20], [m01, v1, m12], [m12, v2, m20], [m01, m12, m20]].forEach((tri, c) => {
      tri.forEach((p, k) => out.set(p, (i * 4 + c) * 9 + k * 3));
    });
  }
  TPL.push(out);
}
/** Barycentric corners of sub-triangle `i` at depth `d` (9 numbers). */
export const subTriangle = (d: number, i: number) => TPL[d].subarray(i * 9, i * 9 + 9);

/** Neighbours of each sub-triangle inside its triangle at depth d (3 per leaf, -1 at the triangle's border). */
const NEIGH: Int32Array[] = [];
function neighbours(d: number): Int32Array {
  if (NEIGH[d]) return NEIGH[d];
  const N = 1 << d, count = 4 ** d, tpl = TPL[d];
  const key = (i: number, j: number, up: number) => (i * (N + 1) + j) * 2 + up;
  const at = new Map<number, number>();
  const cell: number[][] = [];
  for (let l = 0; l < count; l++) {
    const b1 = (tpl[l * 9 + 1] + tpl[l * 9 + 4] + tpl[l * 9 + 7]) / 3, b2 = (tpl[l * 9 + 2] + tpl[l * 9 + 5] + tpl[l * 9 + 8]) / 3;
    const u = b1 * N, v = b2 * N, i = Math.floor(u), j = Math.floor(v);
    const up = u - i + (v - j) < 1 ? 1 : 0;
    at.set(key(i, j, up), l);
    cell.push([i, j, up]);
  }
  const out = new Int32Array(count * 3).fill(-1);
  for (let l = 0; l < count; l++) {
    const [i, j, up] = cell[l];
    const nb = up ? [[i, j, 0], [i - 1, j, 0], [i, j - 1, 0]] : [[i, j, 1], [i + 1, j, 1], [i, j + 1, 1]];
    nb.forEach(([a, b, c], k) => {
      const x = a >= 0 && b >= 0 ? at.get(key(a, b, c)) : undefined;
      if (x !== undefined) out[l * 3 + k] = x;
    });
  }
  return (NEIGH[d] = out);
}

// ---------------------------------------------------------------- sampling
export interface SampleOptions {
  /** Paint detail in mm: sub-triangles stop at this size; 0 = whole triangles. */
  cellMm: number;
  maxDepth?: number;
  /** Budget of sub-triangles for the whole model. */
  maxLeaves?: number;
  /** Sub-triangle edge, in texels, below which the texture has nothing more to tell. */
  texelsPerLeaf?: number;
}

/** Colour of every sub-triangle (leaf), triangle by triangle. */
export interface Samples {
  depth: Uint8Array;
  start: Uint32Array;
  rgb: Uint8Array;
  area: Float32Array;
  leaves: number;
  /** Highest depth used (after the budget). */
  cap: number;
}

const wrapIndex = (i: number, n: number, w: Wrap) => {
  if (w === 'clamp') return i < 0 ? 0 : i >= n ? n - 1 : i;
  if (w === 'mirror') {
    const m = ((i % (2 * n)) + 2 * n) % (2 * n);
    return m < n ? m : 2 * n - 1 - m;
  }
  return ((i % n) + n) % n;
};

export function sample(placed: Placed, parts: ColorPart[], opts: SampleOptions): Samples {
  const nt = placed.tris.length / 3, maxD = Math.min(opts.maxDepth ?? 5, MAX_DEPTH), budget = opts.maxLeaves ?? 2_500_000, tpl = opts.texelsPerLeaf ?? 2;
  const depth = new Uint8Array(nt);
  const uvAt = (p: ColorPart, s: number, out: number[]) => {
    let u = p.uvs![s * 2], v = p.uvs![s * 2 + 1];
    const m = p.texture?.uvMatrix;
    if (m) {
      const x = m[0] * u + m[3] * v + m[6];
      v = m[1] * u + m[4] * v + m[7];
      u = x;
    }
    out[0] = u;
    out[1] = v;
  };
  const uv = [[0, 0], [0, 0], [0, 0]];
  const hist = new Float64Array(MAX_DEPTH + 1);
  for (let t = 0; t < nt; t++) {
    let d = 0;
    if (opts.cellMm > 0) {
      const p = parts[placed.part[t]];
      const dMm = placed.longest[t] > opts.cellMm ? Math.ceil(Math.log2(placed.longest[t] / opts.cellMm)) : 0;
      let dCol = 0;
      if (p.texture && p.uvs) {
        for (let k = 0; k < 3; k++) uvAt(p, placed.corner[t * 3 + k], uv[k]);
        const W = p.texture.image.width, H = p.texture.image.height;
        let L = 0;
        for (let k = 0; k < 3; k++) {
          const a = uv[k], b = uv[(k + 1) % 3];
          L = Math.max(L, Math.hypot((b[0] - a[0]) * W, (b[1] - a[1]) * H));
        }
        dCol = L > tpl ? Math.ceil(Math.log2(L / tpl)) : 0;
      }
      if (p.colors) {
        const cs = p.colorSize ?? 3;
        let diff = 0;
        for (let k = 0; k < 3; k++)
          for (let r = 0; r < 3; r++) diff = Math.max(diff, Math.abs(p.colors[placed.corner[t * 3 + k] * cs + r] - p.colors[placed.corner[t * 3 + ((k + 1) % 3)] * cs + r]));
        if (diff > 0.02) dCol = Math.max(dCol, 3);
      }
      d = Math.min(dMm, dCol, maxD);
    }
    depth[t] = d;
    hist[d]++;
  }
  // Keep within the budget: lower the deepest level until the leaves fit.
  let cap = maxD;
  const leavesAt = (c: number) => hist.reduce((s, h, d) => s + h * 4 ** Math.min(d, c), 0);
  while (cap > 0 && leavesAt(cap) > budget) cap--;
  const start = new Uint32Array(nt);
  let leaves = 0;
  for (let t = 0; t < nt; t++) {
    if (depth[t] > cap) depth[t] = cap;
    start[t] = leaves;
    leaves += 4 ** depth[t];
  }
  const rgb = new Uint8Array(leaves * 3), area = new Float32Array(leaves);
  const col = [0, 0, 0], acc = [0, 0, 0];
  const c3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < nt; t++) {
    const p = parts[placed.part[t]], d = depth[t], count = 4 ** d, base = start[t];
    const tex = p.texture && p.uvs ? p.texture : null;
    if (tex) for (let k = 0; k < 3; k++) uvAt(p, placed.corner[t * 3 + k], uv[k]);
    const cs = p.colorSize ?? 3;
    if (p.colors) for (let k = 0; k < 3; k++) for (let r = 0; r < 3; r++) c3[k][r] = p.colors[placed.corner[t * 3 + k] * cs + r];
    const f = p.factor ?? [1, 1, 1];
    const leafArea = placed.area[t] / count;
    const T = TPL[d];
    for (let l = 0; l < count; l++) {
      acc[0] = acc[1] = acc[2] = 0;
      const o = l * 9;
      const g0 = (T[o] + T[o + 3] + T[o + 6]) / 3, g1 = (T[o + 1] + T[o + 4] + T[o + 7]) / 3, g2 = (T[o + 2] + T[o + 5] + T[o + 8]) / 3;
      // Four samples: the centre, and halfway from the centre to each corner.
      for (let s = 0; s < 4; s++) {
        const b0 = s === 0 ? g0 : (g0 + T[o + (s - 1) * 3]) / 2, b1 = s === 0 ? g1 : (g1 + T[o + (s - 1) * 3 + 1]) / 2, b2 = s === 0 ? g2 : (g2 + T[o + (s - 1) * 3 + 2]) / 2;
        col[0] = col[1] = col[2] = 1;
        if (tex) texel(tex, b0 * uv[0][0] + b1 * uv[1][0] + b2 * uv[2][0], b0 * uv[0][1] + b1 * uv[1][1] + b2 * uv[2][1], col);
        if (p.colors) for (let r = 0; r < 3; r++) col[r] *= b0 * c3[0][r] + b1 * c3[1][r] + b2 * c3[2][r];
        for (let r = 0; r < 3; r++) acc[r] += col[r] * f[r];
      }
      const li = base + l;
      rgb[li * 3] = linearToSrgb8(acc[0] / 4);
      rgb[li * 3 + 1] = linearToSrgb8(acc[1] / 4);
      rgb[li * 3 + 2] = linearToSrgb8(acc[2] / 4);
      area[li] = leafArea;
    }
  }
  return { depth, start, rgb, area, leaves, cap };
}

/** Bilinear texture lookup in linear RGB, multiplied into `out`. */
function texel(tex: PartTexture, u: number, v: number, out: number[]) {
  const { width: W, height: H, data } = tex.image;
  const x = u * W - 0.5, y = (tex.flipY ? 1 - v : v) * H - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const xa = wrapIndex(x0, W, tex.wrapS), xb = wrapIndex(x0 + 1, W, tex.wrapS), ya = wrapIndex(y0, H, tex.wrapT), yb = wrapIndex(y0 + 1, H, tex.wrapT);
  const p00 = (ya * W + xa) * 4, p10 = (ya * W + xb) * 4, p01 = (yb * W + xa) * 4, p11 = (yb * W + xb) * 4;
  for (let r = 0; r < 3; r++) {
    const top = LIN[data[p00 + r]] * (1 - fx) + LIN[data[p10 + r]] * fx, bottom = LIN[data[p01 + r]] * (1 - fx) + LIN[data[p11 + r]] * fx;
    out[r] *= top * (1 - fy) + bottom * fy;
  }
}

// ---------------------------------------------------------------- quantisation
export interface Quantized {
  labels: Uint8Array;
  palette: RGB[];
  /** Painted surface per colour, mm². */
  areas: number[];
}

/** Distinct colours after 5-bit binning (to warn about models without colour). */
export function distinctColors(rgb: Uint8Array): number {
  const seen = new Uint8Array(32768);
  let n = 0;
  for (let i = 0; i < rgb.length; i += 3) {
    const b = ((rgb[i] >> 3) << 10) | ((rgb[i + 1] >> 3) << 5) | (rgb[i + 2] >> 3);
    if (!seen[b]) {
      seen[b] = 1;
      n++;
    }
  }
  return n;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * k filament colours: area-weighted k-means in L*a*b* over a 32 768-bin colour histogram (k-means++ starts, best of
 * four seeds), like gpu/paint3mf.py. Palette = mean sRGB colour of each cluster, largest painted area first.
 */
export function quantize(rgb: Uint8Array, weight: Float32Array, k: number): Quantized {
  const NB = 32768, w = new Float64Array(NB), sr = new Float64Array(NB), sg = new Float64Array(NB), sb = new Float64Array(NB);
  const n = rgb.length / 3, binOf = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    binOf[i] = bin;
    const a = weight[i] > 0 ? weight[i] : 1e-9;
    w[bin] += a;
    sr[bin] += a * r;
    sg[bin] += a * g;
    sb[bin] += a * b;
  }
  const bins: number[] = [];
  for (let b = 0; b < NB; b++) if (w[b] > 0) bins.push(b);
  const m = bins.length;
  k = Math.max(1, Math.min(k, m));
  const L = new Float64Array(m * 3), W = new Float64Array(m);
  bins.forEach((b, i) => {
    const lab = srgbToLab(Math.round(sr[b] / w[b]), Math.round(sg[b] / w[b]), Math.round(sb[b] / w[b]));
    L.set(lab, i * 3);
    W[i] = w[b];
  });
  const d2 = (i: number, c: Float64Array, j: number) => {
    const x = L[i * 3] - c[j * 3], y = L[i * 3 + 1] - c[j * 3 + 1], z = L[i * 3 + 2] - c[j * 3 + 2];
    return x * x + y * y + z * z;
  };
  let best: { cost: number; assign: Int32Array } | null = null;
  for (const seed of [7, 11, 13, 17]) {
    const rnd = mulberry32(seed), C = new Float64Array(k * 3), D = new Float64Array(m);
    const pick = (prob: Float64Array) => {
      let s = 0;
      for (let i = 0; i < m; i++) s += prob[i];
      let x = rnd() * s;
      for (let i = 0; i < m; i++) if ((x -= prob[i]) <= 0) return i;
      return m - 1;
    };
    const first = pick(W);
    C.set(L.subarray(first * 3, first * 3 + 3), 0);
    for (let j = 1; j < k; j++) {
      for (let i = 0; i < m; i++) {
        let dm = Infinity;
        for (let c = 0; c < j; c++) dm = Math.min(dm, d2(i, C, c));
        D[i] = W[i] * dm;
      }
      const i = D.some((x) => x > 0) ? pick(D) : Math.floor(rnd() * m);
      C.set(L.subarray(i * 3, i * 3 + 3), j * 3);
    }
    const assign = new Int32Array(m);
    let cost = 0;
    for (let it = 0; it < 60; it++) {
      cost = 0;
      for (let i = 0; i < m; i++) {
        let bj = 0, bd = Infinity;
        for (let j = 0; j < k; j++) {
          const x = d2(i, C, j);
          if (x < bd) {
            bd = x;
            bj = j;
          }
        }
        assign[i] = bj;
        cost += W[i] * bd;
      }
      const S = new Float64Array(k * 3), SW = new Float64Array(k);
      for (let i = 0; i < m; i++) {
        const j = assign[i];
        SW[j] += W[i];
        for (let r = 0; r < 3; r++) S[j * 3 + r] += W[i] * L[i * 3 + r];
      }
      let moved = 0;
      for (let j = 0; j < k; j++) {
        if (SW[j] > 0) {
          for (let r = 0; r < 3; r++) {
            const nv = S[j * 3 + r] / SW[j];
            moved = Math.max(moved, Math.abs(nv - C[j * 3 + r]));
            C[j * 3 + r] = nv;
          }
        } else {
          // Empty cluster: restart it on the colour that is worst served.
          let fi = 0, fd = -1;
          for (let i = 0; i < m; i++) {
            const x = W[i] * d2(i, C, assign[i]);
            if (x > fd) {
              fd = x;
              fi = i;
            }
          }
          C.set(L.subarray(fi * 3, fi * 3 + 3), j * 3);
          moved = Infinity;
        }
      }
      if (moved < 0.01) break;
    }
    if (!best || cost < best.cost) best = { cost, assign: assign.slice() };
  }
  // Palette from the clusters, largest area first.
  const binLabel = new Int16Array(NB).fill(-1);
  bins.forEach((b, i) => (binLabel[b] = best!.assign[i]));
  const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
  bins.forEach((b) => {
    const s = sum[binLabel[b]];
    s[0] += sr[b];
    s[1] += sg[b];
    s[2] += sb[b];
    s[3] += w[b];
  });
  const order = sum.map((s, j) => j).filter((j) => sum[j][3] > 0).sort((a, b) => sum[b][3] - sum[a][3]);
  const remap = new Int16Array(k).fill(0);
  order.forEach((j, r) => (remap[j] = r));
  const labels = new Uint8Array(n);
  for (let i = 0; i < n; i++) labels[i] = remap[binLabel[binOf[i]]];
  const palette = order.map((j) => sum[j].slice(0, 3).map((x) => Math.round(x / sum[j][3])) as RGB);
  return { labels, palette, areas: areasOf(labels, weight, palette.length) };
}

export function areasOf(labels: Uint8Array, weight: Float32Array, k: number): number[] {
  const a = new Array(k).fill(0);
  for (let i = 0; i < labels.length; i++) a[labels[i]] += weight[i];
  return a;
}

/** Colour `from` joins colour `into`; the colours after `from` move up one place. */
export function mergeColors(q: Quantized, from: number, into: number, weight: Float32Array): Quantized {
  if (from === into || from < 0 || into < 0 || from >= q.palette.length || into >= q.palette.length) return q;
  const labels = q.labels.slice();
  for (let i = 0; i < labels.length; i++) {
    let l = labels[i];
    if (l === from) l = into;
    labels[i] = l > from ? l - 1 : l;
  }
  const palette = q.palette.filter((_, i) => i !== from);
  return { labels, palette, areas: areasOf(labels, weight, palette.length) };
}

/**
 * Removes specks: inside each split triangle, a sub-triangle takes the colour that two of its three neighbours share;
 * then a whole one-colour triangle does the same with its neighbouring triangles (as gpu/paint3mf.py does).
 */
export function despeckle(placed: Placed, s: Samples, labels: Uint8Array, k: number): Uint8Array {
  const out = labels.slice(), nt = s.depth.length;
  const votes = new Int32Array(k);
  for (let t = 0; t < nt; t++) {
    const d = s.depth[t];
    if (!d) continue;
    const nb = neighbours(d), count = 4 ** d, base = s.start[t];
    for (let round = 0; round < 2; round++) {
      const cur = out.slice(base, base + count);
      for (let l = 0; l < count; l++) {
        const own = cur[l];
        let other = -1, same = 0, agree = 0;
        for (let e = 0; e < 3; e++) {
          const x = nb[l * 3 + e];
          if (x < 0) continue;
          const c = cur[x];
          if (c === own) same++;
          else if (other === -1 || other === c) {
            other = c;
            agree++;
          }
        }
        if (same < 1 && agree >= 2) out[base + l] = other;
      }
    }
  }
  // Whole triangles.
  const dom = new Int16Array(nt), uniform = new Uint8Array(nt);
  const domOf = (t: number) => {
    const count = 4 ** s.depth[t], base = s.start[t];
    votes.fill(0);
    for (let l = 0; l < count; l++) votes[out[base + l]]++;
    let b = 0;
    for (let j = 1; j < k; j++) if (votes[j] > votes[b]) b = j;
    dom[t] = b;
    uniform[t] = votes[b] === count ? 1 : 0;
  };
  for (let t = 0; t < nt; t++) domOf(t);
  for (let round = 0; round < 3; round++) {
    const cur = dom.slice();
    let changed = 0;
    for (let t = 0; t < nt; t++) {
      if (!uniform[t]) continue;
      votes.fill(0);
      for (let e = 0; e < 3; e++) {
        const x = placed.adj[t * 3 + e];
        if (x >= 0) votes[cur[x]]++;
      }
      let b = 0;
      for (let j = 1; j < k; j++) if (votes[j] > votes[b]) b = j;
      if (votes[b] >= 2 && votes[cur[t]] < 2 && b !== cur[t]) {
        dom[t] = b;
        out.fill(b, s.start[t], s.start[t] + 4 ** s.depth[t]);
        changed++;
      }
    }
    if (!changed) break;
  }
  return out;
}

// ---------------------------------------------------------------- slicer painting
const HEXD = '0123456789ABCDEF';
const LEAF_CODES: string[] = [];
/** Painting code of a whole triangle with filament `n` (1-based), as in gpu/paint3mf.py. */
export function paintCode(n: number): string {
  return (LEAF_CODES[n] ??= n < 3 ? HEXD[n << 2] : HEXD[n - 3] + 'C');
}

/** Painting string of one triangle from its leaves (depth `d`, labels 0-based): identical siblings are joined. */
export function encodeTriangle(labels: Uint8Array, start: number, d: number): string {
  const count = 4 ** d;
  let uniform = true;
  for (let i = 1; i < count && uniform; i++) if (labels[start + i] !== labels[start]) uniform = false;
  if (uniform) return paintCode(labels[start] + 1);
  const nib: number[] = [];
  const enc = (off: number, n: number) => {
    let same = true;
    for (let i = 1; i < n && same; i++) if (labels[off + i] !== labels[off]) same = false;
    if (same) {
      const st = labels[off] + 1;
      if (st < 3) nib.push(st << 2);
      else nib.push(0b1100, st - 3);
      return;
    }
    nib.push(0b0011); // three split sides, special side 0
    const q = n / 4;
    for (let c = 3; c >= 0; c--) enc(off + c * q, q); // children in reverse order
  };
  enc(start, count);
  let s = '';
  for (let i = nib.length - 1; i >= 0; i--) s += HEXD[nib[i]];
  return s;
}

export interface PaintNode {
  /** Child indices from the triangle down to this node. */
  path: number[];
  /** Filament, 1-based (0 = not painted). */
  state: number;
}

/** Reads a painting string back (the slicers' deserialize), for the tests. */
export function decodeTriangle(code: string): PaintNode[] {
  const nib: number[] = [];
  for (let i = code.length - 1; i >= 0; i--) {
    const v = HEXD.indexOf(code[i].toUpperCase());
    if (v < 0) throw new Error('bad paint digit ' + code[i]);
    nib.push(v);
  }
  let p = 0;
  const next = () => {
    if (p >= nib.length) throw new Error('paint string too short');
    return nib[p++];
  };
  const out: PaintNode[] = [];
  const read = (path: number[]) => {
    const c = next(), split = c & 0b11;
    if (split) {
      if (split !== 3) throw new Error('only 3-side splits are written');
      const kids: number[][] = [];
      for (let ch = 3; ch >= 0; ch--) kids.push([...path, ch]);
      for (const kp of kids) read(kp);
      return;
    }
    out.push({ path, state: (c & 0b1100) === 0b1100 ? next() + 3 : c >> 2 });
  };
  read([]);
  if (p !== nib.length) throw new Error('trailing paint digits');
  return out;
}

/** Barycentric corners of a node given by its child path. */
export function nodeCorners(path: number[]): Float32Array {
  let idx = 0;
  for (const c of path) idx = idx * 4 + c;
  return subTriangle(path.length, idx);
}

export interface Painting {
  codes: string[];
  /** Filament with the largest share of each triangle (0-based), for the base material. */
  dominant: Uint8Array;
  /** Painted areas after joining identical siblings. */
  nodes: number;
}

/** Painted areas of one triangle once identical siblings are joined. */
function countNodes(labels: Uint8Array, off: number, n: number): number {
  for (let i = 1; i < n; i++)
    if (labels[off + i] !== labels[off]) {
      const q = n / 4;
      return countNodes(labels, off, q) + countNodes(labels, off + q, q) + countNodes(labels, off + 2 * q, q) + countNodes(labels, off + 3 * q, q);
    }
  return 1;
}

export function paint(s: Samples, labels: Uint8Array, k: number): Painting {
  const nt = s.depth.length, codes: string[] = new Array(nt), dominant = new Uint8Array(nt), votes = new Int32Array(k);
  let nodes = 0;
  for (let t = 0; t < nt; t++) {
    const d = s.depth[t], base = s.start[t], count = 4 ** d;
    const c = encodeTriangle(labels, base, d);
    codes[t] = c;
    if (c.length <= 2) {
      dominant[t] = labels[base];
      nodes++;
    } else {
      votes.fill(0);
      for (let l = 0; l < count; l++) votes[labels[base + l]]++;
      let b = 0;
      for (let j = 1; j < k; j++) if (votes[j] > votes[b]) b = j;
      dominant[t] = b;
      nodes += countNodes(labels, base, count);
    }
  }
  return { codes, dominant, nodes };
}

/** Preview triangles: one per painted area (or per triangle above `maxTris`), with its colour index. */
export function previewSoup(placed: Placed, s: Samples, labels: Uint8Array, maxTris = 1_500_000): { soup: Float32Array; label: Uint8Array; exact: boolean } {
  const nt = s.depth.length, v = placed.vertices, tr = placed.tris;
  let total = 0;
  for (let t = 0; t < nt; t++) total += s.depth[t] ? countNodes(labels, s.start[t], 4 ** s.depth[t]) : 1;
  const exact = total <= maxTris;
  const n = exact ? total : nt;
  const soup = new Float32Array(n * 9), label = new Uint8Array(n);
  let o = 0;
  const emit = (t: number, bary: ArrayLike<number>, lab: number) => {
    const a = tr[t * 3] * 3, b = tr[t * 3 + 1] * 3, c = tr[t * 3 + 2] * 3;
    for (let k = 0; k < 3; k++) {
      const b0 = bary[k * 3], b1 = bary[k * 3 + 1], b2 = bary[k * 3 + 2];
      for (let r = 0; r < 3; r++) soup[o * 9 + k * 3 + r] = b0 * v[a + r] + b1 * v[b + r] + b2 * v[c + r];
    }
    label[o++] = lab;
  };
  const whole = TPL[0];
  for (let t = 0; t < nt; t++) {
    const d = s.depth[t], base = s.start[t];
    if (!exact || !d) {
      emit(t, whole, labels[base]);
      continue;
    }
    const walk = (off: number, n: number, level: number, idx: number) => {
      let same = true;
      for (let i = 1; i < n && same; i++) if (labels[off + i] !== labels[off]) same = false;
      if (same) return emit(t, subTriangle(level, idx), labels[off]);
      for (let c = 0; c < 4; c++) walk(off + (c * n) / 4, n / 4, level + 1, idx * 4 + c);
    };
    walk(base, 4 ** d, 0, 0);
  }
  return { soup, label, exact };
}

// ---------------------------------------------------------------- 3MF
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (x: number) => {
  const s = (Math.round(x * 1e4) / 1e4).toString();
  return s === '-0' ? '0' : s;
};

export interface ThreeMfOptions {
  title: string;
  /** PNG shown by file browsers and slicers (Metadata/thumbnail.png). */
  thumbnail?: Uint8Array | null;
}

/** One object, every triangle painted for PrusaSlicer, Bambu Studio and OrcaSlicer, with matching base materials. */
export function write3mf(placed: Placed, painting: Painting, palette: RGB[], opts: ThreeMfOptions): Uint8Array {
  const chunks: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((err, data) => {
    if (err) failed = err;
    else chunks.push(data);
  });
  const small = (name: string, text: string | Uint8Array) => {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    f.push(typeof text === 'string' ? strToU8(text) : text, true);
  };
  const hexes = palette.map(hex);
  small(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
      (opts.thumbnail ? '<Default Extension="png" ContentType="image/png"/>' : '') +
      '</Types>',
  );
  small(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
      (opts.thumbnail ? '<Relationship Target="/Metadata/thumbnail.png" Id="rel1" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail"/>' : '') +
      '</Relationships>',
  );
  if (opts.thumbnail) small('Metadata/thumbnail.png', opts.thumbnail);
  const model = new ZipDeflate('3D/3dmodel.model', { level: 6 });
  zip.add(model);
  const push = (s: string) => model.push(strToU8(s));
  push(
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"' +
      ' xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n' +
      ` <metadata name="Title">${esc(opts.title)}</metadata>\n <metadata name="Application">SplitSTL</metadata>\n` +
      ` <metadata name="Description">${esc('Filaments: ' + hexes.map((h, i) => `${i + 1} ${h}`).join(', '))}</metadata>\n` +
      ' <resources>\n  <basematerials id="1">\n' +
      hexes.map((h, i) => `   <base name="${esc(`Filament ${i + 1} ${h}`)}" displaycolor="${h}FF"/>\n`).join('') +
      '  </basematerials>\n  <object id="2" type="model" pid="1" pindex="0">\n   <mesh>\n    <vertices>\n',
  );
  const v = placed.vertices, nv = v.length / 3, tr = placed.tris, nt = tr.length / 3;
  const BATCH = 20000;
  for (let s = 0; s < nv; s += BATCH) {
    let out = '';
    for (let i = s; i < Math.min(nv, s + BATCH); i++) out += `     <vertex x="${num(v[i * 3])}" y="${num(v[i * 3 + 1])}" z="${num(v[i * 3 + 2])}"/>\n`;
    push(out);
  }
  push('    </vertices>\n    <triangles>\n');
  for (let s = 0; s < nt; s += BATCH) {
    let out = '';
    for (let t = s; t < Math.min(nt, s + BATCH); t++) {
      const c = painting.codes[t];
      out += `     <triangle v1="${tr[t * 3]}" v2="${tr[t * 3 + 1]}" v3="${tr[t * 3 + 2]}" pid="1" p1="${painting.dominant[t]}" paint_color="${c}" slic3rpe:mmu_segmentation="${c}"/>\n`;
    }
    push(out);
  }
  model.push(strToU8('    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build>\n  <item objectid="2"/>\n </build>\n</model>\n'), true);
  zip.end();
  if (failed) throw failed;
  const size = chunks.reduce((n, c) => n + c.length, 0), bytes = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    bytes.set(c, o);
    o += c.length;
  }
  return bytes;
}
