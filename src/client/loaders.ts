import * as THREE from 'three';
import { parseSTL } from '../shared/stl';

export class LoadError extends Error {}

export const ACCEPT = '.stl,.obj,.3mf,.glb,.gltf';

/** Reads a model file into a triangle soup (Z up, file units). */
export async function loadModelFile(file: File): Promise<Float32Array> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const buf = await file.arrayBuffer();
  switch (ext) {
    case 'stl':
      try {
        return parseSTL(buf);
      } catch {
        throw new LoadError('invalid_stl');
      }
    case 'obj': {
      const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
      return soupFromObject(new OBJLoader().parse(new TextDecoder().decode(buf)), false);
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
      return soupFromObject(new ThreeMFLoader().parse(buf), false);
    }
    case 'glb':
    case 'gltf': {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      return soupFromObject(gltf.scene, true);
    }
    default:
      throw new LoadError('unsupported');
  }
}

/** Flattens every mesh under `root` into world-space triangles. glTF is Y-up, so it is turned Z-up. */
export function soupFromObject(root: THREE.Object3D, yUp: boolean): Float32Array {
  root.updateMatrixWorld(true);
  const chunks: Float32Array[] = [];
  let total = 0;
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const g = mesh.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    if (!pos) return;
    const idx = g.getIndex();
    const count = idx ? idx.count : pos.count;
    const out = new Float32Array(Math.floor(count / 3) * 9);
    for (let i = 0; i < out.length / 3; i++) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      if (yUp) {
        out[i * 3] = v.x;
        out[i * 3 + 1] = -v.z;
        out[i * 3 + 2] = v.y;
      } else {
        out[i * 3] = v.x;
        out[i * 3 + 1] = v.y;
        out[i * 3 + 2] = v.z;
      }
    }
    chunks.push(out);
    total += out.length;
  });
  if (!total) throw new LoadError('empty_mesh');
  const soup = new Float32Array(total);
  let o = 0;
  for (const c of chunks) {
    soup.set(c, o);
    o += c.length;
  }
  return soup;
}

export function soupFromGeometry(g: THREE.BufferGeometry): Float32Array {
  const ng = g.index ? g.toNonIndexed() : g;
  return new Float32Array(ng.getAttribute('position').array as ArrayLike<number>);
}

/** Gzip-compresses bytes with the native CompressionStream when available. */
export async function gzip(data: Uint8Array): Promise<Blob> {
  if ('CompressionStream' in globalThis) {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
    return await new Response(stream).blob();
  }
  const { gzipSync } = await import('fflate');
  return new Blob([gzipSync(data, { level: 6 }) as BlobPart]);
}

export async function gunzip(data: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(data);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  if ('DecompressionStream' in globalThis) {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const { gunzipSync } = await import('fflate');
  return gunzipSync(bytes);
}
