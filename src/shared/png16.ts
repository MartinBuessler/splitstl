// 16-bit greyscale PNG, written and read without a canvas (a canvas would round every sample to 8 bits).
// Used by the photo relief: its depth map download, and the HD depth computed on our GPU (gpu/depth3.py).
// Format: IHDR colour type 0 (grey), bit depth 16, samples big-endian, one filter byte per row, zlib data in IDAT.
import { unzlibSync, zlibSync } from 'fflate';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * PNG of `w` × `h` samples, row 0 at the top. Floats are clamped to [0, 1] and scaled to 0…65535; a Uint16Array is
 * written as is. Rows use the "Up" filter (smooth depth compresses much better), the first row none.
 */
export function encodePng16(w: number, h: number, values: Float32Array | Uint16Array): Uint8Array {
  if (!(w > 0 && h > 0) || values.length !== w * h) throw new Error('png16: size does not match the samples');
  const stride = w * 2;
  const raw = new Uint8Array(h * stride);
  for (let i = 0; i < w * h; i++) {
    const v = values instanceof Uint16Array ? values[i] : Math.round(Math.min(1, Math.max(0, values[i] || 0)) * 65535);
    raw[i * 2] = v >>> 8;
    raw[i * 2 + 1] = v & 0xff;
  }
  const filtered = new Uint8Array(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1), r = y * stride;
    filtered[o] = y === 0 ? 0 : 2;
    for (let x = 0; x < stride; x++) filtered[o + 1 + x] = y === 0 ? raw[r + x] : (raw[r + x] - raw[r - stride + x]) & 0xff;
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr[8] = 16; // bit depth
  ihdr[9] = 0; // colour type: greyscale
  // compression 0, filter method 0, no interlace
  const chunks: [string, Uint8Array][] = [['IHDR', ihdr], ['IDAT', zlibSync(filtered, { level: 6 })], ['IEND', new Uint8Array(0)]];
  const size = 8 + chunks.reduce((n, [, d]) => n + 12 + d.length, 0);
  const out = new Uint8Array(size);
  const ov = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  let p = 8;
  for (const [type, data] of chunks) {
    ov.setUint32(p, data.length);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    out.set(data, p + 8);
    ov.setUint32(p + 8 + data.length, crc32(out, p + 4, p + 8 + data.length));
    p += 12 + data.length;
  }
  return out;
}

/** Reads a greyscale PNG (8 or 16 bits, not interlaced) into samples scaled to 0…65535, row 0 at the top. */
export function decodePng16(bytes: Uint8Array): { w: number; h: number; data: Uint16Array } {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) throw new Error('png16: not a PNG');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8, w = 0, h = 0, depth = 0;
  const idat: Uint8Array[] = [];
  while (p + 12 <= bytes.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    if (p + 12 + len > bytes.length) throw new Error('png16: truncated');
    if (crc32(bytes, p + 4, p + 8 + len) !== dv.getUint32(p + 8 + len)) throw new Error(`png16: bad CRC in ${type}`);
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = dv.getUint32(p + 8);
      h = dv.getUint32(p + 12);
      depth = data[8];
      if (data[9] !== 0 || (depth !== 8 && depth !== 16)) throw new Error('png16: only 8- or 16-bit greyscale');
      if (data[12] !== 0) throw new Error('png16: interlaced PNG');
      if (w < 1 || h < 1 || w * h > 64e6) throw new Error('png16: bad size');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !idat.length) throw new Error('png16: no image data');
  const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let o = 0;
  for (const d of idat) (joined.set(d, o), (o += d.length));
  const bpp = depth / 8, stride = w * bpp;
  const z = unzlibSync(joined);
  if (z.length < h * (stride + 1)) throw new Error('png16: short image data');
  // Undo the per-row filters (None, Sub, Up, Average, Paeth), in place.
  const rows = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = z[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[dst + x - bpp] : 0;
      const b = y > 0 ? rows[dst - stride + x] : 0;
      const c = x >= bpp && y > 0 ? rows[dst - stride + x - bpp] : 0;
      let v = z[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (f !== 0) throw new Error(`png16: unknown filter ${f}`);
      rows[dst + x] = v & 0xff;
    }
  }
  const out = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = depth === 16 ? (rows[i * 2] << 8) | rows[i * 2 + 1] : rows[i] * 257;
  return { w, h, data: out };
}
