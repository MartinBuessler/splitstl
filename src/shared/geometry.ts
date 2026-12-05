import type { Vec3 } from './types';

/** Row-major 3x3 matrix. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const IDENTITY3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
// +90 degree rotations about each axis, acting on column vectors.
const RX: Mat3 = [1, 0, 0, 0, 0, -1, 0, 1, 0];
const RY: Mat3 = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const RZ: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Mat3;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j];
      r[i * 3 + j] = s;
    }
  return r;
}

function pow3(m: Mat3, n: number): Mat3 {
  let r = IDENTITY3;
  for (let i = 0; i < ((n % 4) + 4) % 4; i++) r = mul3(m, r);
  return r;
}

/** Rotation applying quarter turns about X, then Y, then Z. */
export function quarterTurnMatrix(rot: Vec3): Mat3 {
  return mul3(pow3(RZ, rot[2]), mul3(pow3(RY, rot[1]), pow3(RX, rot[0])));
}

/** All 24 axis-aligned proper rotations. */
export const AXIS_ROTATIONS: Mat3[] = (() => {
  const perms = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  const out: Mat3[] = [];
  for (const p of perms)
    for (let s = 0; s < 8; s++) {
      const m = [0, 0, 0, 0, 0, 0, 0, 0, 0] as Mat3;
      for (let r = 0; r < 3; r++) m[r * 3 + p[r]] = (s >> r) & 1 ? -1 : 1;
      if (Math.round(det3(m)) === 1) out.push(m);
    }
  // Identity first so ties keep the original orientation.
  out.sort((a, b) => Number(b.join() === IDENTITY3.join()) - Number(a.join() === IDENTITY3.join()));
  return out;
})();

export function det3(m: Mat3): number {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) -
    m[1] * (m[3] * m[8] - m[5] * m[6]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  );
}

/** True when a tilt of the cut planes is set (either angle not zero). */
export function hasTilt(tilt?: readonly number[] | null): tilt is [number, number] {
  return !!tilt && (!!tilt[0] || !!tilt[1]);
}

/** Rotation of the cut planes in the model's frame: a turn of tilt[0]° around X, then tilt[1]° around Y. */
export function planesMatrix(tilt: readonly number[]): Mat3 {
  const a = (tilt[0] * Math.PI) / 180, b = (tilt[1] * Math.PI) / 180;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  return mul3([cb, 0, sb, 0, 1, 0, -sb, 0, cb], [1, 0, 0, 0, ca, -sa, 0, sa, ca]);
}

function transpose3(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/**
 * Rotation matrix for quarter turns followed by a free rotation around Z (degrees). With a tilt, the model is then
 * turned into the frame of the tilted cut planes (the inverse of their rotation), where they are axis-aligned.
 */
export function modelMatrix(rot: Vec3, yaw = 0, tilt?: readonly number[] | null): Mat3 {
  let m = quarterTurnMatrix(rot);
  if (yaw) {
    const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    m = mul3([c, -s, 0, s, c, 0, 0, 0, 1], m);
  }
  if (hasTilt(tilt)) m = mul3(transpose3(planesMatrix(tilt)), m);
  return m;
}

/**
 * Frame of tilted cut planes, for the preview: the model's size in that frame (where the engine works and cuts are
 * given) and the column-major 4x4 matrix taking that frame's coordinates (min corner at the origin) back to the
 * model as displayed (quarter turns + yaw, min corner at the origin). Null without a tilt.
 */
export function tiltFrame(soup: Float32Array, rot: Vec3, scale: number, yaw = 0, tilt?: readonly number[] | null): { size: Vec3; matrix: number[] } | null {
  if (!hasTilt(tilt) || !soup.length) return null;
  const d = modelMatrix(rot, yaw);
  const g = planesMatrix(tilt);
  const t = transpose3(g);
  const minD = [Infinity, Infinity, Infinity], minC = [Infinity, Infinity, Infinity], maxC = [-Infinity, -Infinity, -Infinity];
  const p = [0, 0, 0];
  for (let i = 0; i < soup.length; i += 3) {
    const x = soup[i], y = soup[i + 1], z = soup[i + 2];
    for (let r = 0; r < 3; r++) {
      p[r] = (d[r * 3] * x + d[r * 3 + 1] * y + d[r * 3 + 2] * z) * scale;
      if (p[r] < minD[r]) minD[r] = p[r];
    }
    for (let r = 0; r < 3; r++) {
      const v = t[r * 3] * p[0] + t[r * 3 + 1] * p[1] + t[r * 3 + 2] * p[2];
      if (v < minC[r]) minC[r] = v;
      if (v > maxC[r]) maxC[r] = v;
    }
  }
  const m = new Array(16).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) m[c * 4 + r] = g[r * 3 + c];
    m[12 + r] = g[r * 3] * minC[0] + g[r * 3 + 1] * minC[1] + g[r * 3 + 2] * minC[2] - minD[r];
  }
  m[15] = 1;
  return { size: [maxC[0] - minC[0], maxC[1] - minC[1], maxC[2] - minC[2]], matrix: m };
}

/** Rotates and scales a triangle soup, then moves its min corner to the origin. */
export function transformSoup(soup: Float32Array, rot: Vec3, scale: number, yaw = 0, tilt?: readonly number[] | null): { positions: Float32Array; size: Vec3 } {
  const m = modelMatrix(rot, yaw, tilt);
  const out = new Float32Array(soup.length);
  const min = [Infinity, Infinity, Infinity];
  for (let i = 0; i < soup.length; i += 3) {
    const x = soup[i], y = soup[i + 1], z = soup[i + 2];
    for (let r = 0; r < 3; r++) {
      const v = (m[r * 3] * x + m[r * 3 + 1] * y + m[r * 3 + 2] * z) * scale;
      out[i + r] = v;
      if (v < min[r]) min[r] = v;
    }
  }
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < out.length; i += 3)
    for (let r = 0; r < 3; r++) {
      const v = out[i + r] - min[r] + 0; // + 0 turns -0 into +0
      out[i + r] = v;
      if (out[i + r] > max[r]) max[r] = out[i + r];
    }
  if (!out.length) return { positions: out, size: [0, 0, 0] };
  return { positions: out, size: [max[0], max[1], max[2]] };
}

export function soupBounds(soup: Float32Array): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < soup.length; i += 3)
    for (let r = 0; r < 3; r++) {
      const v = soup[i + r];
      if (v < min[r]) min[r] = v;
      if (v > max[r]) max[r] = v;
    }
  return { min, max };
}

export interface IndexedMesh {
  verts: Float32Array;
  tris: Uint32Array;
}

/** Merges bit-identical vertices of a triangle soup and drops degenerate / duplicated triangles. */
export function weld(soup: Float32Array): IndexedMesh & { degenerate: number; duplicates: number } {
  const n = soup.length / 3;
  const src = new Float32Array(n * 3);
  for (let i = 0; i < src.length; i++) src[i] = soup[i] + 0;
  const bits = new Uint32Array(src.buffer);
  let cap = 16;
  while (cap < n * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const verts = new Float32Array(n * 3);
  const vbits = new Uint32Array(verts.buffer);
  const remap = new Uint32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = bits[i * 3], y = bits[i * 3 + 1], z = bits[i * 3 + 2];
    let slot = (Math.imul(x, 0x9e3779b1) ^ Math.imul(y ^ (y >>> 15), 0x85ebca77) ^ Math.imul(z ^ (z >>> 13), 0xc2b2ae3d)) & (cap - 1);
    for (;;) {
      const e = table[slot];
      if (e === -1) {
        table[slot] = count;
        verts[count * 3] = src[i * 3];
        verts[count * 3 + 1] = src[i * 3 + 1];
        verts[count * 3 + 2] = src[i * 3 + 2];
        remap[i] = count++;
        break;
      }
      if (vbits[e * 3] === x && vbits[e * 3 + 1] === y && vbits[e * 3 + 2] === z) {
        remap[i] = e;
        break;
      }
      slot = (slot + 1) & (cap - 1);
    }
  }

  // Drop degenerate triangles, and duplicate triangles (same-orientation copies
  // keep one, opposite-orientation pairs are internal walls and both go).
  const nt = n / 3;
  const keep = new Uint8Array(nt);
  const seen = new Map<string, number>();
  let degenerate = 0, duplicates = 0;
  for (let t = 0; t < nt; t++) {
    const a = remap[t * 3], b = remap[t * 3 + 1], c = remap[t * 3 + 2];
    if (a === b || b === c || a === c) {
      degenerate++;
      continue;
    }
    const key = sortedKey(a, b, c);
    const prev = seen.get(key);
    if (prev === undefined) {
      seen.set(key, t);
      keep[t] = 1;
    } else if (prev >= 0) {
      duplicates++;
      if (!sameOrientation(remap, prev, t)) {
        keep[prev] = 0;
        seen.set(key, -1);
      }
    }
  }
  let kept = 0;
  for (let t = 0; t < nt; t++) kept += keep[t];
  const tris = new Uint32Array(kept * 3);
  let k = 0;
  for (let t = 0; t < nt; t++)
    if (keep[t]) {
      tris[k++] = remap[t * 3];
      tris[k++] = remap[t * 3 + 1];
      tris[k++] = remap[t * 3 + 2];
    }
  return { verts: verts.slice(0, count * 3), tris, degenerate, duplicates };
}

function sortedKey(a: number, b: number, c: number): string {
  if (a > b) [a, b] = [b, a];
  if (b > c) [b, c] = [c, b];
  if (a > b) [a, b] = [b, a];
  return a + ',' + b + ',' + c;
}

function sameOrientation(idx: Uint32Array, t1: number, t2: number): boolean {
  const a = [idx[t1 * 3], idx[t1 * 3 + 1], idx[t1 * 3 + 2]];
  const b = [idx[t2 * 3], idx[t2 * 3 + 1], idx[t2 * 3 + 2]];
  const r = b.indexOf(a[0]);
  return b[(r + 1) % 3] === a[1];
}

/** Makes triangle winding consistent across shared edges, and flips the whole mesh if it is inside out. */
export function fixOrientation(mesh: IndexedMesh): IndexedMesh & { flipped: number } {
  const tris = mesh.tris.slice();
  const nt = tris.length / 3;
  const edgeTris = new Map<number, number[]>();
  const nv = mesh.verts.length / 3;
  const ekey = (a: number, b: number) => (a < b ? a * nv + b : b * nv + a);
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const k = ekey(tris[t * 3 + e], tris[t * 3 + ((e + 1) % 3)]);
      const l = edgeTris.get(k);
      if (l) l.push(t);
      else edgeTris.set(k, [t]);
    }
  const visited = new Uint8Array(nt);
  let flipped = 0;
  const hasDirected = (t: number, a: number, b: number) => {
    for (let e = 0; e < 3; e++) if (tris[t * 3 + e] === a && tris[t * 3 + ((e + 1) % 3)] === b) return true;
    return false;
  };
  for (let seed = 0; seed < nt; seed++) {
    if (visited[seed]) continue;
    visited[seed] = 1;
    const stack = [seed];
    while (stack.length) {
      const t = stack.pop()!;
      for (let e = 0; e < 3; e++) {
        const a = tris[t * 3 + e], b = tris[t * 3 + ((e + 1) % 3)];
        const l = edgeTris.get(ekey(a, b))!;
        if (l.length !== 2) continue;
        const o = l[0] === t ? l[1] : l[0];
        if (visited[o]) continue;
        visited[o] = 1;
        // Neighbour must traverse the shared edge as b->a.
        if (hasDirected(o, a, b)) {
          const tmp = tris[o * 3 + 1];
          tris[o * 3 + 1] = tris[o * 3 + 2];
          tris[o * 3 + 2] = tmp;
          flipped++;
        }
        stack.push(o);
      }
    }
  }
  if (signedVolume(mesh.verts, tris) < 0) {
    for (let t = 0; t < nt; t++) {
      const tmp = tris[t * 3 + 1];
      tris[t * 3 + 1] = tris[t * 3 + 2];
      tris[t * 3 + 2] = tmp;
    }
  }
  return { verts: mesh.verts, tris, flipped };
}

export function signedVolume(verts: Float32Array, tris: Uint32Array): number {
  let v = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] * 3, b = tris[t + 1] * 3, c = tris[t + 2] * 3;
    v +=
      verts[a] * (verts[b + 1] * verts[c + 2] - verts[b + 2] * verts[c + 1]) -
      verts[a + 1] * (verts[b] * verts[c + 2] - verts[b + 2] * verts[c]) +
      verts[a + 2] * (verts[b] * verts[c + 1] - verts[b + 1] * verts[c]);
  }
  return v / 6;
}

/**
 * Removes small open surface pieces (fins, stray faces) that cannot enclose volume.
 * Faces are grouped through edges shared by exactly two faces. An open group is dropped
 * when it is tiny, or sheet-like: any flat patch has perimeter^2 / area >= 4*pi, while a
 * body with a few holes has a much smaller ratio. Groups holding most of the area stay.
 */
export function dropOpenSheets(mesh: IndexedMesh): IndexedMesh & { dropped: number } {
  const { verts, tris } = mesh;
  const nt = tris.length / 3;
  const nv = verts.length / 3;
  const edgeFaces = new Map<number, number[]>();
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const a = tris[t * 3 + e], b = tris[t * 3 + ((e + 1) % 3)];
      const k = a < b ? a * nv + b : b * nv + a;
      const l = edgeFaces.get(k);
      if (l) l.push(t);
      else edgeFaces.set(k, [t]);
    }
  const parent = new Int32Array(nt).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (const l of edgeFaces.values()) if (l.length === 2) parent[find(l[0])] = find(l[1]);
  const area = new Map<number, number>();
  const open = new Set<number>();
  let total = 0;
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, c = tris[t * 3 + 2] * 3;
    const ux = verts[b] - verts[a], uy = verts[b + 1] - verts[a + 1], uz = verts[b + 2] - verts[a + 2];
    const vx = verts[c] - verts[a], vy = verts[c + 1] - verts[a + 1], vz = verts[c + 2] - verts[a + 2];
    const s = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const r = find(t);
    area.set(r, (area.get(r) ?? 0) + s);
    total += s;
  }
  const perimeter = new Map<number, number>();
  // Edges not shared by exactly two faces (open or non-manifold) border their groups.
  for (const [k, l] of edgeFaces) {
    if (l.length === 2) continue;
    const a = Math.floor(k / nv) * 3, b = (k % nv) * 3;
    const len = Math.hypot(verts[a] - verts[b], verts[a + 1] - verts[b + 1], verts[a + 2] - verts[b + 2]);
    for (const f of l) {
      const r = find(f);
      open.add(r);
      perimeter.set(r, (perimeter.get(r) ?? 0) + len);
    }
  }
  const drop = new Set<number>();
  for (const r of open) {
    const ar = area.get(r) ?? 0;
    const p = perimeter.get(r) ?? 0;
    const sheetLike = p * p > 0.9 * 4 * Math.PI * Math.max(ar, 1e-12);
    if (ar < 0.02 * total || (sheetLike && ar < 0.3 * total)) drop.add(r);
  }
  if (!drop.size) return { verts, tris, dropped: 0 };
  const kept: number[] = [];
  for (let t = 0; t < nt; t++) if (!drop.has(find(t))) kept.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]);
  return { verts, tris: new Uint32Array(kept), dropped: drop.size };
}

/** Closes boundary loops with a fan around their centroid. */
export function fillHoles(mesh: IndexedMesh): IndexedMesh & { holes: number } {
  const { verts, tris } = mesh;
  const nv = verts.length / 3;
  const directed = new Set<number>();
  for (let t = 0; t < tris.length; t += 3)
    for (let e = 0; e < 3; e++) directed.add(tris[t + e] * nv + tris[t + ((e + 1) % 3)]);
  // Boundary edge a->b has no b->a partner; the cap needs b->a.
  const next = new Map<number, number[]>();
  for (const k of directed) {
    const a = Math.floor(k / nv), b = k - a * nv;
    if (!directed.has(b * nv + a)) {
      const l = next.get(a);
      if (l) l.push(b);
      else next.set(a, [b]);
    }
  }
  const loops: number[][] = [];
  for (const start of [...next.keys()]) {
    for (;;) {
      const l = next.get(start);
      if (!l || !l.length) break;
      const loop = [start];
      let cur = l.pop()!;
      let guard = 0;
      while (cur !== start && guard++ < 1e6) {
        loop.push(cur);
        const nl = next.get(cur);
        if (!nl || !nl.length) break;
        cur = nl.pop()!;
      }
      if (cur === start && loop.length >= 3) loops.push(loop);
    }
  }
  if (!loops.length) return { verts, tris, holes: 0 };
  const extraTris: number[] = [];
  const extraVerts: number[] = [];
  let vi = nv;
  for (const loop of loops) {
    if (loop.length === 3) {
      extraTris.push(loop[0], loop[2], loop[1]);
      continue;
    }
    let cx = 0, cy = 0, cz = 0;
    for (const v of loop) {
      cx += verts[v * 3];
      cy += verts[v * 3 + 1];
      cz += verts[v * 3 + 2];
    }
    extraVerts.push(cx / loop.length, cy / loop.length, cz / loop.length);
    for (let i = 0; i < loop.length; i++) extraTris.push(vi, loop[(i + 1) % loop.length], loop[i]);
    vi++;
  }
  const v2 = new Float32Array(verts.length + extraVerts.length);
  v2.set(verts);
  v2.set(extraVerts, verts.length);
  const t2 = new Uint32Array(tris.length + extraTris.length);
  t2.set(tris);
  t2.set(extraTris, tris.length);
  return { verts: v2, tris: t2, holes: loops.length };
}

/** Applies a rotation to indexed positions, then moves the result so min x/y/z sit at `offset`. */
export function rotatePositions(positions: Float32Array, m: Mat3): { positions: Float32Array; size: Vec3 } {
  const out = new Float32Array(positions.length);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    for (let r = 0; r < 3; r++) {
      const v = m[r * 3] * x + m[r * 3 + 1] * y + m[r * 3 + 2] * z;
      out[i + r] = v;
      if (v < min[r]) min[r] = v;
      if (v > max[r]) max[r] = v;
    }
  }
  for (let i = 0; i < out.length; i += 3) for (let r = 0; r < 3; r++) out[i + r] -= min[r];
  return { positions: out, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

export function translatePositions(p: Float32Array, d: Vec3): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    out[i] = p[i] + d[0];
    out[i + 1] = p[i + 1] + d[1];
    out[i + 2] = p[i + 2] + d[2];
  }
  return out;
}
