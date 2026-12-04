import type { MeshData } from './types';

/** Parses a binary or ASCII STL into a triangle soup (9 floats per triangle). */
export function parseSTL(input: ArrayBuffer | Uint8Array): Float32Array {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + n * 50 === bytes.byteLength) return parseBinary(dv, n);
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(1024, bytes.byteLength)));
  if (/^\s*solid/i.test(head)) {
    const soup = parseAscii(new TextDecoder().decode(bytes));
    if (soup.length) return soup;
  }
  if (bytes.byteLength >= 84) {
    const n = Math.min(dv.getUint32(80, true), Math.floor((bytes.byteLength - 84) / 50));
    return parseBinary(dv, n);
  }
  throw new Error('invalid_stl');
}

function parseBinary(dv: DataView, n: number): Float32Array {
  const out = new Float32Array(n * 9);
  let o = 84;
  for (let t = 0; t < n; t++) {
    o += 12; // normal
    for (let k = 0; k < 9; k++) {
      out[t * 9 + k] = dv.getFloat32(o, true);
      o += 4;
    }
    o += 2;
  }
  return out;
}

function parseAscii(text: string): Float32Array {
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
  const vals: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) vals.push(+m[1], +m[2], +m[3]);
  const n = Math.floor(vals.length / 9) * 9;
  return new Float32Array(vals.slice(0, n));
}

/** Writes a triangle soup as binary STL. */
export function soupToSTL(soup: Float32Array, header = 'SplitSTL'): Uint8Array {
  const n = soup.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  writeHeader(new Uint8Array(buf), header);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const b = t * 9;
    writeTri(dv, o, soup[b], soup[b + 1], soup[b + 2], soup[b + 3], soup[b + 4], soup[b + 5], soup[b + 6], soup[b + 7], soup[b + 8]);
    o += 50;
  }
  return new Uint8Array(buf);
}

/** Writes an indexed mesh as binary STL. */
export function meshToSTL(mesh: MeshData, header = 'SplitSTL', offset: [number, number, number] = [0, 0, 0]): Uint8Array {
  const { positions: p, indices: idx } = mesh;
  const n = idx.length / 3;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  writeHeader(new Uint8Array(buf), header);
  dv.setUint32(80, n, true);
  let o = 84;
  const [ox, oy, oz] = offset;
  for (let t = 0; t < n; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    writeTri(dv, o, p[a] + ox, p[a + 1] + oy, p[a + 2] + oz, p[b] + ox, p[b + 1] + oy, p[b + 2] + oz, p[c] + ox, p[c + 1] + oy, p[c + 2] + oz);
    o += 50;
  }
  return new Uint8Array(buf);
}

function writeHeader(bytes: Uint8Array, header: string) {
  const h = new TextEncoder().encode(header.slice(0, 79));
  bytes.set(h, 0);
}

function writeTri(
  dv: DataView, o: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l; ny /= l; nz /= l;
  dv.setFloat32(o, nx, true);
  dv.setFloat32(o + 4, ny, true);
  dv.setFloat32(o + 8, nz, true);
  dv.setFloat32(o + 12, ax, true);
  dv.setFloat32(o + 16, ay, true);
  dv.setFloat32(o + 20, az, true);
  dv.setFloat32(o + 24, bx, true);
  dv.setFloat32(o + 28, by, true);
  dv.setFloat32(o + 32, bz, true);
  dv.setFloat32(o + 36, cx, true);
  dv.setFloat32(o + 40, cy, true);
  dv.setFloat32(o + 44, cz, true);
  dv.setUint16(o + 48, 0, true);
}
