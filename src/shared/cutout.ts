// Tool outlines from a photo, without any model: find the white sheet of paper, undo the perspective (homography from
// its four corners, the sheet gives the scale), find the dark or coloured objects on it (local background estimate,
// threshold, morphology) and trace their outlines in mm (marching squares). The same steps work on a plain silhouette
// image once its scale is known. Pure functions on RGBA pixels: the browser runs them on the visitor's photo (nothing is
// uploaded), and scripts/test-gridfinity.ts runs them on a synthetic photo.

export type Pt = [number, number];
/** Sheet corners in image pixels (continuous coordinates, pixel centres at +0.5): top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];

export interface Img {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, rows top to bottom. */
  data: Uint8ClampedArray | Uint8Array;
}

/** Paper sizes in mm (short side, long side). */
export const PAPERS = { a4: [210, 297], letter: [215.9, 279.4] } as const;
export type Paper = keyof typeof PAPERS;

export interface Outline {
  /** Closed outline in mm, sheet coordinates (x right, y down), no repeated last point. */
  ring: Pt[];
  /** mm² */
  area: number;
  centroid: Pt;
  /** [x0, y0, x1, y1] in mm. */
  bbox: [number, number, number, number];
  /** Sides of the smallest rectangle around the outline (long, short), mm. */
  length: number;
  width: number;
}

export interface OutlineOptions {
  /** Pixels per mm of the image (the rectified sheet, or the silhouette at its real size). */
  pxPerMm: number;
  /** How much darker than the paper a pixel must be to count as an object, 0.05..0.6 (default 0.25). */
  sensitivity?: number;
  /** Band along the image border that is ignored, mm (default 3; objects touching it are dropped). 0 for silhouettes. */
  border?: number;
  /** Smallest outline kept, mm² (default 20). */
  minArea?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------------------------------------------------
// Sheet corners

/** Box-filter reduction by an integer factor. */
export function downsample(img: Img, f: number): Img {
  const w = Math.max(1, Math.floor(img.width / f)), h = Math.max(1, Math.floor(img.height / f));
  const out = new Uint8ClampedArray(w * h * 4);
  const src = img.data, W = img.width;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < f; dy++) {
        let o = ((y * f + dy) * W + x * f) * 4;
        for (let dx = 0; dx < f; dx++, o += 4) {
          r += src[o];
          g += src[o + 1];
          b += src[o + 2];
          a += src[o + 3];
        }
      }
      const k = f * f, o = (y * w + x) * 4;
      out[o] = r / k;
      out[o + 1] = g / k;
      out[o + 2] = b / k;
      out[o + 3] = a / k;
    }
  return { width: w, height: h, data: out };
}

function otsu(hist: Float64Array): number {
  let total = 0, sumAll = 0;
  for (let i = 0; i < 256; i++) {
    total += hist[i];
    sumAll += i * hist[i];
  }
  let wB = 0, sumB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const v = wB * wF * (mB - mF) ** 2;
    if (v > best) {
      best = v;
      t = i;
    }
  }
  return t;
}

/** Andrew's monotone chain, counter-clockwise in y-down image coordinates seen as y-up (i.e. clockwise on screen). */
function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

const triArea = (a: Pt, b: Pt, c: Pt) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;

/** Reduces a convex polygon to 4 vertices, dropping the vertex that removes the least area each time. */
function toQuad(poly: Pt[]): Pt[] {
  const p = [...poly];
  while (p.length > 4) {
    let k = 0, best = Infinity;
    for (let i = 0; i < p.length; i++) {
      const a = triArea(p[(i + p.length - 1) % p.length], p[i], p[(i + 1) % p.length]);
      if (a < best) {
        best = a;
        k = i;
      }
    }
    p.splice(k, 1);
  }
  return p;
}

/** Line through points (total least squares): a point and a unit direction. */
function fitLine(pts: Pt[]): { p: Pt; d: Pt } {
  let mx = 0, my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: [mx, my], d: [Math.cos(a), Math.sin(a)] };
}

function intersect(a: { p: Pt; d: Pt }, b: { p: Pt; d: Pt }): Pt | null {
  const den = a.d[0] * b.d[1] - a.d[1] * b.d[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / den;
  return [a.p[0] + t * a.d[0], a.p[1] + t * a.d[1]];
}

/** Puts 4 corners in the order top-left, top-right, bottom-right, bottom-left (as seen in the image). */
export function orderQuad(q: Pt[]): Quad {
  const cx = q.reduce((s, p) => s + p[0], 0) / q.length, cy = q.reduce((s, p) => s + p[1], 0) / q.length;
  const s = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0;
  for (let i = 1; i < 4; i++) if (s[i][0] + s[i][1] < s[k][0] + s[k][1]) k = i;
  return [0, 1, 2, 3].map((i) => s[(k + i) % 4]) as Quad;
}

/**
 * Finds the sheet of paper: the largest bright, unsaturated region (Otsu threshold on brightness), its outer boundary,
 * the quadrilateral that best fits its convex hull, then each side refitted as a straight line through the boundary.
 * Returns null when no sheet-sized region is found. Works on any image size (reduced to about 640 px first).
 */
export function detectSheet(img: Img): Quad | null {
  const f = Math.max(1, Math.ceil(Math.max(img.width, img.height) / 640));
  const sm = f > 1 ? downsample(img, f) : img;
  const { width: w, height: h, data } = sm;
  const n = w * h;
  const L = new Uint8Array(n), S = new Uint8Array(n);
  const hist = new Float64Array(256);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    L[i] = l;
    S[i] = Math.max(r, g, b) - Math.min(r, g, b);
    hist[l]++;
  }
  const t = Math.max(90, otsu(hist));
  const lab = new Int32Array(n);
  const stack = new Int32Array(n);
  const comps: { area: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (lab[i] || L[i] <= t || S[i] >= 80) continue;
    const id = comps.length + 1;
    const c = { area: 0, x0: w, y0: h, x1: 0, y1: 0 };
    let top = 0;
    stack[top++] = i;
    lab[i] = id;
    while (top) {
      const k = stack[--top];
      const x = k % w, y = (k - x) / w;
      c.area++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      const nb = [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1];
      for (const j of nb) if (j >= 0 && !lab[j] && L[j] > t && S[j] < 80) {
        lab[j] = id;
        stack[top++] = j;
      }
    }
    comps.push(c);
  }
  if (!comps.length) return null;
  let big = 0;
  for (let i = 1; i < comps.length; i++) if (comps[i].area > comps[big].area) big = i;
  const B = comps[big];
  if (B.area < 0.04 * n) return null;
  // A long object lying across the sheet can cut it in two: keep the other large pieces next to the main one.
  const mx = 0.03 * w, my = 0.03 * h;
  const keep = new Uint8Array(comps.length + 1);
  comps.forEach((c, i) => {
    if (i === big || (c.area >= 0.25 * B.area && c.x0 <= B.x1 + mx && c.x1 >= B.x0 - mx && c.y0 <= B.y1 + my && c.y1 >= B.y0 - my)) keep[i + 1] = 1;
  });
  // Boundary points: outermost sheet pixel of every row and column (at the pixel's outer quarter, where the edge
  // most likely is), in full-size image coordinates.
  const pts: Pt[] = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (keep[lab[y * w + x]]) {
      if (a < 0) a = x;
      b = x;
    }
    if (a >= 0) pts.push([(a + 0.25) * f, (y + 0.5) * f], [(b + 0.75) * f, (y + 0.5) * f]);
  }
  for (let x = 0; x < w; x++) {
    let a = -1, b = -1;
    for (let y = 0; y < h; y++) if (keep[lab[y * w + x]]) {
      if (a < 0) a = y;
      b = y;
    }
    if (a >= 0) pts.push([(x + 0.5) * f, (a + 0.25) * f], [(x + 0.5) * f, (b + 0.75) * f]);
  }
  const hl = hull(pts);
  if (hl.length < 4) return null;
  const q = toQuad(hl);
  // Refit each side through the boundary points near it (away from the corners), then intersect neighbouring sides.
  const diag = Math.hypot(img.width, img.height);
  const lines = q.map((a, k) => {
    const b = q[(k + 1) % 4];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const tol = Math.max(2 * f, 0.012 * len);
    const near = pts.filter(([x, y]) => {
      const tt = ((x - a[0]) * dx + (y - a[1]) * dy) / (len * len);
      const d = Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / len;
      return tt > 0.08 && tt < 0.92 && d < tol;
    });
    return near.length >= 8 ? fitLine(near) : { p: a, d: [dx / len, dy / len] as Pt };
  });
  const out = q.map((c, k) => {
    const r = intersect(lines[(k + 3) % 4], lines[k]);
    return r && Math.hypot(r[0] - c[0], r[1] - c[1]) < 0.06 * diag ? r : c;
  });
  const quad = orderQuad(out);
  // Sanity: a sheet covers a fair part of the photo and is convex.
  const area = Math.abs(polyArea(quad));
  if (area < 0.03 * img.width * img.height) return null;
  return quad;
}

/** Sheet size in mm in the orientation it has in the photo: landscape when its top and bottom sides look longer. */
export function sheetSize(quad: Quad, paper: Paper): Pt {
  const d = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const across = d(quad[0], quad[1]) + d(quad[3], quad[2]);
  const down = d(quad[0], quad[3]) + d(quad[1], quad[2]);
  const [s, l] = PAPERS[paper];
  return across > down ? [l, s] : [s, l];
}

// ---------------------------------------------------------------------------------------------------------------------
// Perspective

/** 3x3 homography (row-major, h[8] = 1) mapping each src point to the dst point with the same index (4 points). */
export function homography(src: readonly Pt[], dst: readonly Pt[]): number[] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  // Gaussian elimination with partial pivoting.
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new RangeError('cutout_degenerate_quad');
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      if (k) for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
    }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return [...h, 1];
}

export function applyH(H: readonly number[], x: number, y: number): Pt {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}

/** Pixels per mm used to rectify a sheet: about 1400 px on its long side, at most 4 px/mm. */
export function rectifyScale(sizeMm: Pt): number {
  return Math.min(4, 1400 / Math.max(sizeMm[0], sizeMm[1]));
}

/** Top view of the sheet: `sizeMm` at `pxPerMm`, sampled (bilinear) from the photo through the homography. */
export function rectify(img: Img, quad: Quad, sizeMm: Pt, pxPerMm: number): Img {
  const W = Math.max(1, Math.round(sizeMm[0] * pxPerMm)), H = Math.max(1, Math.round(sizeMm[1] * pxPerMm));
  const M = homography([[0, 0], [sizeMm[0], 0], [sizeMm[0], sizeMm[1]], [0, sizeMm[1]]], quad);
  const out = new Uint8ClampedArray(W * H * 4);
  const src = img.data, iw = img.width, ih = img.height;
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const [x, y] = applyH(M, (i + 0.5) / pxPerMm, (j + 0.5) / pxPerMm);
      const fx = x - 0.5, fy = y - 0.5;
      const o = (j * W + i) * 4;
      if (!(fx >= 0 && fy >= 0 && fx <= iw - 1 && fy <= ih - 1)) {
        out[o] = out[o + 1] = out[o + 2] = 128;
        out[o + 3] = 255;
        continue;
      }
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(iw - 1, x0 + 1), y1 = Math.min(ih - 1, y0 + 1);
      const ax = fx - x0, ay = fy - y0;
      const p00 = (y0 * iw + x0) * 4, p10 = (y0 * iw + x1) * 4, p01 = (y1 * iw + x0) * 4, p11 = (y1 * iw + x1) * 4;
      for (let c = 0; c < 3; c++)
        out[o + c] = (src[p00 + c] * (1 - ax) + src[p10 + c] * ax) * (1 - ay) + (src[p01 + c] * (1 - ax) + src[p11 + c] * ax) * ay;
      out[o + 3] = 255;
    }
  return { width: W, height: H, data: out };
}

// ---------------------------------------------------------------------------------------------------------------------
// Objects on the sheet

/** Sliding maximum over [i - r, i + r] along one line (monotonic deque). */
function slideMax(a: Float32Array, out: Float32Array, off: number, stride: number, n: number, r: number, dq: Int32Array) {
  let head = 0, tail = 0, next = 0;
  for (let i = 0; i < n; i++) {
    const hi = Math.min(n - 1, i + r);
    while (next <= hi) {
      const v = a[off + next * stride];
      while (tail > head && a[off + dq[tail - 1] * stride] <= v) tail--;
      dq[tail++] = next++;
    }
    while (dq[head] < i - r) head++;
    out[off + i * stride] = a[off + dq[head] * stride];
  }
}

function maxFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), dq = new Int32Array(Math.max(w, h));
  for (let y = 0; y < h; y++) slideMax(src, tmp, y * w, 1, w, r, dq);
  for (let x = 0; x < w; x++) slideMax(tmp, out, x, w, h, r, dq);
  return out;
}

/** Mean over [i - r, i + r] along one line (window clipped at the ends). */
function slideMean(a: Float32Array, out: Float32Array, off: number, stride: number, n: number, r: number, pre: Float64Array) {
  pre[0] = 0;
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[off + i * stride];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - r), hi = Math.min(n, i + r + 1);
    out[off + i * stride] = (pre[hi] - pre[lo]) / (hi - lo);
  }
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), pre = new Float64Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) slideMean(src, tmp, y * w, 1, w, r, pre);
  for (let x = 0; x < w; x++) slideMean(tmp, out, x, w, h, r, pre);
  return out;
}

/** Binary dilation ('any') or erosion ('all') with a (2r + 1)² square; outside the image counts as 0. */
function morph(m: Uint8Array, w: number, h: number, r: number, mode: 'any' | 'all'): Uint8Array {
  if (r <= 0) return m;
  const full = 2 * r + 1;
  const pass = (src: Uint8Array, dst: Uint8Array, off: number, stride: number, n: number, pre: Int32Array) => {
    pre[0] = 0;
    for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + src[off + i * stride];
    for (let i = 0; i < n; i++) {
      const c = pre[Math.min(n, i + r + 1)] - pre[Math.max(0, i - r)];
      dst[off + i * stride] = mode === 'any' ? (c > 0 ? 1 : 0) : c === full ? 1 : 0;
    }
  };
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h), pre = new Int32Array(Math.max(w, h) + 1);
  for (let y = 0; y < h; y++) pass(m, tmp, y * w, 1, w, pre);
  for (let x = 0; x < w; x++) pass(tmp, out, x, w, h, pre);
  return out;
}

/** Sets every background pixel not connected (4-neighbours) to the image border. */
function fillHoles(m: Uint8Array, w: number, h: number) {
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
  let top = 0;
  const push = (k: number) => {
    if (!m[k] && !seen[k]) {
      seen[k] = 1;
      stack[top++] = k;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (top) {
    const k = stack[--top];
    const x = k % w, y = (k - x) / w;
    if (x > 0) push(k - 1);
    if (x < w - 1) push(k + 1);
    if (y > 0) push(k - w);
    if (y < h - 1) push(k + w);
  }
  for (let k = 0; k < w * h; k++) if (!m[k] && !seen[k]) m[k] = 1;
}

/** Marching squares at 0.5 on a grid with a zero border: closed loops in grid coordinates (values at integer points). */
function contours(v: Float32Array, w: number, h: number): Pt[][] {
  const H = (i: number, j: number) => 2 * (j * w + i);
  const V = (i: number, j: number) => 2 * (j * w + i) + 1;
  const next = new Map<number, number>();
  const pos = new Map<number, Pt>();
  const at = (id: number): Pt => {
    const have = pos.get(id);
    if (have) return have;
    const k = id >> 1, i = k % w, j = (k - i) / w;
    let p: Pt;
    if (id & 1) {
      const a = v[j * w + i], b = v[(j + 1) * w + i];
      p = [i, j + (0.5 - a) / (b - a)];
    } else {
      const a = v[j * w + i], b = v[j * w + i + 1];
      p = [i + (0.5 - a) / (b - a), j];
    }
    pos.set(id, p);
    return p;
  };
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const a = v[j * w + i], b = v[j * w + i + 1], c = v[(j + 1) * w + i + 1], d = v[(j + 1) * w + i];
      const k = (a > 0.5 ? 1 : 0) | (b > 0.5 ? 2 : 0) | (c > 0.5 ? 4 : 0) | (d > 0.5 ? 8 : 0);
      if (k === 0 || k === 15) continue;
      const T = H(i, j), B = H(i, j + 1), L = V(i, j), R = V(i + 1, j);
      const seg = (s: number, e: number) => next.set(s, e);
      const centre = (a + b + c + d) / 4 > 0.5;
      switch (k) {
        case 1: seg(L, T); break;
        case 2: seg(T, R); break;
        case 3: seg(L, R); break;
        case 4: seg(R, B); break;
        case 5: if (centre) { seg(R, T); seg(L, B); } else { seg(L, T); seg(R, B); } break;
        case 6: seg(T, B); break;
        case 7: seg(L, B); break;
        case 8: seg(B, L); break;
        case 9: seg(B, T); break;
        case 10: if (centre) { seg(T, L); seg(B, R); } else { seg(T, R); seg(B, L); } break;
        case 11: seg(B, R); break;
        case 12: seg(R, L); break;
        case 13: seg(R, T); break;
        case 14: seg(T, L); break;
      }
    }
  const loops: Pt[][] = [];
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    const loop: Pt[] = [];
    let id: number | undefined = start;
    while (id !== undefined && next.has(id)) {
      loop.push(at(id));
      const n: number = next.get(id)!;
      next.delete(id);
      id = n;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

function polyArea(r: readonly Pt[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}

/** Douglas-Peucker on an open polyline. */
function dp(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
    let best = -1, k = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > best) {
        best = d;
        k = i;
      }
    }
    if (best > tol) {
      keep[k] = 1;
      stack.push([a, k], [k, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Douglas-Peucker on a closed ring (split at the point farthest from the first). */
export function simplifyRing(r: Pt[], tol: number): Pt[] {
  if (r.length < 8) return r;
  let far = 0, best = -1;
  for (let i = 1; i < r.length; i++) {
    const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2;
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const a = dp(r.slice(0, far + 1), tol), b = dp([...r.slice(far), r[0]], tol);
  const out = [...a.slice(0, -1), ...b.slice(0, -1)];
  return out.length >= 3 ? out : r;
}

/** Smallest-area rectangle around a ring (rotating calipers on its convex hull): long-side direction and side lengths. */
export function minRect(ring: readonly Pt[]): { ang: number; length: number; width: number } {
  const h = hull(ring as Pt[]);
  let best = { area: Infinity, ang: 0, length: 0, width: 0 };
  for (let i = 0; i < h.length; i++) {
    const [ax, ay] = h[i], [bx, by] = h[(i + 1) % h.length];
    const l = Math.hypot(bx - ax, by - ay);
    if (l < 1e-9) continue;
    const ux = (bx - ax) / l, uy = (by - ay) / l;
    let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
    for (const [x, y] of h) {
      const s = x * ux + y * uy, t = -x * uy + y * ux;
      lo = Math.min(lo, s);
      hi = Math.max(hi, s);
      lo2 = Math.min(lo2, t);
      hi2 = Math.max(hi2, t);
    }
    const w = hi - lo, d = hi2 - lo2;
    if (w * d < best.area - 1e-9) {
      const a = Math.atan2(uy, ux);
      best = w >= d ? { area: w * d, ang: a, length: w, width: d } : { area: w * d, ang: a + Math.PI / 2, length: d, width: w };
    }
  }
  return { ang: best.ang, length: best.length, width: best.width };
}

/**
 * Centroid (from the area moments) and axes of a polygon: `ang` is the long side of its smallest enclosing rectangle
 * (a tool's length, even for an L shape), `along` and `across` the extents on both axes, measured from the centroid.
 */
export function ringAxes(ring: readonly Pt[]): { area: number; cx: number; cy: number; ang: number; along: Pt; across: Pt } {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
    const c = x0 * y1 - x1 * y0;
    a += c;
    cx += (x0 + x1) * c;
    cy += (y0 + y1) * c;
  }
  a /= 2;
  if (Math.abs(a) < 1e-12) return { area: 0, cx: ring[0]?.[0] ?? 0, cy: ring[0]?.[1] ?? 0, ang: 0, along: [0, 0], across: [0, 0] };
  cx /= 6 * a;
  cy /= 6 * a;
  const ang = minRect(ring).ang, ux = Math.cos(ang), uy = Math.sin(ang);
  let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
  for (const [x, y] of ring) {
    const s = (x - cx) * ux + (y - cy) * uy, t = -(x - cx) * uy + (y - cy) * ux;
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
    lo2 = Math.min(lo2, t);
    hi2 = Math.max(hi2, t);
  }
  return { area: Math.abs(a), cx, cy, ang, along: [lo, hi], across: [lo2, hi2] };
}

function describe(ring: Pt[]): Outline {
  const ax = ringAxes(ring);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const box = minRect(ring);
  return { ring, area: ax.area, centroid: [ax.cx, ax.cy], bbox: [x0, y0, x1, y1], length: box.length, width: box.width };
}

/**
 * Outlines of the dark or coloured objects on a light background (the rectified sheet, or a silhouette), in mm.
 * The paper's own brightness is estimated locally (a 25 mm maximum filter, smoothed), so shading across the sheet does
 * not matter; a pixel belongs to an object when it is `sensitivity` darker than that, or clearly coloured. The mask is
 * cleaned (opening 0.4 mm, closing 1 mm), holes are filled (a pocket follows the outer outline), and every object is
 * traced on a slightly blurred mask, so the outline sits on the edge with sub-pixel precision.
 */
export function findOutlines(img: Img, opts: OutlineOptions): Outline[] {
  const { width: w, height: h, data } = img;
  const s = opts.pxPerMm;
  if (!(s > 0) || w < 8 || h < 8) return [];
  const k = clamp(opts.sensitivity ?? 0.25, 0.05, 0.6);
  const border = Math.round(clamp(opts.border ?? 3, 0, 50) * s);
  const minArea = (opts.minArea ?? 20) * s * s;
  const n = w * h;
  const L = new Float32Array(n), sat = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const R = Math.max(2, Math.round(25 * s));
  const bg = boxBlur(maxFilter(L, w, h, R), w, h, Math.max(1, Math.round(R / 2)));
  let m: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = L[i] < bg[i] * (1 - k) || (sat[i] > 55 && L[i] < bg[i] * 0.98) ? 1 : 0;
  if (border > 0)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) if (x < border || y < border || x >= w - border || y >= h - border) m[y * w + x] = 0;
  const ro = Math.max(1, Math.round(0.4 * s)), rc = Math.max(1, Math.round(1 * s));
  m = morph(morph(m, w, h, ro, 'all'), w, h, ro, 'any');
  m = morph(morph(m, w, h, rc, 'any'), w, h, rc, 'all');
  fillHoles(m, w, h);
  // Objects (8-neighbours).
  const lab = new Int32Array(n), stack = new Int32Array(n);
  const comps: { id: number; area: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (!m[i] || lab[i]) continue;
    const c = { id: comps.length + 1, area: 0, x0: w, y0: h, x1: 0, y1: 0 };
    let top = 0;
    stack[top++] = i;
    lab[i] = c.id;
    while (top) {
      const q = stack[--top];
      const x = q % w, y = (q - x) / w;
      c.area++;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (m[j] && !lab[j]) {
            lab[j] = c.id;
            stack[top++] = j;
          }
        }
    }
    comps.push(c);
  }
  const touch = (c: (typeof comps)[number]) => border > 0 && (c.x0 <= border || c.y0 <= border || c.x1 >= w - 1 - border || c.y1 >= h - 1 - border);
  const kept = comps.filter((c) => c.area >= minArea && !touch(c)).sort((a, b) => b.area - a.area).slice(0, 60);
  const out: Outline[] = [];
  const tol = Math.max(0.08, 0.5 / s);
  for (const c of kept) {
    const pad = 3;
    const gw = c.x1 - c.x0 + 1 + 2 * pad, gh = c.y1 - c.y0 + 1 + 2 * pad;
    let g: Float32Array = new Float32Array(gw * gh);
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) if (lab[y * w + x] === c.id) g[(y - c.y0 + pad) * gw + (x - c.x0 + pad)] = 1;
    g = boxBlur(boxBlur(g, gw, gh, 1), gw, gh, 1);
    const loops = contours(g, gw, gh);
    if (!loops.length) continue;
    const best = loops.reduce((a, b) => (Math.abs(polyArea(b)) > Math.abs(polyArea(a)) ? b : a));
    const ring = simplifyRing(
      best.map(([x, y]) => [(x + c.x0 - pad + 0.5) / s, (y + c.y0 - pad + 0.5) / s] as Pt),
      tol,
    );
    if (ring.length >= 3) out.push(describe(ring));
  }
  // Reading order: rows of about 20 mm, then left to right.
  out.sort((a, b) => Math.floor(a.bbox[1] / 20) - Math.floor(b.bbox[1] / 20) || a.bbox[0] - b.bbox[0]);
  return out;
}
