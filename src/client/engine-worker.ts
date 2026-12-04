/// <reference lib="webworker" />
// Runs the split engine off the main thread for the live preview.
import Module, { type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { checkMesh, EngineError, extractMesh, runSplit } from '../shared/engine';
import { smartCuts } from '../shared/smart';
import type { SplitParams } from '../shared/types';

declare const self: DedicatedWorkerGlobalScope;

let wasm: Promise<ManifoldToplevel> | null = null;
let soup: Float32Array | null = null;

function getWasm() {
  wasm ??= Module({ locateFile: () => wasmUrl }).then((w) => {
    w.setup();
    return w;
  });
  return wasm;
}

function reply(id: number, msg: object, transfer: Transferable[] = []) {
  self.postMessage({ id, ...msg }, transfer);
}

function fail(id: number, e: unknown) {
  const code = e instanceof EngineError ? e.code : 'internal';
  reply(id, { type: 'error', code, params: e instanceof EngineError ? e.params : {}, message: e instanceof Error ? e.message : String(e) });
}

self.onmessage = async (e: MessageEvent) => {
  const { id, type } = e.data;
  try {
    const w = await getWasm();
    if (type === 'load') {
      soup = e.data.soup as Float32Array;
      reply(id, { type: 'ok' });
    } else if (type === 'check') {
      reply(id, { type: 'ok', result: checkMesh(w, soup!) });
    } else if (type === 'split') {
      let last = 0;
      const res = runSplit(w, soup!, e.data.params as SplitParams, {
        forExport: false,
        onProgress: (stage, fraction) => {
          const now = performance.now();
          if (now - last < 120 && fraction < 1) return;
          last = now;
          reply(id, { type: 'progress', stage, fraction });
        },
      });
      const transfer: Transferable[] = [];
      for (const p of res.parts) transfer.push(p.mesh.positions.buffer, p.mesh.indices.buffer);
      reply(id, { type: 'ok', result: res }, transfer);
    } else if (type === 'smart') {
      reply(id, { type: 'ok', result: smartCuts(w, soup!, e.data.params as SplitParams) });
    } else if (type === 'sample') {
      const out = sample(w, e.data.name);
      reply(id, { type: 'ok', result: out }, [out.buffer]);
    }
  } catch (err) {
    fail(id, err);
  }
};

function toSoup(m: InstanceType<ManifoldToplevel['Manifold']>): Float32Array {
  const mesh = extractMesh(m);
  const out = new Float32Array(mesh.indices.length * 3);
  for (let i = 0; i < mesh.indices.length; i++) {
    const v = mesh.indices[i] * 3;
    out[i * 3] = mesh.positions[v];
    out[i * 3 + 1] = mesh.positions[v + 1];
    out[i * 3 + 2] = mesh.positions[v + 2];
  }
  return out;
}

function sample(w: ManifoldToplevel, name: string): Float32Array {
  const { Manifold, CrossSection } = w;
  w.setCircularSegments(96);
  const trash: { delete(): void }[] = [];
  const k = <T extends { delete(): void }>(x: T) => (trash.push(x), x);
  try {
    if (name === 'vase') {
      const pts: [number, number][] = [];
      for (let i = 0; i < 180; i++) {
        const a = (i / 180) * Math.PI * 2;
        const r = 80 + 9 * Math.cos(a * 7);
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      const star = k(new CrossSection([pts]));
      const outer = k(star.extrude(360, 90, 100, [1.35, 1.35]));
      const inner = k(k(star.offset(-5, 'Round')).extrude(360, 90, 100, [1.35, 1.35]));
      const hollow = k(outer.subtract(k(inner.translate([0, 0, 6]))));
      return toSoup(hollow);
    }
    // Arch: a slab with a round opening and a keystone.
    const slab = k(Manifold.cube([720, 160, 430]));
    const hole = k(k(Manifold.cylinder(200, 230, 230, 128, true)).rotate([90, 0, 0]).translate([360, 80, 150]));
    const lower = k(Manifold.cube([460, 200, 152]).translate([130, -20, -1]));
    const key = k(Manifold.cube([90, 190, 70]).translate([315, -15, 360]));
    const cornice = k(Manifold.cube([760, 190, 30]).translate([-20, -15, 430]));
    return toSoup(k(k(k(slab.subtract(hole)).subtract(lower)).add(k(Manifold.union([key, cornice])))));
  } finally {
    for (const t of trash) t.delete();
    w.setCircularSegments(32);
  }
}
