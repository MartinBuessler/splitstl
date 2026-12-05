// G-code viewer worker: reads the dropped file (streamed, never uploaded) and sends back the toolpath arrays.
import { GcodeFileError, parseGcodeFile } from '../../shared/gcode';

self.onmessage = async (ev: MessageEvent<{ file: Blob; plate?: number }>) => {
  const { file, plate } = ev.data;
  try {
    let last = 0;
    const r = await parseGcodeFile(file, {
      plate,
      onProgress: (f) => {
        if (f - last >= 0.02 || f === 1) {
          last = f;
          (self as unknown as Worker).postMessage({ type: 'progress', f });
        }
      },
    });
    const transfer = [r.pos.buffer, r.kind.buffer, r.tool.buffer, r.feed.buffer, r.layerStart.buffer, r.layerZ.buffer];
    (self as unknown as Worker).postMessage({ type: 'done', result: r }, transfer);
  } catch (e) {
    const code = e instanceof GcodeFileError ? e.message : e instanceof RangeError ? 'memory' : 'read_failed';
    (self as unknown as Worker).postMessage({ type: 'error', code, detail: String(e) });
  }
};
