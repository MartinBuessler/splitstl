// manifold-3d in the page (booleans for the relief and gift tools), loaded on first use.
import Module, { type Manifold, type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { weld } from '../../shared/geometry';

let wasm: Promise<ManifoldToplevel> | null = null;

export function manifold(): Promise<ManifoldToplevel> {
  wasm ??= Module({ locateFile: () => wasmUrl }).then((w) => {
    w.setup();
    return w;
  });
  return wasm;
}

/** Closed triangle soup → Manifold (vertices welded). Throws if the soup is not a closed solid. */
export function toManifold(w: ManifoldToplevel, soup: Float32Array): Manifold {
  const m = weld(soup);
  const mesh = new w.Mesh({ numProp: 3, vertProperties: m.verts, triVerts: m.tris });
  mesh.merge();
  const out = new w.Manifold(mesh);
  if (out.status() !== 'NoError') {
    out.delete();
    throw new Error('not_manifold');
  }
  return out;
}

/** Manifold → triangle soup (for the viewer and the file writers). */
export function toSoup(m: Manifold): Float32Array {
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
