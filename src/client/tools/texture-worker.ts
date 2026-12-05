// Web Worker of the surface texture tool: keeps the visitor's mesh, subdivides it once per edge length and displaces
// it for every change of the settings, so the page stays responsive. Writes the STL and 3MF here too.
import { meshToSTL } from '../../shared/stl';
import { simple3MF } from '../../shared/package';
import {
  edgeFor,
  fitEdge,
  frameOf,
  MAX_TRIANGLES,
  prepareSolid,
  PREVIEW_TRIANGLES,
  subdivideFit,
  Surface,
  TextureError,
  type Detail,
  type Frame,
  type Prepared,
  type TextureParams,
} from '../../shared/texture';

export type TextureRequest =
  | { type: 'load'; id: number; soup: Float32Array }
  | { type: 'run'; id: number; params: TextureParams; detail: Detail; full: boolean }
  | { type: 'file'; id: number; format: 'stl' | '3mf'; name: string };

export interface LoadedInfo {
  triangles: number;
  size: [number, number, number];
  area: number;
  repaired: { holes: number; sheets: number; flipped: number };
}

export interface RunStats {
  triangles: number;
  /** Edge length used, and the one the detail setting asked for (longer when the triangle cap was reached). */
  edge: number;
  wanted: number;
  capped: boolean;
  maxDisp: number;
  size: [number, number, number];
  /** Triangles the download will have (estimate, for the preview). */
  fullEstimate: number;
  /** The preview already has the download's detail: `fullEstimate` is the exact count. */
  fullExact: boolean;
  fullEdge: number;
  fullCapped: boolean;
}

export type TextureReply =
  | { type: 'loaded'; id: number; info: LoadedInfo }
  | { type: 'progress'; id: number; stage: 'subdivide' | 'texture' | 'write'; f: number }
  | { type: 'result'; id: number; full: boolean; positions?: Float32Array; indices?: Uint32Array; stats: RunStats }
  | { type: 'file'; id: number; data: Uint8Array }
  | { type: 'error'; id: number; code: string; count?: number };

let prepared: Prepared | null = null;
let frame: Frame | null = null;
/** Subdivided surfaces by edge length (the preview's and the download's). */
const surfaces = new Map<string, { surface: Surface; edge: number; capped: boolean; maxTris: number }>();
let last: { positions: Float32Array; tris: Uint32Array } | null = null;

const post = (m: TextureReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

function surfaceFor(edge: number, maxTris: number, onProgress: (f: number) => void) {
  const key = edge.toPrecision(6);
  let s = surfaces.get(key);
  // A surface made under a smaller cap serves a larger one only if the cap never stopped it.
  if (s && s.capped && s.maxTris !== maxTris) {
    surfaces.delete(key);
    s = undefined;
  }
  if (!s) {
    const sub = subdivideFit(prepared!, edge, maxTris, onProgress);
    s = { surface: new Surface(sub.verts, sub.tris), edge: sub.edge, capped: sub.capped, maxTris };
    // Keep the two most recent (preview and download).
    if (surfaces.size >= 2) surfaces.delete(surfaces.keys().next().value!);
    surfaces.set(key, s);
  }
  return s;
}

function size(p: Float32Array): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let r = 0; r < 3; r++) {
      if (p[i + r] < lo[r]) lo[r] = p[i + r];
      if (p[i + r] > hi[r]) hi[r] = p[i + r];
    }
  return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
}

function fail(id: number, e: unknown) {
  if (e instanceof TextureError) post({ type: 'error', id, code: e.code, count: e.count });
  else post({ type: 'error', id, code: 'failed' });
}

self.onmessage = (ev: MessageEvent<TextureRequest>) => {
  const m = ev.data;
  if (m.type === 'load') {
    surfaces.clear();
    last = null;
    prepared = frame = null;
    try {
      prepared = prepareSolid(m.soup);
      frame = frameOf(prepared);
      const s = prepared.max.map((v, i) => v - prepared!.min[i]) as [number, number, number];
      post({ type: 'loaded', id: m.id, info: { triangles: prepared.tris.length / 3, size: s, area: prepared.area, repaired: prepared.repaired } });
    } catch (e) {
      fail(m.id, e);
    }
    return;
  }
  if (m.type === 'run') {
    if (!prepared || !frame) return fail(m.id, new TextureError('empty'));
    try {
      const wanted = edgeFor(m.params.scale, m.detail);
      const full = fitEdge(prepared, wanted, MAX_TRIANGLES);
      // The preview uses the download's edges when they fit its budget, else longer ones (a heavy model as it is).
      const maxTris = m.full ? MAX_TRIANGLES : Math.max(PREVIEW_TRIANGLES, Math.ceil((prepared.tris.length / 3) * 1.2));
      const edge = m.full ? wanted : fitEdge(prepared, wanted, maxTris).edge;
      const span = m.full ? 0.7 : 0.6;
      const s = surfaceFor(edge, maxTris, (f) => post({ type: 'progress', id: m.id, stage: 'subdivide', f: f * span }));
      const exact = !s.capped && !full.capped && Math.abs(s.edge - full.edge) < 1e-9;
      const r = s.surface.displace(m.params, frame, s.edge, (f) => post({ type: 'progress', id: m.id, stage: 'texture', f: span + f * (1 - span) }));
      const stats: RunStats = {
        triangles: s.surface.nt,
        edge: s.edge,
        wanted,
        capped: s.capped,
        maxDisp: r.maxDisp,
        size: size(r.positions),
        // The preview at the download's own edge length is the download: its count is exact.
        fullEstimate: m.full || exact ? s.surface.nt : full.estimate,
        fullExact: m.full || exact,
        fullEdge: m.full ? s.edge : full.edge,
        fullCapped: m.full ? s.capped : full.capped,
      };
      if (m.full) {
        last = { positions: r.positions, tris: s.surface.tris };
        post({ type: 'result', id: m.id, full: true, stats });
      } else {
        const indices = s.surface.tris.slice();
        post({ type: 'result', id: m.id, full: false, positions: r.positions, indices, stats }, [r.positions.buffer, indices.buffer]);
      }
    } catch (e) {
      fail(m.id, e);
    }
    return;
  }
  if (m.type === 'file') {
    if (!last) return fail(m.id, new TextureError('empty'));
    try {
      post({ type: 'progress', id: m.id, stage: 'write', f: 0 });
      const mesh = { positions: last.positions, indices: last.tris };
      const data = m.format === '3mf' ? simple3MF([{ name: m.name, mesh }], m.name) : meshToSTL(mesh, `SplitSTL surface texture ${m.name}`);
      post({ type: 'file', id: m.id, data }, [data.buffer]);
    } catch (e) {
      fail(m.id, e);
    }
  }
};
