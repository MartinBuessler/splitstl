// Lithophane geometry: a heightmap (thickness per sample, row 0 = top of the image) → closed triangle soup.
// Flat, curved, cylinder (+ optional night-light base), ball and ornament (outline drawn with manifold-3d in 2D) are
// all assembled directly, without 3D booleans. Every output is one closed solid, Z up, in its print orientation.
import type { CrossSection, ManifoldToplevel } from 'manifold-3d';

export type LithoShape = 'flat' | 'curved' | 'cylinder';
export type OrnamentOutline = 'circle' | 'heart' | 'star' | 'rect';

export interface Heightmap {
  cols: number;
  rows: number;
  /** Width and height of the image area, mm (the arc length for curved shapes). */
  W: number;
  H: number;
  thick: Float32Array;
}

/** The photo as darkness 0..1 (1 = dark = thick), row 0 = top. */
export interface Picture {
  cols: number;
  rows: number;
  dark: Float32Array;
}

/** Same mapping for every shape: light areas tmin, dark areas tmax. */
export const thicknessOf = (dark: number, tmin: number, tmax: number) => tmin + dark * (tmax - tmin);

/** Bilinear sample of a picture at u, v ∈ [0, 1] (u left → right, v top → bottom). */
export function samplePicture(p: Picture, u: number, v: number): number {
  const x = Math.min(1, Math.max(0, u)) * (p.cols - 1), y = Math.min(1, Math.max(0, v)) * (p.rows - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(p.cols - 1, x0 + 1), y1 = Math.min(p.rows - 1, y0 + 1);
  const fx = x - x0, fy = y - y0, d = p.dark, c = p.cols;
  const a = d[y0 * c + x0] + (d[y0 * c + x1] - d[y0 * c + x0]) * fx;
  const b = d[y1 * c + x0] + (d[y1 * c + x1] - d[y1 * c + x0]) * fx;
  return a + (b - a) * fy;
}

/** Night-light base under the cylinder: a closed plate with a recess, or a ring with a hole, for an LED tea light. */
export interface LampBase {
  mode: 'recess' | 'hole';
  /** Diameter of the recess or hole, mm. */
  light: number;
}
export const LAMP = { height: 4, recess: 2, lip: 2.5, wall: 0.5 };
/** Smallest image width (the cylinder's circumference) whose inside takes a tea light of diameter `light`. */
export const lampMinWidth = (light: number) => 2 * Math.PI * (light / 2 + LAMP.wall);

const TAU = 2 * Math.PI;

/**
 * Triangulates the flat band between two closed loops around one centre, both listed counter-clockwise (angle
 * increasing along the list), the inner loop inside the outer one. Triangles come out counter-clockwise.
 */
function zip<T>(inner: T[], outer: T[], ang: (p: T) => number, tri: (a: T, b: T, c: T) => void) {
  const a0 = ang(inner[0]);
  const norm = (p: T) => {
    const d = (ang(p) - a0) % TAU;
    return d < 0 ? d + TAU : d;
  };
  const ai = inner.map(norm);
  const raw = outer.map(norm);
  let s = 0;
  for (let k = 1; k < raw.length; k++) if (raw[k] < raw[s]) s = k;
  const out = outer.slice(s).concat(outer.slice(0, s));
  const ao = raw.slice(s).concat(raw.slice(0, s));
  const nI = inner.length, nO = out.length;
  const AI = (k: number) => (k < nI ? ai[k] : TAU + ai[k - nI]);
  const AO = (k: number) => (k < nO ? ao[k] : TAU + ao[k - nO]);
  let i = 0, j = 0;
  while (i < nI || j < nO) {
    if (j >= nO || (i < nI && AI(i + 1) <= AO(j + 1))) {
      tri(inner[i], out[j % nO], inner[(i + 1) % nI]);
      i++;
    } else {
      tri(inner[i % nI], out[j], out[(j + 1) % nO]);
      j++;
    }
  }
}

/** Flips every triangle if the soup encloses a negative volume, so normals point outwards. */
function orient(soup: Float32Array): Float32Array {
  let vol = 0;
  for (let i = 0; i < soup.length; i += 9)
    vol +=
      soup[i] * (soup[i + 4] * soup[i + 8] - soup[i + 5] * soup[i + 7]) -
      soup[i + 1] * (soup[i + 3] * soup[i + 8] - soup[i + 5] * soup[i + 6]) +
      soup[i + 2] * (soup[i + 3] * soup[i + 7] - soup[i + 4] * soup[i + 6]);
  if (vol < 0)
    for (let i = 0; i < soup.length; i += 9)
      for (let k = 0; k < 3; k++) {
        const tmp = soup[i + 3 + k];
        soup[i + 3 + k] = soup[i + 6 + k];
        soup[i + 6 + k] = tmp;
      }
  return soup;
}

/** Flat panel (relief on top, flat back on the bed), curved panel or cylinder (relief outside, optional base). */
export function lithophaneMesh(hm: Heightmap, shape: LithoShape, arcDeg = 120, base?: LampBase | null): Float32Array {
  const { cols, rows, W, H, thick } = hm;
  const n = shape === 'flat' ? 0 : shape === 'cylinder' ? cols : cols - 1;
  const withBase = shape === 'cylinder' && !!base;
  const nB = withBase ? Math.min(720, Math.max(96, Math.round((W + 40) / 0.6))) : 0;
  // Upper bound of the triangle count, to fill a typed array directly.
  const cap = 2 * cols * rows + 8 * (cols + rows) + 16 + (withBase ? 4 * cols + 8 * nB + 64 : 0);
  const out = new Float32Array(cap * 9);
  let o = 0;
  const tri = (a: number[], b: number[], c: number[]) => {
    out[o++] = a[0]; out[o++] = a[1]; out[o++] = a[2];
    out[o++] = b[0]; out[o++] = b[1]; out[o++] = b[2];
    out[o++] = c[0]; out[o++] = c[1]; out[o++] = c[2];
  };
  if (shape === 'flat') {
    const P = (q: number, r: number, top: boolean) => [(q * W) / (cols - 1), H - (r * H) / (rows - 1), top ? thick[r * cols + q] : 0];
    for (let r = 0; r < rows - 1; r++)
      for (let q = 0; q < cols - 1; q++) {
        tri(P(q, r + 1, true), P(q + 1, r + 1, true), P(q + 1, r, true));
        tri(P(q, r + 1, true), P(q + 1, r, true), P(q, r, true));
      }
    for (let q = 0; q < cols - 1; q++) {
      tri(P(q, rows - 1, false), P(q + 1, rows - 1, false), P(q + 1, rows - 1, true));
      tri(P(q, rows - 1, false), P(q + 1, rows - 1, true), P(q, rows - 1, true));
      tri(P(q + 1, 0, false), P(q, 0, false), P(q, 0, true));
      tri(P(q + 1, 0, false), P(q, 0, true), P(q + 1, 0, true));
    }
    for (let r = 0; r < rows - 1; r++) {
      tri(P(0, r, false), P(0, r + 1, false), P(0, r + 1, true));
      tri(P(0, r, false), P(0, r + 1, true), P(0, r, true));
      tri(P(cols - 1, r + 1, false), P(cols - 1, r, false), P(cols - 1, r, true));
      tri(P(cols - 1, r + 1, false), P(cols - 1, r, true), P(cols - 1, r + 1, true));
    }
    // Flat back, triangulated on the boundary vertices only (no T-junctions).
    const B = (q: number, r: number) => P(q, r, false);
    for (let q = 0; q < cols - 1; q++) tri(B(0, rows - 2), B(q + 1, rows - 1), B(q, rows - 1));
    tri(B(0, rows - 2), B(cols - 1, rows - 2), B(cols - 1, rows - 1));
    for (let r = 1; r < rows - 2; r++) {
      tri(B(0, r), B(cols - 1, r + 1), B(0, r + 1));
      tri(B(0, r), B(cols - 1, r), B(cols - 1, r + 1));
    }
    for (let q = 0; q < cols - 1; q++) tri(B(cols - 1, 1), B(q, 0), B(q + 1, 0));
    tri(B(cols - 1, 1), B(0, 1), B(0, 0));
  } else {
    const full = shape === 'cylinder';
    const arc = full ? 2 * Math.PI : (Math.min(300, Math.max(30, arcDeg)) * Math.PI) / 180;
    const R = W / arc;
    const th = (q: number) => -Math.PI / 2 - arc / 2 + (q / n) * arc;
    const O = (q: number, r: number) => {
      const rad = R + thick[r * cols + (q % cols)];
      const a = th(q % (full ? cols : Infinity));
      return [rad * Math.cos(a), rad * Math.sin(a), r === rows - 1 ? 0 : H - (r * H) / (rows - 1)];
    };
    const I = (q: number, top: boolean) => {
      const a = th(q % (full ? cols : Infinity));
      return [R * Math.cos(a), R * Math.sin(a), top ? H : 0];
    };
    const last = full ? cols : cols - 1;
    for (let q = 0; q < last; q++) {
      for (let r = 0; r < rows - 1; r++) {
        tri(O(q, r + 1), O(q + 1, r + 1), O(q + 1, r));
        tri(O(q, r + 1), O(q + 1, r), O(q, r));
      }
      tri(I(q, false), I(q, true), I(q + 1, true));
      tri(I(q, false), I(q + 1, true), I(q + 1, false));
      tri(O(q, 0), O(q + 1, 0), I(q + 1, true));
      tri(O(q, 0), I(q + 1, true), I(q, true));
      if (!withBase) {
        tri(O(q + 1, rows - 1), O(q, rows - 1), I(q, false));
        tri(O(q + 1, rows - 1), I(q, false), I(q + 1, false));
      }
    }
    if (!full) {
      // End walls, fanned from the inner bottom corner.
      for (const [q, s] of [[0, 1], [cols - 1, -1]] as const) {
        for (let r = 0; r < rows - 1; r++) (s > 0 ? tri(I(q, false), O(q, r + 1), O(q, r)) : tri(I(q, false), O(q, r), O(q, r + 1)));
        s > 0 ? tri(I(q, false), O(q, 0), I(q, true)) : tri(I(q, false), I(q, true), O(q, 0));
      }
    }
    if (withBase) {
      // The tube stands on a disc: its bottom rings are zipped into the disc's top face, so the lamp is one solid.
      let tBottom = 0;
      for (let q = 0; q < cols; q++) tBottom = Math.max(tBottom, thick[(rows - 1) * cols + q]);
      const Rb = R + tBottom + LAMP.lip;
      const Rp = Math.max(1, Math.min(base!.light / 2, R - LAMP.wall));
      const hb = LAMP.height, dp = base!.mode === 'recess' ? LAMP.recess : hb;
      const ring = (r: number, z: number) =>
        Array.from({ length: nB }, (_, k) => [r * Math.cos(th(0) + (k * TAU) / nB), r * Math.sin(th(0) + (k * TAU) / nB), z]);
      const ang = (p: number[]) => Math.atan2(p[1], p[0]);
      const tubeIn = Array.from({ length: cols }, (_, q) => I(q, false));
      const tubeOut = Array.from({ length: cols }, (_, q) => O(q, rows - 1));
      const pTop = ring(Rp, 0), pBot = ring(Rp, -dp), bTop = ring(Rb, 0), bBot = ring(Rb, -hb);
      zip(pTop, tubeIn, ang, tri); // top face inside the tube
      zip(tubeOut, bTop, ang, tri); // lip around the tube
      for (let k = 0; k < nB; k++) {
        const k1 = (k + 1) % nB;
        tri(bTop[k], bBot[k], bTop[k1]); // outer wall
        tri(bTop[k1], bBot[k], bBot[k1]);
        tri(pTop[k], pTop[k1], pBot[k]); // recess or hole wall, facing the axis
        tri(pTop[k1], pBot[k1], pBot[k]);
      }
      if (base!.mode === 'recess') {
        const floor = [0, 0, -dp], under = [0, 0, -hb];
        for (let k = 0; k < nB; k++) {
          tri(floor, pBot[k], pBot[(k + 1) % nB]);
          tri(under, bBot[(k + 1) % nB], bBot[k]);
        }
      } else zip(pBot, bBot, ang, (a, b, c) => tri(a, c, b)); // bottom ring, facing down
    }
  }
  const soup = out.subarray(0, o);
  if (withBase) for (let i = 2; i < soup.length; i += 3) soup[i] += LAMP.height; // resting on z = 0
  return orient(soup);
}

// ---------------------------------------------------------------------------------------------------------------
// Ornament and ball: they sample the picture themselves, at the density they need.

export interface ShapeOptions {
  tmin: number;
  tmax: number;
  /** Frame width (ornament) or margin around the picture (ball), mm. */
  border: number;
  /** Sample spacing, mm. */
  res: number;
  maxSamples: number;
  /** Width / height of the photo. */
  aspect: number;
  /** The photo at cols × rows samples. */
  picture: (cols: number, rows: number) => Picture;
}

export interface ShapeMesh {
  soup: Float32Array;
  /** Bounding box, mm. */
  size: [number, number, number];
  /** Thickness map of the picture area, for the backlit preview (areas outside the picture are tmax or more). */
  light: Heightmap;
}

/** Indexed mesh under construction (shared vertices are bit-identical by construction). */
class Builder {
  p: number[] = [];
  t: number[] = [];
  v(x: number, y: number, z: number): number {
    this.p.push(x, y, z);
    return this.p.length / 3 - 1;
  }
  tri = (a: number, b: number, c: number) => {
    this.t.push(a, b, c);
  };
  /** Triangle soup, every z shifted by dz. */
  soup(dz = 0): Float32Array {
    const out = new Float32Array(this.t.length * 3), p = this.p;
    for (let i = 0; i < this.t.length; i++) {
      const v = this.t[i] * 3;
      out[i * 3] = p[v];
      out[i * 3 + 1] = p[v + 1];
      out[i * 3 + 2] = p[v + 2] + dz;
    }
    return out;
  }
}

export interface BallOptions extends ShapeOptions {
  /** Outer diameter, mm. */
  D: number;
  /** Diameter of the tea-light opening at the bottom, mm. */
  opening: number;
  loop: boolean;
}

/** Hanging tab on top of the ball: a fin with a round hole, standing on a small flat cap. */
export const BALL_TAB = { hole: 2.5, wall: 2.2, under: 2, thick: 3.2 };

/**
 * Christmas ball: the picture wraps the front of a sphere keeping its proportions (a panorama goes all the way round),
 * between a 45° flared foot around the tea-light opening and a small flat cap carrying the hanging tab.
 * Prints opening down without supports. The rest of the shell is opaque (at least 2 mm thick).
 */
export function ballMesh(o: BallOptions): ShapeMesh & { opening: number } {
  const tmin = Math.max(0.8, o.tmin), tmax = Math.max(tmin + 0.2, o.tmax);
  const tf = Math.max(tmax, 2);
  const Ro = Math.max(20, o.D / 2), R = Ro - tf;
  const rh = Math.min(Math.max(3, o.opening / 2), 0.72 * R);
  const zc = -Math.sqrt(R * R - rh * rh);
  // Below 45° the outside follows the tangent cone down to the bed: nothing overhangs more than 45°.
  const cone = zc < -Ro * Math.SQRT1_2;
  const phiS = cone ? -Math.PI / 4 : Math.asin(zc / Ro);
  const tabHalf = BALL_TAB.hole + BALL_TAB.wall;
  const rc = o.loop ? Math.hypot(tabHalf, BALL_TAB.thick / 2) + 1.5 : 3;
  const phiCap = Math.acos(rc / Ro);
  const zt = Ro * Math.sin(phiCap);

  type Col = { a: number; u: number };
  type Row = { a: number; v: number };
  const layout = (step: number) => {
    const d = step / Ro;
    const sp = Math.max(d, (1.5 * Math.PI) / 180);
    const m = Math.max(Math.max(1.5, o.border) / Ro, 2.5 * d);
    const phiA = phiS + m, phiB = Math.min((55 * Math.PI) / 180, phiCap) - m;
    let Phi = Math.max(4 * d, phiB - phiA), Lam = o.aspect * Phi;
    let full = false;
    if (Lam > TAU - 4 * d) {
      Lam = TAU;
      Phi = Math.min(Phi, TAU / o.aspect);
      full = true;
    }
    const mid = (phiA + phiB) / 2, lo = mid - Phi / 2, hi = mid + Phi / 2;
    const lamL = -Math.PI / 2 - Lam / 2;
    const cols: Col[] = [];
    if (full) {
      const n = Math.max(24, Math.ceil(TAU / d));
      for (let j = 0; j < n; j++) cols.push({ a: lamL + (j * TAU) / n, u: j / n });
    } else {
      const n = Math.max(2, Math.ceil(Lam / d));
      for (let j = 0; j <= n; j++) cols.push({ a: lamL + (j * Lam) / n, u: j / n });
      const g0 = lamL + Lam + d, g1 = lamL - d + TAU;
      const k = Math.max(1, Math.ceil((g1 - g0) / sp));
      for (let j = 0; j <= k; j++) cols.push({ a: g0 + ((g1 - g0) * j) / k, u: -1 });
    }
    const rows: Row[] = [];
    const span = (a0: number, a1: number) => {
      const k = Math.max(1, Math.ceil((a1 - a0) / sp));
      for (let i = 0; i <= k; i++) rows.push({ a: a0 + ((a1 - a0) * i) / k, v: -1 });
    };
    span(phiS, lo - d);
    const nH = Math.max(2, Math.ceil(Phi / d));
    for (let i = 0; i <= nH; i++) rows.push({ a: lo + (i * Phi) / nH, v: 1 - i / nH });
    span(hi + d, phiCap);
    return { cols, rows, Lam, Phi };
  };
  let step = Math.max(0.1, o.res);
  let L = layout(step);
  for (let k = 0; k < 6 && L.cols.length * L.rows.length > o.maxSamples; k++) {
    step *= Math.sqrt((L.cols.length * L.rows.length) / o.maxSamples) * 1.02;
    L = layout(step);
  }
  const { cols, rows } = L;
  const N = cols.length, M = rows.length;
  const pic = o.picture(
    Math.max(2, Math.min(4096, Math.round((L.Lam * Ro) / step))),
    Math.max(2, Math.min(4096, Math.round((L.Phi * Ro) / step))),
  );

  const b = new Builder();
  const tri = b.tri;
  // Outer surface, from the bottom row to the cap row.
  const outer = new Int32Array(N * M);
  const lightCols = cols.filter((c) => c.u >= 0).length, lightRows = rows.filter((r) => r.v >= 0).length;
  const light = new Float32Array(lightCols * lightRows);
  let lr = lightRows - 1;
  for (let i = 0; i < M; i++) {
    const r = rows[i];
    const cp = Math.cos(r.a), sn = Math.sin(r.a);
    let lc = 0;
    for (let j = 0; j < N; j++) {
      const c = cols[j];
      let x: number, y: number, z: number;
      if (i === M - 1) {
        x = rc * Math.cos(c.a);
        y = rc * Math.sin(c.a);
        z = zt;
      } else if (i === 0 && !cone) {
        const rr = Math.sqrt(Ro * Ro - zc * zc);
        x = rr * Math.cos(c.a);
        y = rr * Math.sin(c.a);
        z = zc;
      } else {
        let t = tf;
        if (r.v >= 0 && c.u >= 0) {
          t = thicknessOf(samplePicture(pic, c.u, r.v), tmin, tmax);
          light[lr * lightCols + lc++] = t;
        }
        const rho = R + t;
        x = rho * cp * Math.cos(c.a);
        y = rho * cp * Math.sin(c.a);
        z = rho * sn;
      }
      outer[i * N + j] = b.v(x, y, z);
    }
    if (r.v >= 0) lr--;
  }
  const quad = (a: number, bb: number, c: number, d: number) => {
    tri(a, bb, c);
    tri(a, c, d);
  };
  for (let i = 0; i < M - 1; i++)
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      quad(outer[i * N + j], outer[i * N + j1], outer[(i + 1) * N + j1], outer[(i + 1) * N + j]);
    }
  let bed = Array.from(outer.subarray(0, N));
  if (cone) {
    const rb = zc + Math.SQRT2 * Ro;
    const ring = cols.map((c) => b.v(rb * Math.cos(c.a), rb * Math.sin(c.a), zc));
    for (let j = 0; j < N; j++) quad(ring[j], ring[(j + 1) % N], outer[(j + 1) % N], outer[j]);
    bed = ring;
  }
  // Inner sphere (smooth, coarser), from the opening rim to the pole.
  const nIn = Math.max(48, Math.round((TAU * R) / 1.2));
  const phiIr = Math.asin(zc / R);
  const kIn = Math.max(8, Math.ceil(((Math.PI / 2 - phiIr) * R) / 1.2));
  const inner: number[][] = [];
  for (let i = 0; i < kIn; i++) {
    const ph = phiIr + (i * (Math.PI / 2 - phiIr)) / kIn;
    const rr = i === 0 ? rh : R * Math.cos(ph), z = i === 0 ? zc : R * Math.sin(ph);
    inner.push(Array.from({ length: nIn }, (_, k) => b.v(rr * Math.cos(-Math.PI / 2 + (k * TAU) / nIn), rr * Math.sin(-Math.PI / 2 + (k * TAU) / nIn), z)));
  }
  const pole = b.v(0, 0, R);
  for (let i = 0; i < kIn; i++)
    for (let k = 0; k < nIn; k++) {
      const k1 = (k + 1) % nIn;
      if (i === kIn - 1) tri(inner[i][k], pole, inner[i][k1]);
      else {
        tri(inner[i][k], inner[i + 1][k1], inner[i][k1]);
        tri(inner[i][k], inner[i + 1][k], inner[i + 1][k1]);
      }
    }
  const P = b.p;
  const angXY = (v: number) => Math.atan2(P[v * 3 + 1], P[v * 3]);
  // Bed ring between the opening and the foot, facing down.
  zip(inner[0], bed, angXY, (a, bb, c) => tri(a, c, bb));
  // Flat cap, and the hanging tab on it.
  const top = Array.from(outer.subarray((M - 1) * N, M * N));
  if (!o.loop) {
    const c = b.v(0, 0, zt);
    for (let j = 0; j < N; j++) tri(c, top[j], top[(j + 1) % N]);
  } else {
    const w = tabHalf, hn = BALL_TAB.hole + BALL_TAB.under, ty = BALL_TAB.thick / 2;
    // Outline of the fin in (x, h), counter-clockwise: bottom edge, right side, arch, left side.
    const prof: [number, number][] = [];
    const nb = 8, ns = 4, na = 20, nh = 32;
    for (let k = 0; k < nb; k++) prof.push([-w + (2 * w * k) / nb, 0]);
    for (let k = 0; k < ns; k++) prof.push([w, (hn * k) / ns]);
    for (let k = 0; k < na; k++) prof.push([w * Math.cos((Math.PI * k) / na), hn + w * Math.sin((Math.PI * k) / na)]);
    for (let k = 0; k < ns; k++) prof.push([-w, hn - (hn * k) / ns]);
    const hole: [number, number][] = Array.from({ length: nh }, (_, k) => [BALL_TAB.hole * Math.cos((k * TAU) / nh), hn + BALL_TAB.hole * Math.sin((k * TAU) / nh)]);
    const F = prof.map(([x, h]) => b.v(x, -ty, zt + h)), Bk = prof.map(([x, h]) => b.v(x, ty, zt + h));
    const HF = hole.map(([x, h]) => b.v(x, -ty, zt + h)), HB = hole.map(([x, h]) => b.v(x, ty, zt + h));
    const np = prof.length;
    // Front (−y) and back faces: the band between the hole and the outline. Ids: outline k ≥ 0, hole −(k + 1).
    const pt = (id: number) => (id >= 0 ? prof[id] : hole[-id - 1]);
    const angFin = (id: number) => Math.atan2(pt(id)[1] - hn, pt(id)[0]);
    const front = (id: number) => (id >= 0 ? F[id] : HF[-id - 1]);
    const back = (id: number) => (id >= 0 ? Bk[id] : HB[-id - 1]);
    zip(
      hole.map((_, k) => -(k + 1)),
      prof.map((_, k) => k),
      angFin,
      (a, bb, c) => {
        tri(front(a), front(bb), front(c));
        tri(back(a), back(c), back(bb));
      },
    );
    for (let k = nb; k < np; k++) {
      const k1 = (k + 1) % np;
      tri(F[k], Bk[k], Bk[k1]);
      tri(F[k], Bk[k1], F[k1]);
    }
    for (let k = 0; k < nh; k++) {
      const k1 = (k + 1) % nh;
      tri(HF[k], HB[k1], HB[k]);
      tri(HF[k], HF[k1], HB[k1]);
    }
    // Cap: the band between the fin's footprint and the top row of the sphere.
    const foot = [...F.slice(0, nb + 1), ...Bk.slice(0, nb + 1).reverse()];
    zip(foot, top, angXY, tri);
  }
  const soup = orient(b.soup(-zc));
  const height = (o.loop ? zt + BALL_TAB.hole + BALL_TAB.under + tabHalf : zt) - zc;
  return {
    soup,
    size: [2 * Ro, 2 * Ro, height],
    light: { cols: lightCols, rows: lightRows, W: L.Lam * Ro, H: L.Phi * Ro, thick: light },
    opening: 2 * rh,
  };
}

export interface OrnamentOptions extends ShapeOptions {
  outline: OrnamentOutline;
  /** Width of the outline (without the loop), mm. */
  W: number;
  /** Hanging loop at the top (default true); without it, a framed flat lithophane (heart, rounded frame, circle). */
  loop?: boolean;
}

/** Hanging loop of the ornament: hole radius, ring wall, clearance to the outline, fillet where it joins. */
export const ORNAMENT_LOOP = { hole: 2.5, wall: 2.5, gap: 0.8, fillet: 1.5 };

/**
 * Christmas ornament: a flat lithophane cut to a circle, heart, star or rounded rectangle (the photo's proportions),
 * inside a solid raised frame, with a ring at the top for a ribbon (or without it: a framed flat lithophane).
 * Prints lying flat, relief up. The photo covers the window (centred, cropped to fit).
 * manifold-3d draws the outlines (2D); the solid is assembled directly: marching squares cut the picture to the
 * window, whose edge becomes the frame's inner wall, and the flat faces are triangulated. No 3D boolean, so the
 * preview stays fast.
 */
export function ornamentMesh(wasm: ManifoldToplevel, o: OrnamentOptions): ShapeMesh {
  const owned: { delete(): void }[] = [];
  const k = <T extends { delete(): void }>(x: T): T => {
    owned.push(x);
    return x;
  };
  try {
    const { CrossSection } = wasm;
    const W = Math.max(30, o.W);
    const tmin = Math.max(0.2, o.tmin), tmax = Math.max(tmin + 0.2, o.tmax);
    const Tf = Math.max(tmax + 1, 2.5);
    const frameW = Math.max(2, o.border);
    const segs = Math.min(360, Math.max(72, Math.round(W * 2)));
    const round = (cs: CrossSection, r: number, convex: boolean) =>
      convex ? k(k(cs.offset(-r, 'Round', 2, segs)).offset(r, 'Round', 2, segs)) : k(k(cs.offset(r, 'Round', 2, segs)).offset(-r, 'Round', 2, segs));
    let shape: CrossSection;
    if (o.outline === 'heart') {
      // Square on its corner and two circles on its upper sides: a 90° notch that takes the loop.
      const s = W / (1 + Math.SQRT1_2), c = s / (2 * Math.SQRT2);
      const sq = k(k(CrossSection.square([s, s], true)).rotate(45));
      const left = k(k(CrossSection.circle(s / 2, segs)).translate([-c, c]));
      const right = k(k(CrossSection.circle(s / 2, segs)).translate([c, c]));
      shape = round(k(k(sq.add(left)).add(right)), 0.04 * W, true);
    } else if (o.outline === 'star') {
      const Rs = W / (2 * Math.cos(Math.PI / 10));
      const pts: [number, number][] = Array.from({ length: 10 }, (_, i) => {
        const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.5 * Rs : Rs;
        return [r * Math.cos(a), r * Math.sin(a)];
      });
      shape = round(round(k(new CrossSection([pts], 'Positive')), 0.05 * W, true), 0.03 * W, false);
    } else if (o.outline === 'rect') {
      const h = W / Math.min(4, Math.max(0.25, o.aspect));
      shape = round(k(CrossSection.square([W, h], true)), 0.06 * Math.min(W, h), true);
    } else shape = k(CrossSection.circle(W / 2, segs));
    // Centred, and exactly W wide (rounding the star's tips takes some width off).
    const b0 = shape.bounds();
    shape = k(k(shape.translate([-(b0.min[0] + b0.max[0]) / 2, -(b0.min[1] + b0.max[1]) / 2])).scale(W / (b0.max[0] - b0.min[0])));
    const bb = shape.bounds();
    const win = k(shape.offset(-frameW, 'Round', 2, segs));
    if (win.isEmpty()) throw new Error('ornament_too_small');

    // Loop: the hole clears the outline by `gap`, the ring overlaps it and is filleted in.
    let outline: CrossSection;
    if (o.loop === false) outline = k(shape.simplify(1e-3));
    else {
      const { hole, wall, gap, fillet } = ORNAMENT_LOOP;
      const strip = k(k(CrossSection.square([1, bb.max[1] - bb.min[1] + 2], true)).translate([0, (bb.max[1] + bb.min[1]) / 2]));
      let yc = k(shape.intersect(strip)).bounds().max[1] + hole + gap;
      const probe = k(CrossSection.circle(hole + gap, 48));
      for (let i = 0; i < 200; i++) {
        const p = probe.translate([0, yc]);
        const hit = shape.intersect(p);
        const area = hit.area();
        hit.delete();
        p.delete();
        if (area < 1e-3) break;
        yc += 0.25;
      }
      const ring = k(k(CrossSection.circle(hole + wall, 64)).translate([0, yc]));
      const holeCs = k(k(CrossSection.circle(hole, 48)).translate([0, yc]));
      outline = k(k(round(k(shape.add(ring)), fillet, false).subtract(holeCs)).simplify(1e-3));
    }
    const outerPolys = outline.toPolygons() as [number, number][][];
    const winPolys = win.toPolygons() as [number, number][][];

    // Grid over the window (y up), nudged so that no sample sits exactly on the window's edge.
    const wb = win.bounds();
    const bw = wb.max[0] - wb.min[0], bh = wb.max[1] - wb.min[1];
    let step = Math.max(0.1, o.res);
    let nx = Math.ceil(bw / step) + 4, ny = Math.ceil(bh / step) + 4;
    if (nx * ny > o.maxSamples) {
      step *= Math.sqrt((nx * ny) / o.maxSamples);
      nx = Math.ceil(bw / step) + 4;
      ny = Math.ceil(bh / step) + 4;
    }
    const gx = wb.min[0] - 1.637 * step, gy = wb.min[1] - 1.291 * step;
    const X = (i: number) => gx + i * step, Y = (j: number) => gy + j * step;
    const imgW = Math.max(bw, bh * o.aspect), imgH = imgW / o.aspect;
    const cx = (wb.min[0] + wb.max[0]) / 2, cy = (wb.min[1] + wb.max[1]) / 2;
    const pic = o.picture(Math.max(2, Math.min(4096, Math.round(imgW / step))), Math.max(2, Math.min(4096, Math.round(imgH / step))));
    const thickAt = (x: number, y: number) => thicknessOf(samplePicture(pic, (x - cx + imgW / 2) / imgW, (cy + imgH / 2 - y) / imgH), tmin, tmax);

    // Inside flags (even-odd, one scanline per row) and where the window's edge crosses the grid lines.
    const segsW: number[] = [];
    for (const p of winPolys) for (let i = 0; i < p.length; i++) segsW.push(p[i][0], p[i][1], p[(i + 1) % p.length][0], p[(i + 1) % p.length][1]);
    const cut = (along: 0 | 1, at: number) => {
      // Crossings of the line (y = at if along = 0, x = at if along = 1) with the window edges, sorted.
      const out: number[] = [];
      for (let e = 0; e < segsW.length; e += 4) {
        const a0 = segsW[e + 1 - along], a1 = segsW[e + 3 - along], b0 = segsW[e + along], b1 = segsW[e + 2 + along];
        if (a0 <= at !== a1 <= at) out.push(b0 + ((at - a0) * (b1 - b0)) / (a1 - a0));
      }
      return out.sort((p, q) => p - q);
    };
    const inside = new Uint8Array(nx * ny);
    const hx = new Float64Array(nx * ny).fill(NaN), vy = new Float64Array(nx * ny).fill(NaN);
    for (let j = 0; j < ny; j++) {
      const xs = cut(0, Y(j));
      let c = 0;
      for (let i = 0; i < nx; i++) {
        while (c < xs.length && xs[c] < X(i)) c++;
        inside[j * nx + i] = c & 1;
        if (i > 0 && inside[j * nx + i] !== inside[j * nx + i - 1]) {
          const x = xs.find((v) => v >= X(i - 1) && v < X(i));
          hx[j * nx + i - 1] = x ?? (X(i - 1) + X(i)) / 2;
        }
      }
    }
    for (let i = 0; i < nx; i++) {
      let ys: number[] | null = null;
      for (let j = 0; j + 1 < ny; j++)
        if (inside[j * nx + i] !== inside[(j + 1) * nx + i]) {
          ys ??= cut(1, X(i));
          const y = ys.find((v) => v >= Y(j) && v < Y(j + 1));
          vy[j * nx + i] = y ?? (Y(j) + Y(j + 1)) / 2;
        }
    }

    const b = new Builder();
    const tri = b.tri;
    const top = new Int32Array(nx * ny).fill(-1);
    const light = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const t = inside[j * nx + i] ? thickAt(X(i), Y(j)) : Tf;
        light[(ny - 1 - j) * nx + i] = t;
        if (inside[j * nx + i]) top[j * nx + i] = b.v(X(i), Y(j), t);
      }
    // Edge crossings: key = 2 × grid index (+1 for vertical edges); each has a vertex on the picture and one at the frame top.
    const crossTop = new Map<number, number>(), crossFrame = new Map<number, number>(), crossXY = new Map<number, [number, number]>();
    const cross = (key: number) => {
      if (!crossTop.has(key)) {
        const g = key >> 1, i = g % nx, j = (g - i) / nx;
        const x = key & 1 ? X(i) : hx[g], y = key & 1 ? vy[g] : Y(j);
        crossTop.set(key, b.v(x, y, thickAt(x, y)));
        crossFrame.set(key, b.v(x, y, Tf));
        crossXY.set(key, [x, y]);
      }
      return key;
    };
    const next = new Map<number, number>();
    type Item = { corner: number } | { key: number };
    const vert = (it: Item) => ('corner' in it ? it.corner : crossTop.get(it.key)!);
    const centreInside = (x: number, y: number) => {
      let c = 0;
      for (const v of cut(0, y)) if (v < x) c++;
      return (c & 1) === 1;
    };
    for (let j = 0; j + 1 < ny; j++)
      for (let i = 0; i + 1 < nx; i++) {
        const g = j * nx + i;
        const fa = inside[g], fb = inside[g + 1], fc = inside[g + nx + 1], fd = inside[g + nx];
        if (!fa && !fb && !fc && !fd) continue;
        const A = top[g], B = top[g + 1], C = top[g + nx + 1], D = top[g + nx];
        if (fa && fb && fc && fd) {
          tri(A, B, C);
          tri(A, C, D);
          continue;
        }
        // Walk round the cell counter-clockwise: inside corners and crossings.
        const walk: Item[] = [];
        if (fa) walk.push({ corner: A });
        if (fa !== fb) walk.push({ key: cross(2 * g) });
        if (fb) walk.push({ corner: B });
        if (fb !== fc) walk.push({ key: cross(2 * (g + 1) + 1) });
        if (fc) walk.push({ corner: C });
        if (fc !== fd) walk.push({ key: cross(2 * (g + nx)) });
        if (fd) walk.push({ corner: D });
        if (fd !== fa) walk.push({ key: cross(2 * g + 1) });
        const polys: Item[][] = [];
        if (fa === fc && fb === fd && !centreInside(X(i) + step / 2, Y(j) + step / 2)) {
          // Saddle with the centre outside: two separate corners.
          const at = walk.findIndex((it) => 'corner' in it);
          const w = walk.slice(at).concat(walk.slice(0, at));
          polys.push([w[5], w[0], w[1]], w.slice(2, 5));
        } else polys.push(walk);
        for (const p of polys) {
          for (let m = 1; m + 1 < p.length; m++) tri(vert(p[0]), vert(p[m]), vert(p[m + 1]));
          for (let m = 0; m < p.length; m++) {
            const s = p[m], e = p[(m + 1) % p.length];
            if ('key' in s && 'key' in e) {
              // Window edge (inside on the left): the frame's inner wall rises from the picture to the frame top.
              next.set(s.key, e.key);
              const at = crossTop.get(s.key)!, bt = crossTop.get(e.key)!, af = crossFrame.get(s.key)!, bf = crossFrame.get(e.key)!;
              tri(at, af, bf);
              tri(at, bf, bt);
            }
          }
        }
      }
    // Window edge loops (counter-clockwise round the window), reversed into holes of the frame top.
    const holes: number[][] = [];
    const seen = new Set<number>();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const loop: number[] = [];
      for (let key = start; !seen.has(key); key = next.get(key)!) {
        seen.add(key);
        loop.push(key);
      }
      holes.push(loop.reverse());
    }
    // Outline (outer contours counter-clockwise, the loop's hole clockwise): walls, frame top and bottom.
    const lo = outerPolys.map((p) => p.map(([x, y]) => b.v(x, y, 0)));
    const hi = outerPolys.map((p) => p.map(([x, y]) => b.v(x, y, Tf)));
    outerPolys.forEach((p, n) => {
      for (let m = 0; m < p.length; m++) {
        const m1 = (m + 1) % p.length;
        tri(lo[n][m], hi[n][m1], hi[n][m]);
        tri(lo[n][m], lo[n][m1], hi[n][m1]);
      }
    });
    const P = b.p;
    const flat = (ids: number[], polys: [number, number][][], up: boolean) => {
      for (const [a, c, d] of wasm.triangulate(polys)) {
        const [va, vb, vc] = [ids[a], ids[c], ids[d]];
        const z = (P[vb * 3] - P[va * 3]) * (P[vc * 3 + 1] - P[va * 3 + 1]) - (P[vb * 3 + 1] - P[va * 3 + 1]) * (P[vc * 3] - P[va * 3]);
        if (z > 0 === up) tri(va, vb, vc);
        else tri(va, vc, vb);
      }
    };
    flat(hi.flat().concat(holes.flat().map((key) => crossFrame.get(key)!)), outerPolys.concat(holes.map((h) => h.map((key) => crossXY.get(key)!))), true);
    flat(lo.flat(), outerPolys, false);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of outerPolys)
      for (const [x, y] of p) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    return {
      soup: orient(b.soup()),
      size: [x1 - x0, y1 - y0, Tf],
      light: { cols: nx, rows: ny, W: (nx - 1) * step, H: (ny - 1) * step, thick: light },
    };
  } finally {
    for (const x of owned.reverse())
      try {
        x.delete();
      } catch {
        /* already freed */
      }
  }
}
