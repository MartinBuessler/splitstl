// Text or logo on the surface of a model: a flat stamp or a label wrapped on the surface, raised (emboss) or cut in
// (engrave). Pure geometry on manifold-3d, shared by the browser worker (src/client/tools/surface-text-worker.ts) and
// the Node tests (scripts/test-surface-text.ts).
//
// A label is a 2D region (mm, y up, centred on the clicked point) placed in the frame of the surface: R (text right),
// U (text up), N (outward normal). The surface under the label is sampled as a height field along N on a grid (the
// topmost front-facing triangle within reach, i.e. what a ray cast down along -N meets first), then:
//   flat:    the region is extruded along N, from just under the lowest surface point to the emboss height above the
//            highest one (engrave: from the engrave depth under the lowest point to just above the highest one);
//   wrapped: the region is refined (interior points), mapped by arc length so letters keep their width on a curved
//            surface, every vertex is projected on the surface along -N, and the shell spans surface - ε to
//            surface + height (engrave: surface - depth to surface + ε), the height measured across the surface.
// Emboss labels are unioned with the model, engrave labels subtracted from it.
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';

export type Vec3 = [number, number, number];
export type Pt = [number, number];
export type Ring = Pt[];

export class SurfaceTextError extends Error {}

/** How far a raised label reaches into the model, and a cutter above the surface, so faces never coincide (mm). */
export const OVERLAP = 0.3;
/** Height or depth is measured across the surface: on slopes it grows along N by 1 / cos θ, at most this much. */
const MAX_SLOPE_GAIN = 2;
/** Arc length steps are capped at this slope (tan ≈ 72°), so a vertical step does not swallow a letter. */
const MAX_STEP_SLOPE = 3;

export interface Placement {
  /** Clicked point on the surface. */
  point: Vec3;
  /** Normal at that point (the face normal is fine: it is averaged over the surface around the point). */
  normal: Vec3;
  /** Degrees, counter-clockwise seen from outside. */
  rotation?: number;
  mode: 'emboss' | 'engrave';
  wrap: boolean;
  /** Emboss height or engrave depth (mm). */
  depth: number;
}

export interface Frame {
  P: Vec3;
  R: Vec3;
  U: Vec3;
  N: Vec3;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
function unit(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (!(l > 1e-12)) throw new SurfaceTextError('bad_normal');
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Text frame at `point`: N the normal, U "up" (world Z laid on the surface, or world Y on a face looking up or down),
 * R = U × N so the text reads the right way seen from outside; then turned by `rotation` degrees around N.
 */
export function labelFrame(point: Vec3, normal: Vec3, rotation = 0): Frame {
  const N = unit(normal);
  const up: Vec3 = Math.abs(N[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
  const k = dot(up, N);
  const U0 = unit([up[0] - k * N[0], up[1] - k * N[1], up[2] - k * N[2]]);
  const R0 = cross(U0, N);
  const a = (rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const R: Vec3 = [c * R0[0] + s * U0[0], c * R0[1] + s * U0[1], c * R0[2] + s * U0[2]];
  const U: Vec3 = [-s * R0[0] + c * U0[0], -s * R0[1] + c * U0[1], -s * R0[2] + c * U0[2]];
  return { P: [point[0], point[1], point[2]], R, U, N };
}

// ---------------------------------------------------------------------------------------------------------------
// The model's surface

/** Indexed triangles of the model, with unit normals and areas, for the height field and the normal at a point. */
export class ModelSurface {
  readonly normals: Float32Array;
  readonly areas: Float32Array;

  constructor(readonly verts: Float32Array, readonly tris: Uint32Array) {
    const n = tris.length / 3;
    this.normals = new Float32Array(n * 3);
    this.areas = new Float32Array(n);
    for (let t = 0; t < n; t++) {
      const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
      const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
      const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      this.areas[t] = l / 2;
      if (l > 0) {
        this.normals[t * 3] = nx / l;
        this.normals[t * 3 + 1] = ny / l;
        this.normals[t * 3 + 2] = nz / l;
      }
    }
  }

  static of(m: Manifold): ModelSurface {
    const mesh = m.getMesh();
    const np = mesh.numProp, vp = mesh.vertProperties, nv = vp.length / np;
    const verts = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      verts[i * 3] = vp[i * np];
      verts[i * 3 + 1] = vp[i * np + 1];
      verts[i * 3 + 2] = vp[i * np + 2];
    }
    return new ModelSurface(verts, new Uint32Array(mesh.triVerts));
  }

  /** Area-weighted normal of the triangles within `radius` of `p` that face roughly like `n0` (n0 if none). */
  averageNormal(p: Vec3, n0: Vec3, radius: number): Vec3 {
    const v = this.verts, tr = this.tris, nm = this.normals;
    const ref = unit(n0);
    let sx = 0, sy = 0, sz = 0;
    for (let t = 0; t < this.areas.length; t++) {
      const nx = nm[t * 3], ny = nm[t * 3 + 1], nz = nm[t * 3 + 2];
      if (nx * ref[0] + ny * ref[1] + nz * ref[2] < 0.3) continue;
      const a = tr[t * 3] * 3, b = tr[t * 3 + 1] * 3, c = tr[t * 3 + 2] * 3;
      const cx = (v[a] + v[b] + v[c]) / 3, cy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3, cz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
      // Bounding sphere of the triangle against the disc around p: large flat triangles count too.
      const r2 = Math.max(
        (v[a] - cx) ** 2 + (v[a + 1] - cy) ** 2 + (v[a + 2] - cz) ** 2,
        (v[b] - cx) ** 2 + (v[b + 1] - cy) ** 2 + (v[b + 2] - cz) ** 2,
        (v[c] - cx) ** 2 + (v[c + 1] - cy) ** 2 + (v[c + 2] - cz) ** 2,
      );
      const d = Math.hypot(cx - p[0], cy - p[1], cz - p[2]);
      if (d > radius + Math.sqrt(r2)) continue;
      const w = this.areas[t];
      sx += nx * w;
      sy += ny * w;
      sz += nz * w;
    }
    const l = Math.hypot(sx, sy, sz);
    return l > 1e-12 ? [sx / l, sy / l, sz / l] : ref;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Height field of the surface in the label frame

/** Surface heights along N on a regular grid of the label plane, holes (no surface) filled from their neighbours. */
export class HeightGrid {
  readonly nx: number;
  readonly ny: number;
  readonly h: Float64Array;
  /** 1 where the surface was found, 0 where the value was filled in. */
  readonly ok: Uint8Array;
  readonly found: number;
  private rowS: Float64Array | null = null;
  private colS: Float64Array | null = null;

  constructor(surface: ModelSurface, f: Frame, readonly x0: number, readonly y0: number, x1: number, y1: number, readonly g: number, reach: number) {
    this.nx = Math.max(2, Math.ceil((x1 - x0) / g) + 1);
    this.ny = Math.max(2, Math.ceil((y1 - y0) / g) + 1);
    const nx = this.nx, ny = this.ny;
    const h = (this.h = new Float64Array(nx * ny).fill(-Infinity));
    const ok = (this.ok = new Uint8Array(nx * ny));
    // Every vertex in the label frame.
    const v = surface.verts, nv = v.length / 3;
    const px = new Float64Array(nv), py = new Float64Array(nv), ph = new Float64Array(nv);
    const { P, R, U, N } = f;
    for (let i = 0; i < nv; i++) {
      const dx = v[i * 3] - P[0], dy = v[i * 3 + 1] - P[1], dz = v[i * 3 + 2] - P[2];
      px[i] = dx * R[0] + dy * R[1] + dz * R[2];
      py[i] = dx * U[0] + dy * U[1] + dz * U[2];
      ph[i] = dx * N[0] + dy * N[1] + dz * N[2];
    }
    const xEnd = x0 + (nx - 1) * g, yEnd = y0 + (ny - 1) * g;
    const tr = surface.tris, nm = surface.normals;
    for (let t = 0; t < tr.length / 3; t++) {
      // Front-facing triangles only: the surface seen from outside along -N.
      if (nm[t * 3] * N[0] + nm[t * 3 + 1] * N[1] + nm[t * 3 + 2] * N[2] < 0.02) continue;
      const a = tr[t * 3], b = tr[t * 3 + 1], c = tr[t * 3 + 2];
      const ax = px[a], ay = py[a], bx = px[b], by = py[b], cx = px[c], cy = py[c];
      const tminx = Math.min(ax, bx, cx), tmaxx = Math.max(ax, bx, cx), tminy = Math.min(ay, by, cy), tmaxy = Math.max(ay, by, cy);
      if (tmaxx < x0 || tminx > xEnd || tmaxy < y0 || tminy > yEnd) continue;
      const ha = ph[a], hb = ph[b], hc = ph[c];
      if (Math.min(ha, hb, hc) > reach || Math.max(ha, hb, hc) < -reach) continue;
      const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!(d > 1e-14)) continue;
      const i0 = Math.max(0, Math.ceil((tminx - x0) / g - 1e-9)), i1 = Math.min(nx - 1, Math.floor((tmaxx - x0) / g + 1e-9));
      const j0 = Math.max(0, Math.ceil((tminy - y0) / g - 1e-9)), j1 = Math.min(ny - 1, Math.floor((tmaxy - y0) / g + 1e-9));
      const tol = -1e-9 * d;
      for (let j = j0; j <= j1; j++) {
        const y = y0 + j * g;
        for (let i = i0; i <= i1; i++) {
          const x = x0 + i * g;
          const w0 = (bx - x) * (cy - y) - (by - y) * (cx - x);
          if (w0 < tol) continue;
          const w1 = (cx - x) * (ay - y) - (cy - y) * (ax - x);
          if (w1 < tol) continue;
          const w2 = d - w0 - w1;
          if (w2 < tol) continue;
          const hv = (w0 * ha + w1 * hb + w2 * hc) / d;
          if (hv > reach || hv < -reach) continue;
          const k = j * nx + i;
          if (hv > h[k]) {
            h[k] = hv;
            ok[k] = 1;
          }
        }
      }
    }
    let found = 0;
    for (let k = 0; k < ok.length; k++) found += ok[k];
    this.found = found;
    if (!found) throw new SurfaceTextError('off_model');
    // Fill the holes outward from the surface: each new node takes the mean of its already known neighbours.
    const known = ok.slice();
    let queue: number[] = [];
    for (let k = 0; k < known.length; k++) if (known[k]) queue.push(k);
    while (queue.length) {
      const next: number[] = [];
      for (const k of queue) {
        const i = k % nx, j = (k - i) / nx;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const q = jj * nx + ii;
          if (known[q]) continue;
          let s = 0, n = 0;
          for (const [ei, ej] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const a = ii + ei, b2 = jj + ej;
            if (a < 0 || b2 < 0 || a >= nx || b2 >= ny || !known[b2 * nx + a]) continue;
            s += h[b2 * nx + a];
            n++;
          }
          h[q] = s / n;
          known[q] = 2;
          next.push(q);
        }
      }
      // Nodes reached in this round become sources for the next one only now (a breadth-first front).
      for (const q of next) known[q] = 1;
      queue = next;
    }
  }

  private cell(x: number, y: number): [number, number, number, number] {
    const fx = (x - this.x0) / this.g, fy = (y - this.y0) / this.g;
    const i = clamp(Math.floor(fx), 0, this.nx - 2), j = clamp(Math.floor(fy), 0, this.ny - 2);
    return [i, j, clamp(fx - i, 0, 1), clamp(fy - j, 0, 1)];
  }

  /** Bilinear height at (x, y) (clamped to the grid). */
  at(x: number, y: number): number {
    const [i, j, tx, ty] = this.cell(x, y);
    const h = this.h, nx = this.nx, k = j * nx + i;
    return (h[k] * (1 - tx) + h[k + 1] * tx) * (1 - ty) + (h[k + nx] * (1 - tx) + h[k + nx + 1] * tx) * ty;
  }

  /** The surface itself was found at the four nodes around (x, y). */
  solid(x: number, y: number): boolean {
    const [i, j] = this.cell(x, y);
    const ok = this.ok, nx = this.nx, k = j * nx + i;
    return !!(ok[k] && ok[k + 1] && ok[k + nx] && ok[k + nx + 1]);
  }

  /** The surface was found at the node nearest to (x, y). */
  near(x: number, y: number): boolean {
    const i = clamp(Math.round((x - this.x0) / this.g), 0, this.nx - 1), j = clamp(Math.round((y - this.y0) / this.g), 0, this.ny - 1);
    return !!this.ok[j * this.nx + i];
  }

  /** 1 / cos of the surface slope at (x, y), from central differences, capped. */
  slopeGain(x: number, y: number): number {
    const g = this.g;
    const hx = (this.at(x + g, y) - this.at(x - g, y)) / (2 * g), hy = (this.at(x, y + g) - this.at(x, y - g)) / (2 * g);
    return Math.min(MAX_SLOPE_GAIN, Math.sqrt(1 + hx * hx + hy * hy));
  }

  /**
   * Arc length tables: along each row (x) and each column (y), the length walked on the surface from x = 0 (y = 0),
   * so a letter `u` mm from the centre lands where the surface between them is `u` mm long.
   */
  private tables() {
    if (this.rowS && this.colS) return;
    const { nx, ny, g, h } = this;
    const step = (dh: number) => Math.sqrt(g * g + Math.min(dh * dh, (MAX_STEP_SLOPE * g) ** 2));
    const rowS = new Float64Array(nx * ny), colS = new Float64Array(nx * ny);
    const fx0 = clamp(-this.x0 / g, 0, nx - 1), fy0 = clamp(-this.y0 / g, 0, ny - 1);
    for (let j = 0; j < ny; j++) {
      const o = j * nx;
      for (let i = 1; i < nx; i++) rowS[o + i] = rowS[o + i - 1] + step(h[o + i] - h[o + i - 1]);
      const i0 = Math.min(nx - 2, Math.floor(fx0)), t = fx0 - i0, s0 = rowS[o + i0] * (1 - t) + rowS[o + i0 + 1] * t;
      for (let i = 0; i < nx; i++) rowS[o + i] -= s0;
    }
    for (let i = 0; i < nx; i++) {
      const o = i * ny;
      for (let j = 1; j < ny; j++) colS[o + j] = colS[o + j - 1] + step(h[j * nx + i] - h[(j - 1) * nx + i]);
      const j0 = Math.min(ny - 2, Math.floor(fy0)), t = fy0 - j0, s0 = colS[o + j0] * (1 - t) + colS[o + j0 + 1] * t;
      for (let j = 0; j < ny; j++) colS[o + j] -= s0;
    }
    this.rowS = rowS;
    this.colS = colS;
  }

  /** Position along one table (n entries from `o`, grid start `start`) where the arc length is `s`. */
  private static invert(S: Float64Array, o: number, n: number, start: number, g: number, s: number): number {
    if (s <= S[o]) return start + (s - S[o]);
    if (s >= S[o + n - 1]) return start + (n - 1) * g + (s - S[o + n - 1]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (S[o + mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = S[o + lo], b = S[o + hi];
    return start + (lo + (b > a ? (s - a) / (b - a) : 0)) * g;
  }

  /** Label coordinates (arc lengths from the centre) → point of the label plane. */
  unroll(u: number, v: number): [number, number] {
    this.tables();
    const { nx, ny, g, x0, y0 } = this;
    const rowS = this.rowS!, colS = this.colS!;
    let x = u, y = v;
    for (let it = 0; it < 3; it++) {
      const fy = clamp((y - y0) / g, 0, ny - 1), j = Math.min(ny - 2, Math.floor(fy)), ty = fy - j;
      x = HeightGrid.invert(rowS, j * nx, nx, x0, g, u) * (1 - ty) + HeightGrid.invert(rowS, (j + 1) * nx, nx, x0, g, u) * ty;
      const fx = clamp((x - x0) / g, 0, nx - 1), i = Math.min(nx - 2, Math.floor(fx)), tx = fx - i;
      y = HeightGrid.invert(colS, i * ny, ny, y0, g, v) * (1 - tx) + HeightGrid.invert(colS, (i + 1) * ny, ny, y0, g, v) * tx;
    }
    return [x, y];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Regions

function centred(cs: CrossSection, height: number): CrossSection {
  if (cs.isEmpty()) {
    cs.delete();
    throw new SurfaceTextError('empty');
  }
  const b = cs.bounds();
  const hgt = b.max[1] - b.min[1];
  if (!(hgt > 1e-9) || !(height > 0)) {
    cs.delete();
    throw new SurfaceTextError('empty');
  }
  const k = height / hgt;
  const moved = cs.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2]);
  const scaled = moved.scale(k);
  const out = scaled.simplify(Math.min(0.005, height / 2000));
  cs.delete();
  moved.delete();
  scaled.delete();
  return out;
}

const closedRing = (r: Ring): Ring => {
  const out = r.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
};

/**
 * Glyph outlines (each = outer ring then its holes, any orientation, y up) → one region exactly `height` mm tall,
 * centred on the origin. Glyphs are joined one by one, since script fonts overlap their letters.
 */
export function glyphRegion(wasm: ManifoldToplevel, glyphs: Ring[][], height: number): CrossSection {
  const parts: CrossSection[] = [];
  try {
    for (const g of glyphs) {
      const rings = g.map(closedRing).filter((r) => r.length >= 3);
      if (rings.length) parts.push(new wasm.CrossSection(rings, 'EvenOdd'));
    }
    if (!parts.length) throw new SurfaceTextError('empty');
    return centred(wasm.CrossSection.union(parts), height);
  } finally {
    for (const p of parts) p.delete();
  }
}

/** Non-overlapping rings (outer and holes, e.g. a traced logo) → one region exactly `height` mm tall, centred. */
export function ringsRegion(wasm: ManifoldToplevel, rings: Ring[], height: number): CrossSection {
  const rs = rings.map(closedRing).filter((r) => r.length >= 3);
  if (!rs.length) throw new SurfaceTextError('empty');
  return centred(new wasm.CrossSection(rs, 'EvenOdd'), height);
}

// ---------------------------------------------------------------------------------------------------------------
// One label

export interface LabelSolid {
  solid: Manifold;
  frame: Frame;
  /** Share of the label's points that found no surface under them (hanging off an edge). */
  offModel: number;
  /** Lowest and highest surface point under the label (mm along N from the clicked point). */
  range: [number, number];
}

/** The solid added (emboss) or removed (engrave) by one label. The caller deletes `solid`. */
export function labelSolid(wasm: ManifoldToplevel, surface: ModelSurface, region: CrossSection, pl: Placement): LabelSolid {
  const depth = Math.max(0.05, pl.depth);
  const b = region.bounds();
  const w = b.max[0] - b.min[0], hgt = b.max[1] - b.min[1];
  if (!(w > 0 && hgt > 0)) throw new SurfaceTextError('empty');
  const N = surface.averageNormal(pl.point, pl.normal, clamp(0.3 * Math.min(w, hgt), 0.5, 10));
  const f = labelFrame(pl.point, N, pl.rotation ?? 0);
  // Refinement length: about 12 steps across the label's short side, fewer triangles on very large labels.
  let s = clamp(Math.min(w, hgt) / 12, 0.3, 2);
  const area = Math.max(1e-6, region.area());
  if ((4 * area) / (s * s) > 300_000) s = Math.sqrt((4 * area) / 300_000);
  const margin = 2 * s + 1;
  const g = Math.max(s / 2, (w + 2 * margin) / 700, (hgt + 2 * margin) / 700);
  const reach = 0.5 * Math.hypot(w, hgt) + depth + 2;
  const grid = new HeightGrid(surface, f, b.min[0] - margin, b.min[1] - margin, b.max[0] + margin, b.max[1] + margin, g, reach);
  const map = pl.wrap ? (u: number, v: number) => grid.unroll(u, v) : (u: number, v: number): [number, number] => [u, v];

  // A thin slab: its walls stay one triangle high when refined (the slab height is mapped onto the label's own).
  const zH = 0.1 * s;
  const slab = region.extrude(zH);
  const fine = slab.refineToLength(s);
  let base: Manifold = fine;
  let solid: Manifold | null = null;
  try {
    // Sample the surface under the label at the refined points (outline and interior).
    const mesh = fine.getMesh();
    const np = mesh.numProp, vp = mesh.vertProperties;
    let lo = Infinity, hi = -Infinity, loAny = Infinity, hiAny = -Infinity, missing = 0, n = 0;
    for (let i = 0; i < vp.length; i += np) {
      if (vp[i + 2] > zH / 2) continue;
      n++;
      const [x, y] = map(vp[i], vp[i + 1]);
      if (!grid.near(x, y)) missing++;
      const hv = grid.at(x, y);
      if (grid.solid(x, y)) {
        lo = Math.min(lo, hv);
        hi = Math.max(hi, hv);
      } else if (grid.near(x, y)) {
        loAny = Math.min(loAny, hv);
        hiAny = Math.max(hiAny, hv);
      }
    }
    if (!(lo <= hi)) [lo, hi] = [loAny, hiAny];
    if (!(lo <= hi) || missing === n) throw new SurfaceTextError('off_model');
    const offModel = n ? missing / n : 0;
    const emboss = pl.mode === 'emboss';
    if (!pl.wrap) base = slab;
    const { P, R, U, N: Nf } = f;
    const flatA = emboss ? lo - OVERLAP : lo - depth;
    const flatB = (emboss ? hi + depth : hi + OVERLAP) - flatA;
    solid = base.warpBatch((v, count) => {
      for (let i = 0; i < count; i++) {
        const t = v[i * 3 + 2] / zH;
        let x: number, y: number, a: number, bb: number;
        if (pl.wrap) {
          [x, y] = map(v[i * 3], v[i * 3 + 1]);
          const hs = grid.at(x, y), k = grid.slopeGain(x, y);
          a = emboss ? hs - OVERLAP : hs - depth * k;
          bb = emboss ? depth * k + OVERLAP : depth * k + OVERLAP;
        } else {
          x = v[i * 3];
          y = v[i * 3 + 1];
          a = flatA;
          bb = flatB;
        }
        const hh = a + t * bb;
        v[i * 3] = P[0] + x * R[0] + y * U[0] + hh * Nf[0];
        v[i * 3 + 1] = P[1] + x * R[1] + y * U[1] + hh * Nf[1];
        v[i * 3 + 2] = P[2] + x * R[2] + y * U[2] + hh * Nf[2];
      }
    });
    if (solid.status() !== 'NoError' || !(solid.volume() > 0)) throw new SurfaceTextError('not_manifold');
    const out = solid;
    solid = null;
    return { solid: out, frame: f, offModel, range: [lo, hi] };
  } finally {
    solid?.delete();
    slab.delete();
    fine.delete();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Every label on the model

export interface LabelInput {
  region: CrossSection;
  placement: Placement;
}

export interface Labelled {
  /** Model with every label: one closed solid for STL. */
  result: Manifold;
  /** Two-colour split (only with raised labels): the model with its engravings, and the raised letters alone. */
  base: Manifold | null;
  text: Manifold | null;
  offModel: number[];
}

/** A plain mesh copy: booleans after a lazy union stay exact where bodies touch (CLAUDE.md, manifold gotchas). */
function bake(wasm: ManifoldToplevel, m: Manifold): Manifold {
  const out = new wasm.Manifold(m.getMesh());
  m.delete();
  return out;
}

function checked(m: Manifold): Manifold {
  if (m.status() !== 'NoError') {
    m.delete();
    throw new SurfaceTextError('not_manifold');
  }
  return m;
}

/**
 * Applies the labels: raised ones joined to the model, engraved ones cut out. The model is not deleted; the caller
 * deletes the returned manifolds. `onProgress(done, total)` after each label and each boolean.
 */
export function applyLabels(wasm: ManifoldToplevel, model: Manifold, surface: ModelSurface, labels: LabelInput[], onProgress?: (done: number, total: number) => void): Labelled {
  const { Manifold } = wasm;
  const solids: { m: Manifold; emboss: boolean }[] = [];
  const offModel: number[] = [];
  const total = labels.length + 3;
  const temp: Manifold[] = [];
  try {
    labels.forEach((l, i) => {
      const r = labelSolid(wasm, surface, l.region, l.placement);
      solids.push({ m: r.solid, emboss: l.placement.mode === 'emboss' });
      offModel.push(r.offModel);
      onProgress?.(i + 1, total);
    });
    const raised = solids.filter((s) => s.emboss).map((s) => s.m);
    const cutters = solids.filter((s) => !s.emboss).map((s) => s.m);
    let cut: Manifold | null = cutters.length === 1 ? cutters[0] : null;
    if (cutters.length > 1) temp.push((cut = bake(wasm, Manifold.union(cutters))));
    /** a - cut, baked; `a` is deleted. */
    const minusCut = (a: Manifold) => {
      if (!cut) return a;
      const r = bake(wasm, a.subtract(cut));
      a.delete();
      return r;
    };
    let result = raised.length ? bake(wasm, Manifold.union([model, ...raised])) : new Manifold(model.getMesh());
    onProgress?.(labels.length + 1, total);
    result = checked(minusCut(result));
    onProgress?.(labels.length + 2, total);
    let base: Manifold | null = null, text: Manifold | null = null;
    if (raised.length) {
      try {
        const letters = bake(wasm, Manifold.union(raised));
        temp.push(letters);
        text = checked(minusCut(bake(wasm, letters.subtract(model))));
        base = checked(minusCut(new Manifold(model.getMesh())));
        if (text.isEmpty()) {
          text.delete();
          base.delete();
          text = base = null;
        }
      } catch (e) {
        text?.delete();
        base?.delete();
        result.delete();
        throw e;
      }
    }
    onProgress?.(total, total);
    return { result, base, text, offModel };
  } finally {
    for (const s of solids) s.m.delete();
    for (const m of temp) m.delete();
  }
}

/** Manifold → triangle soup (x, y, z per vertex, three vertices per triangle). */
export function soupOf(m: Manifold): Float32Array {
  const mesh = m.getMesh();
  const np = mesh.numProp, vp = mesh.vertProperties, tv = mesh.triVerts;
  const out = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) {
    const v = tv[i] * np;
    out[i * 3] = vp[v];
    out[i * 3 + 1] = vp[v + 1];
    out[i * 3 + 2] = vp[v + 2];
  }
  return out;
}
