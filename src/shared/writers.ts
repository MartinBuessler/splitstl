// File writers used by the free tools: everything runs in the browser.
import { strToU8 } from 'fflate';
import { weld } from './geometry';
import { simple3MF } from './package';
import { soupToSTL } from './stl';
import type { MeshData } from './types';

export type OutFormat = 'stl' | 'stl-ascii' | 'obj' | 'ply' | '3mf';

export const FORMAT_INFO: Record<OutFormat, { ext: string; mime: string; label: string }> = {
  stl: { ext: 'stl', mime: 'model/stl', label: 'STL (binary)' },
  'stl-ascii': { ext: 'stl', mime: 'model/stl', label: 'STL (ASCII)' },
  obj: { ext: 'obj', mime: 'text/plain', label: 'OBJ' },
  ply: { ext: 'ply', mime: 'application/octet-stream', label: 'PLY (binary)' },
  '3mf': { ext: '3mf', mime: 'model/3mf', label: '3MF' },
};

/** Shared vertices and triangle indices from a triangle soup. */
export function soupToMesh(soup: Float32Array): MeshData {
  const w = weld(soup);
  return { positions: w.verts, indices: w.tris };
}

export function asciiSTL(soup: Float32Array, name = 'model'): Uint8Array {
  const out: string[] = [`solid ${name}`];
  const f = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toPrecision(7));
  for (let i = 0; i < soup.length; i += 9) {
    const ax = soup[i + 3] - soup[i], ay = soup[i + 4] - soup[i + 1], az = soup[i + 5] - soup[i + 2];
    const bx = soup[i + 6] - soup[i], by = soup[i + 7] - soup[i + 1], bz = soup[i + 8] - soup[i + 2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    out.push(` facet normal ${f(nx)} ${f(ny)} ${f(nz)}`, '  outer loop');
    for (let k = 0; k < 9; k += 3) out.push(`   vertex ${f(soup[i + k])} ${f(soup[i + k + 1])} ${f(soup[i + k + 2])}`);
    out.push('  endloop', ' endfacet');
  }
  out.push(`endsolid ${name}`, '');
  return strToU8(out.join('\n'));
}

export function objFile(mesh: MeshData, name = 'model'): Uint8Array {
  const p = mesh.positions, idx = mesh.indices;
  const lines: string[] = [`# SplitSTL tools`, `o ${name}`];
  for (let i = 0; i < p.length; i += 3) lines.push(`v ${+p[i].toFixed(5)} ${+p[i + 1].toFixed(5)} ${+p[i + 2].toFixed(5)}`);
  for (let i = 0; i < idx.length; i += 3) lines.push(`f ${idx[i] + 1} ${idx[i + 1] + 1} ${idx[i + 2] + 1}`);
  lines.push('');
  return strToU8(lines.join('\n'));
}

export function plyFile(mesh: MeshData): Uint8Array {
  const nv = mesh.positions.length / 3, nf = mesh.indices.length / 3;
  const header = strToU8(
    `ply\nformat binary_little_endian 1.0\ncomment SplitSTL tools\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\n` +
      `element face ${nf}\nproperty list uchar int vertex_indices\nend_header\n`,
  );
  const out = new Uint8Array(header.length + nv * 12 + nf * 13);
  out.set(header);
  const dv = new DataView(out.buffer);
  let o = header.length;
  for (let i = 0; i < nv * 3; i++, o += 4) dv.setFloat32(o, mesh.positions[i], true);
  for (let i = 0; i < nf; i++) {
    dv.setUint8(o, 3);
    o += 1;
    for (let k = 0; k < 3; k++, o += 4) dv.setInt32(o, mesh.indices[i * 3 + k], true);
  }
  return out;
}

/** Writes one or several bodies (e.g. a plate and its text for two-colour printing). */
export function writeModel(format: OutFormat, bodies: { name: string; soup: Float32Array }[], title: string): Uint8Array {
  if (format === '3mf') return simple3MF(bodies.map((b) => ({ name: b.name, mesh: soupToMesh(b.soup) })), title);
  const all = bodies.length === 1 ? bodies[0].soup : concatSoups(bodies.map((b) => b.soup));
  if (format === 'stl') return soupToSTL(all, `SplitSTL tools ${title}`.slice(0, 79));
  if (format === 'stl-ascii') return asciiSTL(all, title.replace(/\s+/g, '_'));
  const mesh = soupToMesh(all);
  return format === 'obj' ? objFile(mesh, title.replace(/\s+/g, '_')) : plyFile(mesh);
}

export function concatSoups(list: Float32Array[]): Float32Array {
  const out = new Float32Array(list.reduce((n, s) => n + s.length, 0));
  let o = 0;
  for (const s of list) {
    out.set(s, o);
    o += s.length;
  }
  return out;
}

/** Bounding box, surface area and enclosed volume (mm³; only meaningful for a closed mesh). */
export function measureSoup(soup: Float32Array) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let area = 0, volume = 0;
  for (let i = 0; i < soup.length; i += 9) {
    for (let k = 0; k < 9; k += 3)
      for (let r = 0; r < 3; r++) {
        const v = soup[i + k + r];
        if (v < min[r]) min[r] = v;
        if (v > max[r]) max[r] = v;
      }
    const ax = soup[i], ay = soup[i + 1], az = soup[i + 2];
    const bx = soup[i + 3], by = soup[i + 4], bz = soup[i + 5];
    const cx = soup[i + 6], cy = soup[i + 7], cz = soup[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as [number, number, number], area, volume: Math.abs(volume), triangles: soup.length / 9 };
}

/** Open edges (holes) and edges shared by more than two triangles, after welding. */
export function meshHealth(soup: Float32Array) {
  const w = weld(soup);
  const edges = new Map<string, number>();
  const t = w.tris;
  for (let i = 0; i < t.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = t[i + k], b = t[i + ((k + 1) % 3)];
      const key = a < b ? a + ',' + b : b + ',' + a;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  let open = 0, nonManifold = 0;
  for (const n of edges.values()) {
    if (n === 1) open++;
    else if (n > 2) nonManifold++;
  }
  return { openEdges: open, nonManifoldEdges: nonManifold, degenerate: w.degenerate, watertight: open === 0 && nonManifold === 0 };
}
