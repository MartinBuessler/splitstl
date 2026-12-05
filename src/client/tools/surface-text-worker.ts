/// <reference lib="webworker" />
// Text or logo on a model: the geometry runs here, off the page (src/shared/surface-text.ts on manifold-3d).
//   load  {soup}            → the model as a closed solid (simple defects repaired), kept for the next calls
//   ghost {labels}          → each label's solid alone, for the live preview
//   apply {labels}          → the model with every label (+ the two-colour split when a label is raised), with progress
import Module, { type CrossSection, type Manifold, type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { buildManifold, EngineError } from '../../shared/engine';
import { logoOutline, Logo3DError, type VectorLayer } from '../../shared/logo3d';
import { applyLabels, glyphRegion, labelSolid, ModelSurface, ringsRegion, soupOf, SurfaceTextError, type Placement, type Ring } from '../../shared/surface-text';
import type { Warning } from '../../shared/types';

declare const self: DedicatedWorkerGlobalScope;

/** One label as the page sends it: its content (glyph outlines or traced logo layers), size and placement. */
export interface LabelMsg {
  /** Identifies the content (text + font, or the logo file) for the region cache. */
  key: string;
  glyphs?: Ring[][];
  layers?: VectorLayer[];
  /** Logo width / height. */
  aspect?: number;
  /** Label height (mm). */
  size: number;
  placement: Placement;
}

let wasm: Promise<ManifoldToplevel> | null = null;
let model: Manifold | null = null;
let surface: ModelSurface | null = null;
const regions = new Map<string, CrossSection>();

function getWasm() {
  wasm ??= Module({ locateFile: () => wasmUrl }).then((w) => {
    w.setup();
    return w;
  });
  return wasm;
}

function region(w: ManifoldToplevel, l: LabelMsg): CrossSection {
  const k = `${l.key}|${l.size}`;
  let cs = regions.get(k);
  if (cs) return cs;
  if (regions.size > 24) {
    for (const c of regions.values()) c.delete();
    regions.clear();
  }
  if (l.layers) {
    const width = Math.max(1, l.size * (l.aspect || 1));
    // Details thinner than about a nozzle line would not print: removed (smaller for small labels).
    const o = logoOutline(w, l.layers, width, Math.min(0.4, l.size / 40));
    cs = ringsRegion(w, o.rings, l.size);
  } else cs = glyphRegion(w, l.glyphs ?? [], l.size);
  regions.set(k, cs);
  return cs;
}

function reply(id: number, msg: object, transfer: Transferable[] = []) {
  self.postMessage({ id, ...msg }, transfer);
}

function code(e: unknown): string {
  if (e instanceof SurfaceTextError || e instanceof Logo3DError) return e.message;
  if (e instanceof EngineError) return e.code === 'not_manifold' ? 'model_not_manifold' : e.code;
  return /not manifold/i.test(String(e)) ? 'not_manifold' : 'internal';
}

self.onmessage = async (e: MessageEvent) => {
  const { id, type } = e.data;
  try {
    const w = await getWasm();
    if (type === 'load') {
      model?.delete();
      model = null;
      surface = null;
      for (const c of regions.values()) c.delete();
      regions.clear();
      const warnings: Warning[] = [];
      model = buildManifold(w, e.data.soup as Float32Array, warnings);
      surface = ModelSurface.of(model);
      reply(id, { type: 'ok', result: { triangles: model.numTri(), volume: model.volume(), repaired: warnings.some((x) => x.code === 'auto_repaired') } });
      return;
    }
    if (!model || !surface) throw new SurfaceTextError('no_model');
    const labels = e.data.labels as LabelMsg[];
    if (type === 'ghost') {
      const out: { soup: Float32Array | null; offModel: number; error?: string }[] = [];
      for (const l of labels) {
        try {
          const r = labelSolid(w, surface, region(w, l), l.placement);
          out.push({ soup: soupOf(r.solid), offModel: r.offModel });
          r.solid.delete();
        } catch (err) {
          out.push({ soup: null, offModel: 1, error: code(err) });
        }
      }
      reply(id, { type: 'ok', result: out }, out.flatMap((o) => (o.soup ? [o.soup.buffer] : [])));
    } else if (type === 'apply') {
      const inputs = labels.map((l) => ({ region: region(w, l), placement: l.placement }));
      const r = applyLabels(w, model, surface, inputs, (done, total) => reply(id, { type: 'progress', fraction: done / total }));
      try {
        const result = soupOf(r.result);
        const base = r.base ? soupOf(r.base) : null;
        const text = r.text ? soupOf(r.text) : null;
        const res = { result, base, text, offModel: r.offModel, volume: r.result.volume(), triangles: r.result.numTri(), status: r.result.status() };
        reply(id, { type: 'ok', result: res }, [result.buffer, ...(base ? [base.buffer] : []), ...(text ? [text.buffer] : [])]);
      } finally {
        r.result.delete();
        r.base?.delete();
        r.text?.delete();
      }
    }
  } catch (err) {
    console.warn(err);
    reply(id, { type: 'error', code: code(err) });
  }
};
