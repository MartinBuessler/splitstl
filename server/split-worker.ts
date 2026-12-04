// Worker thread: runs the split engine and writes the downloadable files for one job at a time.
import { parentPort } from 'node:worker_threads';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import Module from 'manifold-3d';
import { EngineError, runSplit } from '../src/shared/engine';
import { buildPackage } from '../src/shared/package';
import { parseSTL } from '../src/shared/stl';
import type { SplitParams } from '../src/shared/types';

export interface WorkRequest {
  jobId: string;
  dir: string;
  name: string;
  params: SplitParams;
  maxTriangles: number;
  /** Order confirmation added to the README when the export is sold (durable-medium confirmation). */
  orderNote?: string;
}

const wasmReady = Module().then((w) => {
  w.setup();
  return w;
});

parentPort!.on('message', async (req: WorkRequest) => {
  const wasm = await wasmReady;
  let last = 0;
  const post = (msg: object) => parentPort!.postMessage({ jobId: req.jobId, ...msg });
  try {
    const raw = readFileSync(join(req.dir, 'input.stl.gz'));
    const bytes = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
    const soup = parseSTL(bytes);
    if (soup.length / 9 > req.maxTriangles) throw new EngineError('too_many_triangles', { max: req.maxTriangles });
    const res = runSplit(wasm, soup, req.params, {
      forExport: true,
      onProgress: (stage, fraction) => {
        const now = Date.now();
        if (now - last < 250 && fraction < 1) return;
        last = now;
        post({ type: 'progress', stage, fraction });
      },
    });
    post({ type: 'progress', stage: 'packaging', fraction: 0 });
    const previewPath = join(req.dir, 'preview.png');
    const preview = existsSync(previewPath) ? new Uint8Array(readFileSync(previewPath)) : undefined;
    const pkg = buildPackage(res, req.params, req.name, req.orderNote, preview);
    writeFileSync(join(req.dir, 'output.zip'), pkg.zip);
    writeFileSync(join(req.dir, 'output.3mf'), pkg.threeMF);
    post({
      type: 'done',
      summary: {
        parts: res.parts.length,
        connectors: res.connectors.length,
        pins: res.pins.map((p) => ({ diameter: p.diameter, length: p.length, count: p.count })),
        warnings: res.warnings,
        modelSize: res.modelSize,
        grid: res.grid,
        files: pkg.files,
        zipBytes: pkg.zip.length,
        threeMFBytes: pkg.threeMF.length,
        partsTooBig: res.parts.filter((p) => !p.fits).length,
        modelHash: createHash('sha256').update(bytes).digest('hex'),
        timings: res.timings,
      },
    });
  } catch (e) {
    const code = e instanceof EngineError ? e.code : e instanceof Error && e.message === 'invalid_stl' ? 'invalid_stl' : 'internal';
    post({ type: 'error', code, message: e instanceof Error ? e.message : String(e) });
  }
});
