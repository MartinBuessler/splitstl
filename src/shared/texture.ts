// Surface texture: gives a closed mesh a tactile surface (knurling, hexagons, wood grain…, or a greyscale picture) by
// subdividing it until its edges are short enough, then moving every vertex along its smoothed normal by the height
// of a tiling pattern. Only vertices move, so a watertight input stays a closed, oriented 2-manifold.
// Shared by the page's Web Worker (src/client/tools/texture-worker.ts) and the geometry tests (scripts/test-texture.ts).
import { fillHoles, fixOrientation, dropOpenSheets, signedVolume, weld } from './geometry';

export const PATTERNS = ['knurl', 'hex', 'brick', 'wood', 'leather', 'carbon', 'ribs', 'dots', 'stones'] as const;
export type Pattern = (typeof PATTERNS)[number] | 'image';
export type Projection = 'triplanar' | 'cylinder' | 'sphere' | 'planar';
export type Detail = 'fast' | 'normal' | 'fine';

/** A greyscale picture, 0 = low … 1 = high, row 0 at the top. */
export interface HeightImage {
  w: number;
  h: number;
  data: Float32Array;
}

export interface TextureParams {
  pattern: Pattern;
  image?: HeightImage | null;
  projection: Projection;
  /** Axis of the cylindrical / spherical / planar projection (0 = X, 1 = Y, 2 = Z). */
  axis: 0 | 1 | 2;
  /** Size of one tile of the pattern, mm. */
  scale: number;
  /** mm: positive = raised, negative = engraved. */
  depth: number;
  /** Degrees. */
  rotation: number;
  /** Faces pointing down within this angle (degrees) of −Z stay untextured; 0 = off. */
  flatBottom: number;
  /** Faces pointing up within this angle (degrees) of +Z stay untextured; 0 = off. */
  flatTop: number;
}

/** Largest output the browser is asked to build (a 2 M triangle STL is 100 MB). */
export const MAX_TRIANGLES = 2_000_000;
/** Triangles of the live preview. */
export const PREVIEW_TRIANGLES = 260_000;
/** Finer than this, a printer cannot show the difference. */
const MIN_EDGE = 0.2;
/** Edges end between L/2 and L long, so the vertex spacing is about 0.7 L: 7, 11 and 17 samples per tile. */
const DETAIL_DIV: Record<Detail, number> = { fast: 5, normal: 8, fine: 12 };

export class TextureError extends Error {
  constructor(
    public code: 'empty' | 'open' | 'noVolume' | 'nonManifold' | 'tooMany',
    public count = 0,
  ) {
    super(code);
  }
}

// ---------------------------------------------------------------- input mesh

export interface Prepared {
  verts: Float64Array;
  tris: Uint32Array;
  /** What was fixed on the way in: holes closed, stray open pieces dropped, triangles turned the right way. */
  repaired: { holes: number; sheets: number; flipped: number };
  area: number;
  min: [number, number, number];
  max: [number, number, number];
}

/** Undirected edge use counts: open edges (one triangle), edges of more than two triangles, and badly oriented pairs. */
function edgeCheck(tris: Uint32Array): { open: number; nonManifold: number; misoriented: number } {
  const nh = tris.length;
  let cap = 16;
  while (cap < nh * 2) cap <<= 1;
  const mask = cap - 1;
  const ka = new Int32Array(cap).fill(-1), kb = new Int32Array(cap);
  const count = new Int32Array(cap), dir = new Int32Array(cap);
  for (let h = 0; h < nh; h++) {
    const a = tris[h], b = tris[h % 3 === 2 ? h - 2 : h + 1];
    const lo = a < b ? a : b, hi = a < b ? b : a;
    let s = (Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca77)) & mask;
    while (ka[s] !== -1 && (ka[s] !== lo || kb[s] !== hi)) s = (s + 1) & mask;
    ka[s] = lo;
    kb[s] = hi;
    count[s]++;
    dir[s] += a < b ? 1 : -1;
  }
  let open = 0, nonManifold = 0, misoriented = 0;
  for (let s = 0; s < cap; s++) {
    if (ka[s] === -1) continue;
    if (count[s] === 1) open++;
    else if (count[s] > 2) nonManifold++;
    else if (dir[s] !== 0) misoriented++;
  }
  return { open, nonManifold, misoriented };
}

/** Drops vertices no triangle uses. */
function compact(verts: Float32Array, tris: Uint32Array): { verts: Float64Array; tris: Uint32Array } {
  const nv = verts.length / 3;
  const map = new Int32Array(nv).fill(-1);
  let n = 0;
  const out = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (map[v] < 0) map[v] = n++;
    out[i] = map[v];
  }
  const p = new Float64Array(n * 3);
  for (let v = 0; v < nv; v++)
    if (map[v] >= 0) {
      p[map[v] * 3] = verts[v * 3];
      p[map[v] * 3 + 1] = verts[v * 3 + 1];
      p[map[v] * 3 + 2] = verts[v * 3 + 2];
    }
  return { verts: p, tris: out };
}

/**
 * Welds a triangle soup and makes sure it is a closed solid: small holes are closed and stray open sheets dropped,
 * triangles are turned consistently outwards. Throws a TextureError when the mesh cannot be used as it is.
 */
export function prepareSolid(soup: Float32Array, maxTris = MAX_TRIANGLES): Prepared {
  if (soup.length < 36) throw new TextureError('empty');
  if (soup.length / 9 > maxTris) throw new TextureError('tooMany', soup.length / 9);
  const w = weld(soup);
  if (w.tris.length < 12) throw new TextureError('empty');
  let mesh: { verts: Float32Array; tris: Uint32Array } = { verts: w.verts, tris: w.tris };
  const repaired = { holes: 0, sheets: 0, flipped: 0 };
  let check = edgeCheck(mesh.tris);
  if (check.nonManifold) throw new TextureError('nonManifold', check.nonManifold);
  if (check.open) {
    const before = check.open;
    const d = dropOpenSheets(mesh);
    const f = fillHoles(d);
    mesh = { verts: f.verts, tris: f.tris };
    repaired.sheets = d.dropped;
    repaired.holes = f.holes;
    check = edgeCheck(mesh.tris);
    if (check.open || check.nonManifold) throw new TextureError(check.nonManifold ? 'nonManifold' : 'open', check.nonManifold || before);
    // Small holes only: closing a big opening (a scan without a back, a single wall) would invent a shape.
    const v64 = Float64Array.from(f.verts);
    if (surfaceArea(v64, f.tris.subarray(d.tris.length)) > 0.15 * surfaceArea(v64, f.tris)) throw new TextureError('open', before);
  }
  if (check.misoriented || signedVolume(mesh.verts, mesh.tris) < 0) {
    const o = fixOrientation(mesh);
    mesh = { verts: mesh.verts, tris: o.tris };
    repaired.flipped = o.flipped;
    if (edgeCheck(mesh.tris).misoriented) throw new TextureError('nonManifold', 1);
  }
  const c = compact(mesh.verts, mesh.tris);
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < c.verts.length; i += 3)
    for (let r = 0; r < 3; r++) {
      if (c.verts[i + r] < min[r]) min[r] = c.verts[i + r];
      if (c.verts[i + r] > max[r]) max[r] = c.verts[i + r];
    }
  // A closed surface around nothing (a sheet closed onto itself) cannot be printed.
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  if (volume64(c.verts, c.tris) <= 1e-7 * diag ** 3) throw new TextureError('noVolume');
  return { verts: c.verts, tris: c.tris, repaired, area: surfaceArea(c.verts, c.tris), min, max };
}

function volume64(v: Float64Array, t: Uint32Array): number {
  let s = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return s / 6;
}

function surfaceArea(p: Float64Array, t: Uint32Array): number {
  let s = 0;
  for (let i = 0; i < t.length; i += 3) s += triArea(p, t[i], t[i + 1], t[i + 2]);
  return s;
}

function triArea(p: Float64Array, a: number, b: number, c: number): number {
  a *= 3;
  b *= 3;
  c *= 3;
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
}

// ---------------------------------------------------------------- subdivision

/** Target edge length for a tile size and a detail level. */
export function edgeFor(scale: number, detail: Detail): number {
  return Math.max(MIN_EDGE, scale / DETAIL_DIV[detail]);
}

/** Average triangle area after subdivision to edges ≤ L, as a fraction of L² (0.17–0.2 on cubes, cylinders, spheres, a vase). */
const AREA_PER_TRI = 0.17;

/** Triangles expected after subdivision to edges ≤ L. */
export function estimateTriangles(p: Prepared, L: number): number {
  const unit = AREA_PER_TRI * L * L;
  let n = 0;
  const v = p.verts, t = p.tris;
  for (let i = 0; i < t.length; i += 3) n += Math.max(1, triArea(v, t[i], t[i + 1], t[i + 2]) / unit);
  return Math.round(n);
}

/** The edge length to use: L, or longer so the result stays under `maxTris` (then `capped`). */
export function fitEdge(p: Prepared, L: number, maxTris: number): { edge: number; capped: boolean; estimate: number } {
  let edge = L;
  let est = estimateTriangles(p, edge);
  if (est <= maxTris) return { edge, capped: false, estimate: est };
  for (let i = 0; i < 12 && est > maxTris * 0.97; i++) {
    edge *= Math.sqrt(est / (maxTris * 0.92));
    est = estimateTriangles(p, edge);
  }
  return { edge, capped: true, estimate: est };
}


export interface Subdivided {
  verts: Float64Array;
  tris: Uint32Array;
  /** The triangle cap stopped the subdivision before every edge was short enough. */
  capped: boolean;
  edge: number;
}

/** Opposite half-edge of every half-edge (half-edge h = corner h of triangle h / 3, going to the next corner). */
function buildTwins(tris: Uint32Array | Int32Array, nt: number, twin: Int32Array): void {
  const nh = nt * 3;
  let cap = 16;
  while (cap < nh * 2) cap <<= 1;
  const mask = cap - 1;
  const table = new Int32Array(cap).fill(-1);
  const next = (h: number) => (h % 3 === 2 ? h - 2 : h + 1);
  for (let h = 0; h < nh; h++) {
    const a = tris[h], b = tris[next(h)];
    let s = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) & mask;
    while (table[s] !== -1) s = (s + 1) & mask;
    table[s] = h;
  }
  for (let h = 0; h < nh; h++) {
    const a = tris[next(h)], b = tris[h]; // the reverse edge
    let s = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77)) & mask;
    twin[h] = -1;
    while (table[s] !== -1) {
      const g = table[s];
      if (tris[g] === a && tris[next(g)] === b) {
        twin[h] = g;
        break;
      }
      s = (s + 1) & mask;
    }
  }
}

/**
 * Splits every edge longer than L at its middle (both triangles of the edge are split, so the mesh stays conforming
 * and closed), the longest edges first, until all are ≤ L or the triangle cap is reached. Between the passes, edges
 * inside flat regions are flipped to the Delaunay diagonal, so long thin CAD triangles (cylinder walls, box faces)
 * become well-shaped triangles instead of fans of slivers: fewer triangles for the same vertex spacing.
 */
export function subdivide(p: Prepared, L: number, maxTris: number, progress?: (f: number) => void): Subdivided {
  let nt = p.tris.length / 3, nv = p.verts.length / 3;
  const capT = Math.max(nt, Math.min(maxTris, Math.ceil(estimateTriangles(p, L) * 1.15) + 64));
  let V = new Int32Array(capT * 3), T = new Int32Array(capT * 3), P = new Float64Array(Math.ceil(capT / 2 + nv + 64) * 3);
  /** Flip pass in which each triangle last changed: a pass only looks at edges next to triangles that changed since. */
  let mod = new Int32Array(capT);
  let epoch = 1;
  V.set(p.tris);
  P.set(p.verts);
  buildTwins(V, nt, T);
  const grow = () => {
    const nV = new Int32Array(V.length * 2), nT = new Int32Array(T.length * 2), nP = new Float64Array(P.length * 2);
    const nM = new Int32Array(mod.length * 2);
    nV.set(V);
    nT.set(T);
    nP.set(P);
    nM.set(mod);
    mod = nM;
    V = nV;
    T = nT;
    P = nP;
  };
  const next = (h: number) => (h % 3 === 2 ? h - 2 : h + 1);
  const prev = (h: number) => (h % 3 === 0 ? h + 2 : h - 1);
  const len2 = (h: number) => {
    const a = V[h] * 3, b = V[next(h)] * 3;
    const dx = P[a] - P[b], dy = P[a + 1] - P[b + 1], dz = P[a + 2] - P[b + 2];
    return dx * dx + dy * dy + dz * dz;
  };
  const link = (x: number, y: number) => {
    T[x] = y;
    if (y >= 0) T[y] = x;
  };
  const split = (h: number) => {
    if ((nt + 2) * 3 > V.length || (nv + 1) * 3 > P.length) grow();
    const g = T[h];
    const i1 = next(h), i2 = next(i1), j1 = next(g), j2 = next(j1);
    const a = V[h], b = V[i1], c = V[i2], d = V[j2];
    const X = T[i1], Y = T[j1];
    mod[(h / 3) | 0] = mod[(g / 3) | 0] = mod[nt] = mod[nt + 1] = epoch;
    const m = nv++;
    P[m * 3] = (P[a * 3] + P[b * 3]) / 2;
    P[m * 3 + 1] = (P[a * 3 + 1] + P[b * 3 + 1]) / 2;
    P[m * 3 + 2] = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
    const t3 = nt++, t4 = nt++;
    // t1 (a,b,c) → (a,m,c) + t3 (m,b,c); t2 (b,a,d) → (b,m,d) + t4 (m,a,d)
    V[i1] = m;
    V[j1] = m;
    V[t3 * 3] = m;
    V[t3 * 3 + 1] = b;
    V[t3 * 3 + 2] = c;
    V[t4 * 3] = m;
    V[t4 * 3 + 1] = a;
    V[t4 * 3 + 2] = d;
    link(h, t4 * 3);
    link(g, t3 * 3);
    link(i1, t3 * 3 + 2);
    link(j1, t4 * 3 + 2);
    link(t3 * 3 + 1, X);
    link(t4 * 3 + 1, Y);
  };
  const COS_FLAT = 0.99995;
  /** Flips edge h of quad (a,b,c)+(b,a,d) to c-d when both triangles are coplanar and c-d is the Delaunay diagonal. */
  const flip = (h: number): boolean => {
    const g = T[h];
    const t1 = (h / 3) | 0, t2 = (g / 3) | 0;
    const i1 = next(h), i2 = next(i1), j1 = next(g), j2 = next(j1);
    const a = V[h], b = V[i1], c = V[i2], d = V[j2];
    if (c === d || t1 === t2) return false;
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
    const cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
    const dx = P[d * 3], dy = P[d * 3 + 1], dz = P[d * 3 + 2];
    // Coplanar: normals of (a,b,c) and (b,a,d) agree.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az, wx = dx - ax, wy = dy - ay, wz = dz - az;
    const n1x = uy * vz - uz * vy, n1y = uz * vx - ux * vz, n1z = ux * vy - uy * vx;
    const n2x = wy * uz - wz * uy, n2y = wz * ux - wx * uz, n2z = wx * uy - wy * ux;
    const l1 = Math.hypot(n1x, n1y, n1z), l2 = Math.hypot(n2x, n2y, n2z);
    if (!l1 || !l2 || n1x * n2x + n1y * n2y + n1z * n2z < COS_FLAT * l1 * l2) return false;
    // Delaunay: the opposite angles at c and d add up to more than π, i.e. sin(C + D) < 0.
    const pax = ax - cx, pay = ay - cy, paz = az - cz, pbx = bx - cx, pby = by - cy, pbz = bz - cz;
    const qax = ax - dx, qay = ay - dy, qaz = az - dz, qbx = bx - dx, qby = by - dy, qbz = bz - dz;
    const sinC = l1, cosC = pax * pbx + pay * pby + paz * pbz;
    const sinD = l2, cosD = qax * qbx + qay * qby + qaz * qbz;
    if (sinC * cosD + cosC * sinD >= -1e-12 * (l1 * Math.abs(cosD) + l2 * Math.abs(cosC) + 1e-30)) return false;
    // Both new triangles (a,d,c) and (b,c,d) must face the same way as before (a convex quad).
    const s1 = (wy * vz - wz * vy) * n1x + (wz * vx - wx * vz) * n1y + (wx * vy - wy * vx) * n1z;
    const ex = cx - bx, ey = cy - by, ez = cz - bz, fx = dx - bx, fy = dy - by, fz = dz - bz;
    const s2 = (ey * fz - ez * fy) * n1x + (ez * fx - ex * fz) * n1y + (ex * fy - ey * fx) * n1z;
    if (s1 <= 0 || s2 <= 0) return false;
    const X1 = T[i1], X2 = T[i2], Y1 = T[j1], Y2 = T[j2];
    if (X1 < 0 || X2 < 0 || Y1 < 0 || Y2 < 0) return false;
    const o1 = (X1 / 3) | 0, o2 = (X2 / 3) | 0, o3 = (Y1 / 3) | 0, o4 = (Y2 / 3) | 0;
    if (o1 === t1 || o1 === t2 || o2 === t1 || o2 === t2 || o3 === t1 || o3 === t2 || o4 === t1 || o4 === t2) return false;
    // The edge c-d must not exist already (it would then be shared by four triangles).
    let e = i2, guard = 0;
    do {
      if (V[next(e)] === d) return false;
      e = T[prev(e)];
      if (e < 0 || ++guard > 4096) return false;
    } while (e !== i2);
    V[t1 * 3] = a;
    V[t1 * 3 + 1] = d;
    V[t1 * 3 + 2] = c;
    V[t2 * 3] = b;
    V[t2 * 3 + 1] = c;
    V[t2 * 3 + 2] = d;
    link(t1 * 3, Y1);
    link(t1 * 3 + 2, X2);
    link(t2 * 3, X1);
    link(t2 * 3 + 2, Y2);
    link(t1 * 3 + 1, t2 * 3 + 1);
    mod[t1] = mod[t2] = epoch;
    return true;
  };
  const flipPass = () => {
    const since = epoch++;
    let n = 0;
    for (let h = 0, nh = nt * 3; h < nh; h++) if (h < T[h] && (mod[(h / 3) | 0] >= since || mod[(T[h] / 3) | 0] >= since) && flip(h)) n++;
    return n;
  };
  const L2 = L * L;
  let capped = false, settled = false, first = 0;
  for (let pass = 0; ; pass++) {
    let max2 = 0;
    for (let h = 0, nh = nt * 3; h < nh; h++) if (h < T[h]) max2 = Math.max(max2, len2(h));
    if (!first) first = max2;
    if (max2 <= L2 * 1.0000001) {
      if (settled) break;
      // Last clean-up of the shapes; whatever a flip made too long is split in the next pass.
      for (let k = 0; k < 6 && flipPass(); k++);
      settled = true;
      continue;
    }
    progress?.(Math.min(0.99, Math.log(first / max2) / Math.max(1e-9, Math.log(first / L2))));
    // Edges within 90 % of the longest, so each pass splits roughly the longest edges first.
    const thr = Math.max(L2, max2 * 0.81);
    for (let h = 0, nh = nt * 3; h < nh; h++) {
      if (h > T[h] || len2(h) <= thr) continue;
      if (nt + 2 > maxTris) {
        capped = true;
        break;
      }
      split(h);
    }
    if (capped) break;
    if (pass < 200) flipPass();
  }
  progress?.(1);
  return { verts: P.slice(0, nv * 3), tris: new Uint32Array(V.buffer, 0, nt * 3).slice(), capped, edge: L };
}

/**
 * Subdivision to edges ≤ L, or to longer edges when the result would pass `maxTris` (then `capped`): the estimate
 * picks the edge first; if the cap still stops the subdivision halfway, it starts again with longer edges, so the
 * detail is always even over the whole model.
 */
export function subdivideFit(p: Prepared, L: number, maxTris: number, progress?: (f: number) => void): Subdivided {
  const fit = fitEdge(p, L, maxTris);
  let edge = fit.edge;
  for (let attempt = 0; ; attempt++) {
    const sub = subdivide(p, edge, maxTris, progress);
    // Already at the cap before any split: nothing longer would help.
    if (p.tris.length / 3 + 2 > maxTris) return { ...sub, capped: true };
    if (!sub.capped || attempt >= 6) return { ...sub, capped: fit.capped || attempt > 0 || sub.capped };
    edge *= 1.25;
  }
}

// ---------------------------------------------------------------- patterns

const SQ3 = Math.sqrt(3);
const fract = (x: number) => x - Math.floor(x);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** 0 at whole numbers, 1 halfway. */
const tri = (x: number) => 1 - Math.abs(2 * fract(x) - 1);
/** A lattice index wrapped to a period (0 = no wrap), so patterns close around cylinders and spheres. */
const wrap = (i: number, p: number) => (p > 0 ? ((i % p) + p) % p : i);

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x8da6b343) ^ Math.imul(iy | 0, 0xd8163841) ^ Math.imul(seed + 1, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const x0 = wrap(ix, px), x1 = wrap(ix + 1, px), y0 = wrap(iy, py), y1 = wrap(iy + 1, py);
  const a = hash(x0, y0, seed), b = hash(x1, y0, seed), c = hash(x0, y1, seed), d = hash(x1, y1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, px: number, py: number, octaves: number, seed: number): number {
  let s = 0, amp = 0.5, norm = 0, f = 1;
  for (let o = 0; o < octaves; o++) {
    s += amp * valueNoise(x * f, y * f, px * f, py * f, seed + o);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}

// Worley (cellular) noise: distances to the nearest and second nearest feature point, and the nearest cell's id.
let F1 = 0, F2 = 0, CELL = 0;
function worley(x: number, y: number, px: number, py: number, seed: number, jitter: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  F1 = F2 = 1e9;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx, cy = iy + dy;
      const wx = wrap(cx, px), wy = wrap(cy, py);
      const fx = cx + 0.5 + (hash(wx, wy, seed) - 0.5) * jitter;
      const fy = cy + 0.5 + (hash(wx, wy, seed + 1) - 0.5) * jitter;
      const d = Math.hypot(x - fx, y - fy);
      if (d < F1) {
        F2 = F1;
        F1 = d;
        CELL = hash(wx, wy, seed + 2);
      } else if (d < F2) F2 = d;
    }
}

/** Height 0…1 of a pattern at (x, y) in tile units; px / py = wrap periods in tiles (0 = none). */
type PatternFn = (x: number, y: number, px: number, py: number) => number;

const PATTERN_FN: Record<(typeof PATTERNS)[number], PatternFn> = {
  // Diamond knurling: two sets of crossed grooves at ±45°, pyramids between them.
  knurl: (x, y) => Math.min(tri(x + y), tri(x - y)),
  // Hexagonal tiles (centres 1 apart) with bevelled edges and a groove between them.
  hex: (x, y) => {
    const ry = y / SQ3;
    const ax = x - Math.round(x), ay = (ry - Math.round(ry)) * SQ3;
    const bx = x - 0.5 - Math.round(x - 0.5), by = (ry - 0.5 - Math.round(ry - 0.5)) * SQ3;
    const useA = ax * ax + ay * ay < bx * bx + by * by;
    const dx = useA ? ax : bx, dy = useA ? ay : by;
    const hd = Math.max(Math.abs(dx), Math.abs(0.5 * dx + (SQ3 / 2) * dy), Math.abs(0.5 * dx - (SQ3 / 2) * dy));
    return smooth(0.045, 0.12, 0.5 - hd);
  },
  // Running bond: bricks 1 × 0.5 tile, mortar joints, each brick a little higher or lower.
  brick: (x, y, px, py) => {
    const r = Math.floor(2 * y);
    const xs = x + (r & 1 ? 0.5 : 0);
    const bx = fract(xs), by = fract(2 * y);
    const e = Math.min(bx, 1 - bx, 0.5 * by, 0.5 * (1 - by));
    return smooth(0.022, 0.06, e) * (0.86 + 0.14 * hash(wrap(Math.floor(xs), Math.round(px)), wrap(r, Math.round(2 * py)), 7));
  },
  // Wood grain: wavy growth lines along x with fine fibres.
  wood: (x, y, px, py) => {
    const warp = fbm(x, 2 * y, Math.round(px), Math.round(2 * py), 3, 11);
    const ring = fract(6 * y + 1.8 * warp);
    const ridge = Math.pow(1 - Math.abs(2 * ring - 1), 1.6);
    return 0.8 * ridge + 0.2 * valueNoise(3 * x, 30 * y, Math.round(3 * px), Math.round(30 * py), 13);
  },
  // Pebbled leather: small domed cells with creases between them.
  leather: (x, y, px, py) => {
    worley(3 * x, 3 * y, Math.round(3 * px), Math.round(3 * py), 21, 0.6);
    const crease = smooth(0.02, 0.24, F2 - F1);
    const dome = 1 - 0.45 * Math.min(1, F1 * F1 * 1.6);
    return crease * dome * (0.82 + 0.18 * fbm(6 * x, 6 * y, Math.round(6 * px), Math.round(6 * py), 2, 23));
  },
  // Carbon fibre, 2/2 twill: four tows per tile, each passing over two and under two.
  carbon: (x, y) => {
    const X = 4 * x, Y = 4 * y;
    const cx = Math.floor(X), cy = Math.floor(Y);
    const overX = ((cx + cy) & 3) < 2;
    const across = overX ? Y - cy : X - cx, along = overX ? X - cx : Y - cy;
    const prof = Math.sqrt(Math.sin(Math.PI * across));
    return 0.15 + 0.85 * prof * smooth(0, 0.2, along) * smooth(0, 0.2, 1 - along);
  },
  // Rounded ribs, one per tile.
  ribs: (x) => {
    const d = Math.abs(fract(x) - 0.5);
    return d < 0.32 ? 0.5 + 0.5 * Math.cos((Math.PI * d) / 0.32) : 0;
  },
  // Dome dots on a square grid.
  dots: (x, y) => {
    const dx = fract(x) - 0.5, dy = fract(y) - 0.5;
    const r = Math.hypot(dx, dy) / 0.3;
    return r < 1 ? Math.sqrt(1 - r * r) : 0;
  },
  // Voronoi stones: irregular domed stones with joints, one stone per tile on average.
  stones: (x, y, px, py) => {
    worley(x, y, Math.round(px), Math.round(py), 31, 0.6);
    const gap = smooth(0.03, 0.16, F2 - F1);
    const dome = Math.max(0, 1 - 1.3 * F1 * F1);
    return gap * (0.4 + 0.6 * dome) * (0.84 + 0.16 * CELL);
  },
};

/** Period of a pattern along x and y, in tiles (wrapped projections need a whole number of periods around). */
function periods(p: TextureParams): [number, number] {
  if (p.pattern === 'hex') return [1, SQ3];
  if (p.pattern === 'image' && p.image) return [1, p.image.h / p.image.w];
  return [1, 1];
}

function imageFn(img: HeightImage): PatternFn {
  const aspect = img.h / img.w;
  const { w, h, data } = img;
  return (x, y) => {
    const fx = fract(x) * w - 0.5, fy = (1 - fract(y / aspect)) * h - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const sx = fx - x0, sy = fy - y0;
    const c0 = wrap(x0, w), c1 = wrap(x0 + 1, w), r0 = wrap(y0, h), r1 = wrap(y0 + 1, h);
    const a = data[r0 * w + c0], b = data[r0 * w + c1], c = data[r1 * w + c0], d = data[r1 * w + c1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

export function patternFn(p: TextureParams): PatternFn {
  if (p.pattern === 'image') {
    if (!p.image) return () => 0;
    return imageFn(p.image);
  }
  return PATTERN_FN[p.pattern];
}

/** A small square picture of a pattern (0…1 heights), for the pattern buttons. */
export function swatch(p: TextureParams, size: number, tiles = 2): Float32Array {
  const f = patternFn(p);
  const out = new Float32Array(size * size);
  const a = (p.rotation * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  for (let r = 0; r < size; r++)
    for (let q = 0; q < size; q++) {
      const u = ((q + 0.5) / size) * tiles, v = (1 - (r + 0.5) / size) * tiles;
      out[r * size + q] = clamp01(f(c * u - s * v, s * u + c * v, 0, 0));
    }
  return out;
}

// ---------------------------------------------------------------- projection

/** Where the projections are anchored: the input's box, and its mean radii (area-weighted). */
export interface Frame {
  min: [number, number, number];
  centre: [number, number, number];
  /** Mean distance to the axis through the centre, per axis. */
  rCyl: [number, number, number];
  rSph: number;
}

export function frameOf(p: Prepared): Frame {
  const centre: [number, number, number] = [0, 1, 2].map((r) => (p.min[r] + p.max[r]) / 2) as [number, number, number];
  const rc = [0, 0, 0];
  let rs = 0, total = 0;
  const v = p.verts, t = p.tris;
  for (let i = 0; i < t.length; i += 3) {
    const A = triArea(v, t[i], t[i + 1], t[i + 2]);
    if (!A) continue;
    const g = [0, 1, 2].map((r) => (v[t[i] * 3 + r] + v[t[i + 1] * 3 + r] + v[t[i + 2] * 3 + r]) / 3 - centre[r]);
    rc[0] += A * Math.hypot(g[1], g[2]);
    rc[1] += A * Math.hypot(g[0], g[2]);
    rc[2] += A * Math.hypot(g[0], g[1]);
    rs += A * Math.hypot(g[0], g[1], g[2]);
    total += A;
  }
  total ||= 1;
  return { min: [...p.min], centre, rCyl: [rc[0] / total, rc[1] / total, rc[2] / total], rSph: rs / total };
}

/** Height 0…1 at a point with unit normal n. */
type Sampler = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number;

/** Rotation for flat projections. */
function rotated(f: PatternFn, deg: number): (u: number, v: number) => number {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  if (Math.abs(s) < 1e-12) return c > 0 ? (u, v) => f(u, v, 0, 0) : (u, v) => f(-u, -v, 0, 0);
  return (u, v) => f(c * u - s * v, s * u + c * v, 0, 0);
}

/**
 * Pattern for a projection that goes around (cylinder, sphere): u runs once around in `around` tile units, so the
 * pattern must close up. The rotation is whole quarter turns plus a shear (a helix) that keeps it seamless.
 */
function wrapped(f: PatternFn, per: [number, number], deg: number, circumference: number, scale: number): { fn: (u: number, v: number) => number; around: number } {
  const a = ((deg % 360) + 360) % 360;
  const q = Math.round(a / 90) % 4;
  // a − q·90 lies in [−45°, 45°] (360° rounds to q = 0 with r = 0 after the modulo above).
  const r = a - Math.round(a / 90) * 90;
  const sh = Math.tan((r * Math.PI) / 180);
  const axis = q % 2; // the pattern axis the angle runs along
  const n = Math.max(1, Math.round(circumference / (scale * per[axis])));
  const around = n * per[axis];
  const px = axis === 0 ? around : 0, py = axis === 1 ? around : 0;
  const fn = (u: number, v: number) => {
    let x0: number, y0: number;
    if (q === 0) (x0 = u), (y0 = v);
    else if (q === 1) (x0 = -v), (y0 = u);
    else if (q === 2) (x0 = -u), (y0 = -v);
    else (x0 = v), (y0 = -u);
    return axis === 0 ? f(x0 - sh * y0, y0, px, py) : f(x0, y0 + sh * x0, px, py);
  };
  return { fn, around };
}

export function makeSampler(p: TextureParams, fr: Frame): Sampler {
  const f = patternFn(p);
  const s = p.scale;
  const [mx, my, mz] = fr.min;
  const flat = rotated(f, p.rotation);
  const cl = (x: number) => clamp01(x);
  if (p.projection === 'planar') {
    const ax = p.axis;
    return (x, y, z, nx, ny, nz) => {
      const na = Math.abs(ax === 0 ? nx : ax === 1 ? ny : nz);
      const k = smooth(0.2, 0.5, na);
      if (!k) return 0;
      const u = ax === 0 ? y - my : x - mx, v = ax === 2 ? y - my : z - mz;
      return k * cl(flat(u / s, v / s));
    };
  }
  if (p.projection === 'triplanar') {
    return (x, y, z, nx, ny, nz) => {
      let wx = nx * nx, wy = ny * ny, wz = nz * nz;
      wx *= wx;
      wy *= wy;
      wz *= wz;
      let h = 0, sum = 0;
      if (wx > 0.002) {
        h += wx * flat(((nx >= 0 ? 1 : -1) * (y - my)) / s, (z - mz) / s);
        sum += wx;
      }
      if (wy > 0.002) {
        h += wy * flat(((ny >= 0 ? -1 : 1) * (x - mx)) / s, (z - mz) / s);
        sum += wy;
      }
      if (wz > 0.002) {
        h += wz * flat((x - mx) / s, ((nz >= 0 ? 1 : -1) * (y - my)) / s);
        sum += wz;
      }
      return sum ? cl(h / sum) : 0;
    };
  }
  const ax = p.axis, b = (ax + 1) % 3, c = (ax + 2) % 3;
  const per = periods(p);
  const capFlat = (pb: number, pc: number) => flat((pb - fr.min[b]) / s, (pc - fr.min[c]) / s);
  if (p.projection === 'cylinder') {
    const w = wrapped(f, per, p.rotation, 2 * Math.PI * Math.max(fr.rCyl[ax], 1e-3), s);
    return (x, y, z, nx, ny, nz) => {
      const P = [x, y, z], N = [nx, ny, nz];
      const kc = smooth(0.55, 0.85, Math.abs(N[ax]));
      let h = 0;
      if (kc < 1) {
        const th = Math.atan2(P[c] - fr.centre[c], P[b] - fr.centre[b]);
        h += (1 - kc) * w.fn((th / (2 * Math.PI)) * w.around, (P[ax] - fr.min[ax]) / s);
      }
      if (kc > 0) h += kc * capFlat(P[b], P[c]);
      return cl(h);
    };
  }
  // sphere
  const w = wrapped(f, per, p.rotation, 2 * Math.PI * Math.max(fr.rSph, 1e-3), s);
  return (x, y, z) => {
    const P = [x, y, z];
    const da = P[ax] - fr.centre[ax], db = P[b] - fr.centre[b], dc = P[c] - fr.centre[c];
    const r = Math.hypot(da, db, dc) || 1;
    const kp = smooth(0.86, 0.96, Math.abs(da) / r);
    let h = 0;
    if (kp < 1) {
      const th = Math.atan2(dc, db);
      const lat = Math.acos(Math.max(-1, Math.min(1, -da / r))); // 0 at the bottom pole
      h += (1 - kp) * w.fn((th / (2 * Math.PI)) * w.around, (lat * fr.rSph) / s);
    }
    if (kp > 0) h += kp * capFlat(P[b], P[c]);
    return cl(h);
  };
}

// ---------------------------------------------------------------- displacement

/** Per-mesh data reused while only the texture settings change (the live preview). */
export class Surface {
  readonly nv: number;
  readonly nt: number;
  private adjOff?: Int32Array;
  private adjNb?: Int32Array;
  private faceN?: Float64Array;
  private masks = new Map<string, { fixed: Uint8Array; open: Uint8Array; vn: Float32Array }>();
  private smoothed = new Map<string, Float32Array>();
  private weights = new Map<string, Float32Array>();

  constructor(
    readonly verts: Float64Array,
    readonly tris: Uint32Array,
  ) {
    this.nv = verts.length / 3;
    this.nt = tris.length / 3;
  }

  /** Neighbours of every vertex (compressed rows). */
  private adjacency() {
    if (this.adjOff) return { off: this.adjOff, nb: this.adjNb! };
    const t = this.tris, nv = this.nv;
    const off = new Int32Array(nv + 1);
    for (let h = 0; h < t.length; h++) off[t[h] + 1]++;
    for (let i = 0; i < nv; i++) off[i + 1] += off[i];
    const fill = off.slice(0, nv);
    const nb = new Int32Array(t.length);
    for (let h = 0; h < t.length; h++) nb[fill[t[h]]++] = t[h % 3 === 2 ? h - 2 : h + 1];
    this.adjOff = off;
    this.adjNb = nb;
    return { off, nb };
  }

  /** Face normals scaled by twice the face area. */
  private faceNormals(): Float64Array {
    if (this.faceN) return this.faceN;
    const p = this.verts, t = this.tris;
    const fn = new Float64Array(this.nt * 3);
    for (let f = 0; f < this.nt; f++) {
      const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      fn[f * 3] = uy * vz - uz * vy;
      fn[f * 3 + 1] = uz * vx - ux * vz;
      fn[f * 3 + 2] = ux * vy - uy * vx;
    }
    this.faceN = fn;
    return fn;
  }

  /**
   * Faces kept flat by the angle limits; `fixed` = vertices touching one (they never move), `open` = vertices touching
   * a textured face; `vn` = vertex normals from the textured faces only, so the bed face does not tilt its neighbours.
   */
  private mask(bottom: number, top: number) {
    const key = `${bottom}|${top}`;
    const hit = this.masks.get(key);
    if (hit) return hit;
    const fn = this.faceNormals(), t = this.tris;
    const cb = bottom > 0 ? Math.cos((bottom * Math.PI) / 180) : 2, ct = top > 0 ? Math.cos((top * Math.PI) / 180) : 2;
    const fixed = new Uint8Array(this.nv), open = new Uint8Array(this.nv);
    const vn = new Float32Array(this.nv * 3), all = new Float32Array(this.nv * 3);
    for (let f = 0; f < this.nt; f++) {
      const x = fn[f * 3], y = fn[f * 3 + 1], z = fn[f * 3 + 2];
      const l = Math.hypot(x, y, z);
      const nz = l ? z / l : 0;
      const masked = nz < -cb || nz > ct;
      for (let k = 0; k < 3; k++) {
        const v = t[f * 3 + k];
        all[v * 3] += x;
        all[v * 3 + 1] += y;
        all[v * 3 + 2] += z;
        if (masked) fixed[v] = 1;
        else {
          open[v] = 1;
          vn[v * 3] += x;
          vn[v * 3 + 1] += y;
          vn[v * 3 + 2] += z;
        }
      }
    }
    for (let v = 0; v < this.nv; v++) {
      const src = open[v] ? vn : all;
      const x = src[v * 3], y = src[v * 3 + 1], z = src[v * 3 + 2];
      const l = Math.hypot(x, y, z) || 1;
      vn[v * 3] = x / l;
      vn[v * 3 + 1] = y / l;
      vn[v * 3 + 2] = z / l;
    }
    const m = { fixed, open, vn };
    this.masks.set(key, m);
    return m;
  }

  /** Vertex normals averaged with their neighbours `iterations` times (the direction each vertex moves). */
  private smoothNormals(bottom: number, top: number, iterations: number): Float32Array {
    const key = `${bottom}|${top}|${iterations}`;
    const hit = this.smoothed.get(key);
    if (hit) return hit;
    const { open, vn } = this.mask(bottom, top);
    const { off, nb } = this.adjacency();
    let cur = vn.slice(), next = new Float32Array(cur.length);
    for (let it = 0; it < iterations; it++) {
      for (let v = 0; v < this.nv; v++) {
        let x = cur[v * 3], y = cur[v * 3 + 1], z = cur[v * 3 + 2];
        if (open[v])
          for (let k = off[v]; k < off[v + 1]; k++) {
            const u = nb[k];
            if (!open[u]) continue;
            x += cur[u * 3];
            y += cur[u * 3 + 1];
            z += cur[u * 3 + 2];
          }
        const l = Math.hypot(x, y, z) || 1;
        next[v * 3] = x / l;
        next[v * 3 + 1] = y / l;
        next[v * 3 + 2] = z / l;
      }
      [cur, next] = [next, cur];
    }
    this.smoothed.set(key, cur);
    return cur;
  }

  /** 0 on the flat faces, rising smoothly to 1 at `band` mm from them (shortest path along the edges). */
  private ramp(bottom: number, top: number, band: number): Float32Array {
    const key = `${bottom}|${top}|${band}`;
    const hit = this.weights.get(key);
    if (hit) return hit;
    const { fixed } = this.mask(bottom, top);
    const w = new Float32Array(this.nv).fill(1);
    const dist = new Float64Array(this.nv).fill(Infinity);
    // Binary heap of (distance, vertex), stale entries skipped.
    let hk = new Float64Array(1024), hv = new Int32Array(1024), n = 0;
    const push = (d: number, v: number) => {
      if (n === hk.length) {
        const k2 = new Float64Array(n * 2), v2 = new Int32Array(n * 2);
        k2.set(hk);
        v2.set(hv);
        hk = k2;
        hv = v2;
      }
      let i = n++;
      while (i > 0) {
        const pi = (i - 1) >> 1;
        if (hk[pi] <= d) break;
        hk[i] = hk[pi];
        hv[i] = hv[pi];
        i = pi;
      }
      hk[i] = d;
      hv[i] = v;
    };
    const pop = () => {
      const v = hv[0];
      const d = hk[--n], x = hv[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= d) break;
        hk[i] = hk[c];
        hv[i] = hv[c];
        i = c;
      }
      hk[i] = d;
      hv[i] = x;
      return v;
    };
    let any = false;
    for (let v = 0; v < this.nv; v++)
      if (fixed[v]) {
        dist[v] = 0;
        push(0, v);
        any = true;
      }
    if (any && band > 0) {
      const { off, nb } = this.adjacency();
      const p = this.verts;
      while (n) {
        const d0 = hk[0];
        const v = pop();
        if (d0 > dist[v]) continue;
        for (let k = off[v]; k < off[v + 1]; k++) {
          const u = nb[k];
          const d = d0 + Math.hypot(p[u * 3] - p[v * 3], p[u * 3 + 1] - p[v * 3 + 1], p[u * 3 + 2] - p[v * 3 + 2]);
          if (d < dist[u] && d < band) {
            dist[u] = d;
            push(d, u);
          }
        }
      }
      for (let v = 0; v < this.nv; v++) if (dist[v] < band) w[v] = smooth(0, 1, dist[v] / band);
    } else if (any) for (let v = 0; v < this.nv; v++) if (fixed[v]) w[v] = 0;
    this.weights.set(key, w);
    return w;
  }

  /** Displaced vertex positions, and the largest displacement. */
  displace(p: TextureParams, fr: Frame, edge: number, progress?: (f: number) => void): { positions: Float32Array; maxDisp: number } {
    const depth = p.depth;
    const ad = Math.abs(depth);
    // Normals are smoothed over about 1.5 × the depth: inside corners then fan out instead of folding into each other.
    const iterations = Math.max(2, Math.min(30, Math.ceil(((1.5 * ad) / edge) ** 2)));
    const band = Math.max(2 * ad, 2 * edge, 0.5);
    const { vn } = this.mask(p.flatBottom, p.flatTop);
    const ns = this.smoothNormals(p.flatBottom, p.flatTop, iterations);
    const w = this.ramp(p.flatBottom, p.flatTop, band);
    const sample = makeSampler(p, fr);
    const src = this.verts;
    const out = new Float32Array(src.length);
    // With the bed face kept flat nothing may go below it: a downward move is eased off before it reaches the bed
    // (never onto it, so no new triangle lies in the bed plane).
    const zMin = p.flatBottom > 0 ? fr.min[2] : -Infinity;
    let maxDisp = 0;
    const step = Math.max(1, Math.floor(this.nv / 20));
    for (let v = 0; v < this.nv; v++) {
      const i = v * 3;
      const x = src[i], y = src[i + 1], z = src[i + 2];
      let ox = x, oy = y, oz = z;
      if (w[v] > 0 && depth) {
        const h = sample(x, y, z, vn[i], vn[i + 1], vn[i + 2]);
        let d = w[v] * depth * h;
        const drop = -d * ns[i + 2];
        if (drop > 0 && zMin > -Infinity) {
          const room = z - zMin;
          const x2 = room > 0 ? drop / room : Infinity;
          if (x2 > 0.5) d *= (room * (1 - 0.25 / x2)) / drop;
        }
        if (d) {
          ox = x + d * ns[i];
          oy = y + d * ns[i + 1];
          oz = z + d * ns[i + 2];
          const m = Math.hypot(ox - x, oy - y, oz - z);
          if (m > maxDisp) maxDisp = m;
        }
      }
      out[i] = ox;
      out[i + 1] = oy;
      out[i + 2] = oz;
      if (progress && v % step === 0) progress(v / this.nv);
    }
    return { positions: out, maxDisp };
  }
}

/** Everything in one call (tests): prepare, subdivide to the detail's edge length, displace. */
export function texturize(
  soup: Float32Array,
  p: TextureParams,
  opt: { detail?: Detail; edge?: number; maxTris?: number } = {},
): { positions: Float32Array; tris: Uint32Array; prepared: Prepared; edge: number; capped: boolean; maxDisp: number; original: Float64Array } {
  const maxTris = opt.maxTris ?? MAX_TRIANGLES;
  const prepared = prepareSolid(soup, maxTris);
  const sub = subdivideFit(prepared, opt.edge ?? edgeFor(p.scale, opt.detail ?? 'normal'), maxTris);
  const surf = new Surface(sub.verts, sub.tris);
  const r = surf.displace(p, frameOf(prepared), sub.edge);
  return { positions: r.positions, tris: sub.tris, prepared, edge: sub.edge, capped: sub.capped, maxDisp: r.maxDisp, original: sub.verts };
}
