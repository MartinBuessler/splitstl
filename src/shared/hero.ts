import type { Connector, MeshData, Vec3 } from './types';

/** Precomputed split shown on the landing page (no WASM needed there). */
export interface HeroScene {
  size: Vec3;
  grid: Vec3;
  parts: { id: string; cell: Vec3; fits: boolean; mesh: MeshData }[];
  connectors: Connector[];
  pins: number;
}

interface HeroHeader {
  size: Vec3;
  grid: Vec3;
  pins: number;
  connectors: Connector[];
  parts: { id: string; cell: Vec3; fits: boolean; nv: number; ni: number; wide: boolean }[];
}

const MAGIC = 0x484c5053; // "SPLH"

/** Binary layout: magic, header length, JSON header, then per part uint16 positions and uint16/uint32 indices. */
export function encodeHero(scene: HeroScene): Uint8Array {
  const header: HeroHeader = {
    size: scene.size,
    grid: scene.grid,
    pins: scene.pins,
    connectors: scene.connectors,
    parts: scene.parts.map((p) => ({
      id: p.id, cell: p.cell, fits: p.fits, nv: p.mesh.positions.length / 3, ni: p.mesh.indices.length, wide: p.mesh.positions.length / 3 > 65535,
    })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const pad4 = (n: number) => (n + 3) & ~3;
  let total = 8 + pad4(json.length);
  for (const p of header.parts) total += pad4(p.nv * 6) + pad4(p.ni * (p.wide ? 4 : 2));
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, json.length, true);
  out.set(json, 8);
  let o = 8 + pad4(json.length);
  scene.parts.forEach((p, i) => {
    const h = header.parts[i];
    const q = new Uint16Array(out.buffer, o, h.nv * 3);
    for (let k = 0; k < q.length; k++) q[k] = Math.round((Math.min(Math.max(p.mesh.positions[k], 0), scene.size[k % 3]) / scene.size[k % 3]) * 65535);
    o += pad4(h.nv * 6);
    if (h.wide) new Uint32Array(out.buffer, o, h.ni).set(p.mesh.indices);
    else new Uint16Array(out.buffer, o, h.ni).set(p.mesh.indices);
    o += pad4(h.ni * (h.wide ? 4 : 2));
  });
  return out;
}

export function decodeHero(bytes: Uint8Array): HeroScene {
  const buf = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('bad hero file');
  const len = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(8, 8 + len))) as HeroHeader;
  const pad4 = (n: number) => (n + 3) & ~3;
  let o = buf.byteOffset + 8 + pad4(len);
  const parts = header.parts.map((h) => {
    const q = new Uint16Array(buf.buffer, o, h.nv * 3);
    const positions = new Float32Array(h.nv * 3);
    for (let k = 0; k < positions.length; k++) positions[k] = (q[k] / 65535) * header.size[k % 3];
    o += pad4(h.nv * 6);
    const indices = h.wide ? new Uint32Array(buf.buffer.slice(o, o + h.ni * 4)) : Uint32Array.from(new Uint16Array(buf.buffer, o, h.ni));
    o += pad4(h.ni * (h.wide ? 4 : 2));
    return { id: h.id, cell: h.cell, fits: h.fits, mesh: { positions, indices } };
  });
  return { size: header.size, grid: header.grid, parts, connectors: header.connectors, pins: header.pins };
}
