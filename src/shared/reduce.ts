// STL size reduction of the converter: meshoptimizer's simplifier (MIT, WebAssembly), the same code in the browser and in
// the Node tests. Edge collapses keep the topology, the border of an open mesh can be locked, and the result is checked:
// a closed mesh must stay closed (every edge shared by two triangles, wound consistently).
import { MeshoptSimplifier, type Flags } from 'meshoptimizer';
import { weld } from './geometry';

export interface ReduceResult {
  soup: Float32Array;
  before: number;
  after: number;
  /** Largest distance the surface moved, in model units (mm). */
  errorMm: number;
  /** False when the error limit stopped the simplifier above the requested count. */
  reachedTarget: boolean;
  closedBefore: boolean;
  closedAfter: boolean;
}

/** Bytes of a binary STL with `triangles` triangles. */
export const stlBytes = (triangles: number) => 84 + 50 * triangles;

/** Closed and consistently wound: each directed edge appears once and its reverse exists. */
export function isClosed(tris: Uint32Array, vertexCount: number): boolean {
  const m = tris.length;
  if (!m) return false;
  const keys = new Float64Array(m);
  for (let i = 0; i < m; i += 3)
    for (let k = 0; k < 3; k++) keys[i + k] = tris[i + k] * vertexCount + tris[i + ((k + 1) % 3)];
  keys.sort();
  for (let i = 1; i < m; i++) if (keys[i] === keys[i - 1]) return false;
  for (let i = 0; i < m; i += 3)
    for (let k = 0; k < 3; k++) {
      const rev = tris[i + ((k + 1) % 3)] * vertexCount + tris[i + k];
      let lo = 0, hi = m - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (keys[mid] < rev) lo = mid + 1;
        else hi = mid;
      }
      if (keys[lo] !== rev) return false;
    }
  return true;
}

/**
 * Simplifies a triangle soup towards `targetTriangles`. `maxError` is relative to the model's size (0.01 = 1 %): the
 * simplifier stops earlier rather than move the surface further. `lockBorder` keeps the open edges of an open mesh.
 */
export async function reduceSoup(soup: Float32Array, targetTriangles: number, opts: { lockBorder?: boolean; maxError?: number } = {}): Promise<ReduceResult> {
  await MeshoptSimplifier.ready;
  const w = weld(soup);
  const nv = w.verts.length / 3;
  const before = w.tris.length / 3;
  const closedBefore = isClosed(w.tris, nv);
  const target = Math.max(4, Math.min(before, Math.round(targetTriangles)));
  const flags: Flags[] = opts.lockBorder ? ['LockBorder'] : [];
  const [idx, err] = before > target ? MeshoptSimplifier.simplify(w.tris, w.verts, 3, target * 3, opts.maxError ?? 0.01, flags) : [w.tris, 0];
  const scale = MeshoptSimplifier.getScale(w.verts, 3);
  const out = new Float32Array(idx.length * 3);
  for (let i = 0; i < idx.length; i++) {
    const v = idx[i] * 3;
    out[i * 3] = w.verts[v];
    out[i * 3 + 1] = w.verts[v + 1];
    out[i * 3 + 2] = w.verts[v + 2];
  }
  const after = idx.length / 3;
  return { soup: out, before, after, errorMm: err * scale, reachedTarget: after <= target * 1.02 + 2, closedBefore, closedAfter: isClosed(idx, nv) };
}
