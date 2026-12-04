// Reads a coloured model in the browser for the colour split: GLB / glTF (texture or vertex colours), OBJ with its
// MTL and pictures, coloured PLY, or a ZIP of any of them. Nothing is uploaded: sidecar files are served to the
// three.js loaders from memory through blob URLs.
import * as THREE from 'three';
import { unzipSync } from 'fflate';
import type { ColorPart, PartTexture, TexImage, Wrap } from '../../shared/colorsplit';

/** `message` is a reason key: unsupported, empty, compressed, missing, bad. */
export class ColorLoadError extends Error {
  constructor(public reason: string, public detail = '') {
    super(reason);
  }
}

export type ColorFormat = 'gltf' | 'obj' | 'ply';

export interface LoadedModel {
  name: string;
  format: ColorFormat;
  /** The model as loaded, for the "original" view (file units, file axes). */
  root: THREE.Object3D;
  parts: ColorPart[];
  /** Files the model refers to but that were not given (textures are then white). */
  missing: string[];
  textured: boolean;
  vertexColored: boolean;
}

export const COLOR_ACCEPT = '.glb,.gltf,.bin,.obj,.mtl,.ply,.zip,.png,.jpg,.jpeg,.webp,.bmp,.tga';
const MAIN: [RegExp, ColorFormat][] = [[/\.glb$/i, 'gltf'], [/\.gltf$/i, 'gltf'], [/\.obj$/i, 'obj'], [/\.ply$/i, 'ply']];
const MAX_TEXTURE = 4096;

const baseOf = (path: string) => {
  let s = path.split(/[?#]/)[0];
  try {
    s = decodeURIComponent(s);
  } catch {
    /* keep */
  }
  return (s.split(/[\\/]/).pop() || '').toLowerCase();
};

/** Every given file, ZIPs opened, by lower-case file name. */
async function gather(files: File[]): Promise<Map<string, { name: string; bytes: Uint8Array }>> {
  const out = new Map<string, { name: string; bytes: Uint8Array }>();
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) {
      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(bytes);
      } catch {
        throw new ColorLoadError('bad');
      }
      for (const [path, data] of Object.entries(entries)) {
        if (path.endsWith('/') || /(^|\/)__MACOSX\//.test(path) || !data.length) continue;
        const b = baseOf(path);
        if (!out.has(b)) out.set(b, { name: path.split('/').pop()!, bytes: data });
      }
    } else out.set(baseOf(f.name), { name: f.name, bytes });
  }
  return out;
}

/** A white pixel stands in for a missing picture. */
let whitePixel = '';
const white = () => {
  if (whitePixel) return whitePixel;
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1, 1);
  return (whitePixel = c.toDataURL('image/png'));
};

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };

export async function loadColorModel(files: File[]): Promise<LoadedModel> {
  const all = await gather(files);
  let main: { key: string; name: string; bytes: Uint8Array; format: ColorFormat } | null = null;
  for (const [re, format] of MAIN) {
    for (const [key, f] of all)
      if (re.test(key)) {
        main = { key, name: f.name, bytes: f.bytes, format };
        break;
      }
    if (main) break;
  }
  if (!main) throw new ColorLoadError('unsupported');
  const urls = new Map<string, string>();
  for (const [key, f] of all) {
    if (key === main.key) continue;
    const ext = key.split('.').pop() || '';
    urls.set(key, URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' })));
  }
  const missing = new Set<string>();
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (/^(data|blob):/i.test(url)) return url;
    const key = baseOf(url);
    const u = urls.get(key);
    if (u) return u;
    missing.add(key);
    return /\.(png|jpe?g|webp|bmp|tga|gif)$/i.test(key) ? white() : url;
  });
  let root: THREE.Object3D;
  try {
    root = await parse(main, all, manager);
    await texturesReady(root);
  } catch (e) {
    if (e instanceof ColorLoadError) throw e;
    const msg = String((e as Error)?.message ?? e);
    if (/draco|ktx2|basisu|meshopt/i.test(msg)) throw new ColorLoadError('compressed');
    if (missing.size) throw new ColorLoadError('missing', [...missing].join(', '));
    throw new ColorLoadError('bad', msg);
  } finally {
    // Pictures are decoded once loaded; the buffers are no longer needed.
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 60_000);
  }
  const parts = partsOf(root);
  if (!parts.length) throw new ColorLoadError('empty');
  return {
    name: main.name, format: main.format, root, parts, missing: [...missing],
    textured: parts.some((p) => !!p.texture), vertexColored: parts.some((p) => !!p.colors),
  };
}

async function parse(main: { name: string; bytes: Uint8Array; format: ColorFormat }, all: Map<string, { bytes: Uint8Array }>, manager: THREE.LoadingManager): Promise<THREE.Object3D> {
  const buf = main.bytes.buffer.slice(main.bytes.byteOffset, main.bytes.byteOffset + main.bytes.byteLength) as ArrayBuffer;
  if (main.format === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.parseAsync(buf, '');
    return gltf.scene;
  }
  if (main.format === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    const text = new TextDecoder().decode(main.bytes);
    const loader = new OBJLoader(manager);
    const lib = /^\s*mtllib\s+(.+?)\s*$/m.exec(text)?.[1];
    const mtlKey = (lib && all.has(baseOf(lib)) ? baseOf(lib) : [...all.keys()].find((k) => k.endsWith('.mtl'))) ?? null;
    if (mtlKey) {
      const { MTLLoader } = await import('three/examples/jsm/loaders/MTLLoader.js');
      const materials = new MTLLoader(manager).parse(new TextDecoder().decode(all.get(mtlKey)!.bytes), '');
      materials.preload();
      loader.setMaterials(materials);
    }
    return loader.parse(text);
  }
  const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js');
  const g = new PLYLoader(manager).parse(buf);
  if (!g.getAttribute('position')?.count) throw new ColorLoadError('empty');
  const hasColor = !!g.getAttribute('color');
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: hasColor, color: 0xffffff }));
}

const materialsOf = (o: THREE.Object3D) => {
  const m = (o as THREE.Mesh).material;
  return (Array.isArray(m) ? m : m ? [m] : []) as (THREE.Material & { map?: THREE.Texture | null; color?: THREE.Color; vertexColors?: boolean })[];
};

/** OBJ/MTL pictures load after the parse: wait until every map has its picture (30 s at most). */
async function texturesReady(root: THREE.Object3D) {
  const maps: THREE.Texture[] = [];
  root.traverse((o) => materialsOf(o).forEach((m) => m.map && maps.push(m.map)));
  const ready = (t: THREE.Texture) => {
    const img = t.image as (HTMLImageElement & { complete?: boolean }) | undefined;
    return !!img && (!(img instanceof HTMLImageElement) || (img.complete && img.naturalWidth > 0));
  };
  const until = Date.now() + 30_000;
  while (maps.some((t) => !ready(t)) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
}

/** Linear RGB per vertex, 3 floats each, from any colour attribute (normalised integers included). */
function colorArray(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) {
    out[i * 3] = a.getX(i);
    out[i * 3 + 1] = a.getY(i);
    out[i * 3 + 2] = a.getZ(i);
  }
  return out;
}

function uvArray(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(a.count * 2);
  for (let i = 0; i < a.count; i++) {
    out[i * 2] = a.getX(i);
    out[i * 2 + 1] = a.getY(i);
  }
  return out;
}

const images = new WeakMap<object, TexImage>();
/** The picture of a texture as RGBA bytes (at most 4096 px a side), row 0 at the top. */
function imageOf(t: THREE.Texture): TexImage | null {
  const img = t.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number; data?: ArrayLike<number> } | null;
  if (!img) return null;
  const cached = images.get(img);
  if (cached) return cached;
  const w0 = img.naturalWidth || img.width || 0, h0 = img.naturalHeight || img.height || 0;
  if (!w0 || !h0) return null;
  let out: TexImage;
  if (img.data && img.data.length === w0 * h0 * 4) out = { width: w0, height: h0, data: img.data as Uint8Array };
  else {
    const s = Math.min(1, MAX_TEXTURE / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(h0 * s));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    try {
      ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);
      out = { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
    } catch {
      return null;
    }
  }
  images.set(img, out);
  return out;
}

const wrapOf = (w: THREE.Wrapping): Wrap => (w === THREE.ClampToEdgeWrapping ? 'clamp' : w === THREE.MirroredRepeatWrapping ? 'mirror' : 'repeat');

function textureOf(t: THREE.Texture): PartTexture | null {
  const image = imageOf(t);
  if (!image) return null;
  if (t.matrixAutoUpdate) t.updateMatrix();
  const e = t.matrix.elements;
  const identity = e[0] === 1 && e[1] === 0 && e[3] === 0 && e[4] === 1 && e[6] === 0 && e[7] === 0;
  const bitmap = typeof ImageBitmap !== 'undefined' && t.image instanceof ImageBitmap;
  return { image, flipY: t.flipY && !bitmap, wrapS: wrapOf(t.wrapS), wrapT: wrapOf(t.wrapT), uvMatrix: identity ? null : Array.from(e) };
}

/** Every visible mesh (and material group) as a colour part, positions in world space and file axes. */
function partsOf(root: THREE.Object3D): ColorPart[] {
  root.updateMatrixWorld(true);
  const parts: ColorPart[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
    const g = mesh.geometry as THREE.BufferGeometry;
    const pos = g.getAttribute('position');
    if (!pos || pos.count < 3) return;
    const world = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      world[i * 3] = v.x + 0;
      world[i * 3 + 1] = v.y + 0;
      world[i * 3 + 2] = v.z + 0;
    }
    const mirrored = mesh.matrixWorld.determinant() < 0;
    const index = g.getIndex();
    const total = index ? index.count : pos.count;
    const mats = materialsOf(mesh);
    const groups = g.groups.length && Array.isArray(mesh.material) ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const grp of groups) {
      const mat = mats[grp.materialIndex ?? 0];
      if (!mat || mat.visible === false) continue;
      const end = Math.min(total, grp.start + (Number.isFinite(grp.count) ? grp.count : total));
      const n = Math.floor((end - grp.start) / 3);
      if (n < 1) continue;
      const idx = new Uint32Array(n * 3);
      for (let t = 0; t < n; t++)
        for (let k = 0; k < 3; k++) {
          const at = grp.start + t * 3 + (mirrored && k ? 3 - k : k);
          idx[t * 3 + k] = index ? index.getX(at) : at;
        }
      const map = mat.map ?? null;
      const uvAttr = map ? (g.getAttribute(map.channel ? `uv${map.channel}` : 'uv') ?? g.getAttribute('uv')) : null;
      const colAttr = mat.vertexColors ? g.getAttribute('color') : null;
      const texture = map && uvAttr ? textureOf(map) : null;
      const c = mat.color;
      parts.push({
        positions: world, indices: idx,
        uvs: texture && uvAttr ? uvArray(uvAttr) : null,
        colors: colAttr ? colorArray(colAttr) : null, colorSize: 3,
        factor: c ? [c.r, c.g, c.b] : [1, 1, 1],
        texture,
      });
    }
  });
  return parts;
}
