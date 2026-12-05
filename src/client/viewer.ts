import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Connector, MeshData, Vec3 } from '../shared/types';

export const PALETTE = [
  // museum edition: restrained, distinguishable tones (blue, ochre, sage, oxide red, violet, teal…)
  '#3b5f8f', '#b0894f', '#5f7f6b', '#9a4f4f', '#6d5f8f', '#4f8a8a',
  '#c2a35a', '#5b6b82', '#a8714a', '#4c6ea5', '#7a8f4f', '#8f5f7a',
];

export interface ViewerPart {
  id: string;
  cell: Vec3;
  mesh: MeshData;
  fits: boolean;
}

interface PartObject {
  id: string;
  cell: Vec3;
  object: THREE.Mesh;
  color: THREE.Color;
}

export interface ViewerOptions {
  showcase?: boolean;
  /** Camera distance relative to a tight fit of the bounding sphere (smaller = closer). */
  fit?: number;
  /** Direction from the target to the camera. */
  view?: [number, number, number];
}

const UP = new THREE.Vector3(0, 0, 1);

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private model: THREE.Mesh | null = null;
  private planes = new THREE.Group();
  private bed = new THREE.Group();
  private partsGroup = new THREE.Group();
  private pins: THREE.InstancedMesh | null = null;
  private grid: THREE.GridHelper | null = null;
  private parts: PartObject[] = [];
  private connectors: Connector[] = [];
  private size: Vec3 = [100, 100, 100];
  private bedSize: Vec3 = [256, 256, 256];
  private gridDims: Vec3 = [1, 1, 1];
  private explode = 0.35;
  /** Natural-joint split: each part's offset direction (part centre minus model centre), by pseudo cell. */
  private naturalDirs: Map<number, THREE.Vector3> | null = null;
  private naturalLift = 0;
  /** Tilted cut planes: the model's size in their frame (planes and parts are drawn in it, then turned back). */
  private cutSize: Vec3 | null = null;
  private showPlanes = true;
  private showBed = true;
  private needsRender = true;
  private hovered: PartObject | null = null;
  private selectedId: string | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer: { x: number; y: number } | null = null;
  private disposed = false;
  private resizeObserver: ResizeObserver;
  onHover: ((id: string | null, x: number, y: number) => void) | null = null;

  constructor(private container: HTMLElement, private opts: ViewerOptions = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';

    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 100000);
    this.camera.up.copy(UP);
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(0.6, 0.9, 1.1);
    this.camera.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.6);
    fill.position.set(-1, -0.4, 0.3);
    this.camera.add(fill);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => (this.needsRender = true));
    if (new URLSearchParams(location.search).has('demo')) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 3.5;
    }
    if (opts.showcase) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 1.2;
      this.controls.enableZoom = false;
      this.controls.enablePan = false;
    }

    this.scene.add(this.planes, this.bed, this.partsGroup);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      this.pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    });
    el.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.setHovered(null);
    });

    const loop = () => {
      if (this.disposed) return;
      requestAnimationFrame(loop);
      const moved = this.controls.update();
      if (this.pointer && this.parts.length && !this.opts.showcase) this.pick();
      if (moved || this.needsRender || this.opts.showcase) {
        this.needsRender = false;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  dispose() {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.clearParts();
    this.clearModel();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------- model ----------
  setModel(positions: Float32Array, size: Vec3, refit = true) {
    this.clearModel();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0xc5cad3, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
    this.model = new THREE.Mesh(g, m);
    this.scene.add(this.model);
    this.size = size;
    this.updateGrid();
    this.updateBed();
    if (refit) this.frame();
    this.needsRender = true;
  }

  /** Sets the scene extent when parts are shown without the source model (landing page). */
  setBounds(size: Vec3) {
    this.size = size;
    this.updateGrid();
    this.updateBed();
    this.needsRender = true;
  }

  clearModel() {
    if (!this.model) return;
    this.scene.remove(this.model);
    this.model.geometry.dispose();
    (this.model.material as THREE.Material).dispose();
    this.model = null;
    this.needsRender = true;
  }

  get hasModel() {
    return !!this.model;
  }

  /**
   * Frame of tilted cut planes: a column-major 4x4 matrix from the engine's coordinates (planes axis-aligned, min
   * corner at the origin) to the displayed model's, and the model's size in that frame. Null for untilted planes.
   */
  setFrame(matrix: number[] | null, cutSize: Vec3 | null) {
    this.cutSize = matrix ? cutSize : null;
    for (const g of [this.planes, this.partsGroup]) {
      if (matrix) {
        g.matrixAutoUpdate = false;
        g.matrix.fromArray(matrix);
      } else {
        g.matrixAutoUpdate = true;
        g.position.set(0, 0, 0);
        g.rotation.set(0, 0, 0);
        g.scale.set(1, 1, 1);
        g.updateMatrix();
      }
      g.matrixWorldNeedsUpdate = true;
    }
    this.needsRender = true;
  }

  setCuts(cuts: number[][]) {
    for (const c of [...this.planes.children]) {
      this.planes.remove(c);
      disposeObject(c);
    }
    const [sx, sy, sz] = this.cutSize ?? this.size;
    const pad = 1.08;
    const accent = new THREE.Color(cssVar('--accent', '#1d3f72'));
    cuts.forEach((list, a) => {
      for (const at of list) {
        let w = 0, h = 0;
        const rot = new THREE.Euler();
        const pos = new THREE.Vector3(sx / 2, sy / 2, sz / 2);
        if (a === 0) {
          w = sz * pad;
          h = sy * pad;
          rot.set(0, Math.PI / 2, 0);
          pos.x = at;
        } else if (a === 1) {
          w = sx * pad;
          h = sz * pad;
          rot.set(Math.PI / 2, 0, 0);
          pos.y = at;
        } else {
          w = sx * pad;
          h = sy * pad;
          pos.z = at;
        }
        const geo = new THREE.PlaneGeometry(w, h);
        const fill = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
        );
        const edge = new THREE.LineSegments(
          new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.85 }),
        );
        const grp = new THREE.Group();
        grp.add(fill, edge);
        grp.position.copy(pos);
        grp.rotation.copy(rot);
        grp.renderOrder = 2;
        this.planes.add(grp);
      }
    });
    this.updateVisibility();
  }

  setBed(bed: Vec3) {
    this.bedSize = bed;
    this.updateBed();
  }

  setOptions(o: { planes?: boolean; bed?: boolean }) {
    if (o.planes !== undefined) this.showPlanes = o.planes;
    if (o.bed !== undefined) this.showBed = o.bed;
    this.updateVisibility();
  }

  private updateBed() {
    for (const c of [...this.bed.children]) {
      this.bed.remove(c);
      disposeObject(c);
    }
    const [bx, by, bz] = this.bedSize;
    const box = new THREE.BoxGeometry(bx, by, bz);
    const lines = new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: new THREE.Color(cssVar('--faint', '#8b9097')), transparent: true, opacity: 0.9 }),
    );
    box.dispose();
    lines.position.set(bx / 2, by / 2, bz / 2);
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(bx, by),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(cssVar('--accent', '#1d3f72')), transparent: true, opacity: 0.12, depthWrite: false }),
    );
    plate.position.set(bx / 2, by / 2, 0.2);
    this.bed.add(lines, plate);
    this.positionBed();
    this.updateVisibility();
  }

  private positionBed() {
    const gap = Math.max(20, Math.max(...this.size) * 0.12);
    this.bed.position.set(this.size[0] + gap + this.extraOffset(0), 0, 0);
    this.needsRender = true;
  }

  private extraOffset(a: number) {
    // Room taken by the exploded view on the +side of an axis.
    if (this.naturalDirs) return this.parts.length ? 0.45 * this.size[a] * this.explode : 0;
    return this.parts.length ? ((this.gridDims[a] - 1) / 2) * this.gapFor(a) * this.explode : 0;
  }

  private updateGrid() {
    if (this.grid) {
      this.scene.remove(this.grid);
      disposeObject(this.grid);
    }
    const span = Math.max(...this.size, ...this.bedSize) * 3;
    const steps = [10, 20, 50, 100, 200, 500, 1000];
    const step = steps.find((s) => span / s <= 60) ?? 1000;
    const size = Math.ceil(span / step) * step;
    const dark = cssVar('--viewer-bg', '#eceae4').toLowerCase().startsWith('#1');
    this.grid = new THREE.GridHelper(size, size / step, dark ? 0x3a414b : 0xc9c5bc, dark ? 0x262b33 : 0xdcd8cf);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.set(this.size[0] / 2, this.size[1] / 2, -0.5);
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.9;
    this.scene.add(this.grid);
  }

  private updateVisibility() {
    const exploded = this.parts.length > 0 && this.explode > 0.01;
    this.planes.visible = this.showPlanes && !exploded;
    this.bed.visible = this.showBed;
    if (this.model) this.model.visible = this.parts.length === 0;
    this.needsRender = true;
  }

  // ---------- parts ----------
  showParts(parts: ViewerPart[], connectors: Connector[], grid: Vec3, natural = false) {
    this.clearParts();
    // A natural-joint split has no grid: parts fly away from the model's centre instead.
    this.gridDims = natural ? [1, 1, 1] : grid;
    this.naturalDirs = null;
    if (natural) {
      const c = new THREE.Vector3(this.size[0] / 2, this.size[1] / 2, this.size[2] / 2);
      this.naturalDirs = new Map();
      for (const p of parts) {
        const b = new THREE.Box3();
        const pos = p.mesh.positions;
        for (let k = 0; k < pos.length; k += 3) b.expandByPoint(new THREE.Vector3(pos[k], pos[k + 1], pos[k + 2]));
        this.naturalDirs.set(p.cell[0], b.getCenter(new THREE.Vector3()).sub(c));
      }
      let lowest = 0;
      for (const d of this.naturalDirs.values()) lowest = Math.min(lowest, d.z);
      this.naturalLift = -lowest;
    }
    // Dovetails are part of the meshes; only pins, pegs and magnets are drawn on their own.
    this.connectors = connectors.filter((c) => !c.dovetail);
    parts.forEach((p, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.mesh.positions, 3));
      g.setIndex(new THREE.BufferAttribute(p.mesh.indices, 1));
      g.computeVertexNormals();
      const color = new THREE.Color(p.fits ? PALETTE[i % PALETTE.length] : '#c62828');
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.02, flatShading: true });
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData.id = p.id;
      this.partsGroup.add(mesh);
      this.parts.push({ id: p.id, cell: p.cell, object: mesh, color });
    });
    if (this.connectors.length) {
      const geo = new THREE.CylinderGeometry(1, 1, 1, this.connectors[0].shape === 'hex' ? 6 : 16);
      const mat = new THREE.MeshStandardMaterial({ color: 0xffc533, roughness: 0.4 });
      this.pins = new THREE.InstancedMesh(geo, mat, this.connectors.length);
      this.partsGroup.add(this.pins);
    }
    this.applyExplode();
    this.updateBed();
    this.updateVisibility();
  }

  clearParts() {
    for (const p of this.parts) {
      p.object.geometry.dispose();
      (p.object.material as THREE.Material).dispose();
      this.partsGroup.remove(p.object);
    }
    this.parts = [];
    if (this.pins) {
      this.partsGroup.remove(this.pins);
      this.pins.geometry.dispose();
      (this.pins.material as THREE.Material).dispose();
      this.pins = null;
    }
    this.hovered = null;
    this.updateVisibility();
  }

  get hasParts() {
    return this.parts.length > 0;
  }

  setExplode(v: number) {
    this.explode = v;
    this.applyExplode();
    this.positionBed();
    this.updateVisibility();
  }

  private gapFor(a: number) {
    return Math.max(8, (0.45 * (this.cutSize ?? this.size)[a]) / this.gridDims[a]);
  }

  private offsetFor(cell: Vec3): THREE.Vector3 {
    if (this.naturalDirs) {
      const d = this.naturalDirs.get(cell[0]) ?? new THREE.Vector3();
      return d.clone().multiplyScalar(0.9 * this.explode).add(new THREE.Vector3(0, 0, 0.9 * this.explode * this.naturalLift));
    }
    const o = [0, 1, 2].map((a) => (cell[a] - (this.gridDims[a] - 1) / 2) * this.gapFor(a) * this.explode);
    return new THREE.Vector3(o[0], o[1], o[2] + ((this.gridDims[2] - 1) / 2) * this.gapFor(2) * this.explode);
  }

  private applyExplode() {
    for (const p of this.parts) p.object.position.copy(this.offsetFor(p.cell));
    if (this.pins) {
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const yAxis = new THREE.Vector3(0, 1, 0);
      this.connectors.forEach((c, i) => {
        const p = [0, 0, 0];
        p[c.axis] = c.at + (c.depthPos - c.depthNeg) / 2;
        p[(c.axis + 1) % 3] = c.u;
        p[(c.axis + 2) % 3] = c.v;
        const off = this.offsetFor(c.lo).add(this.offsetFor(c.hi)).multiplyScalar(0.5);
        const dir = new THREE.Vector3(c.axis === 0 ? 1 : 0, c.axis === 1 ? 1 : 0, c.axis === 2 ? 1 : 0);
        q.setFromUnitVectors(yAxis, dir);
        const len = c.depthNeg + c.depthPos;
        const r = c.shape === 'hex' ? c.diameter / Math.sqrt(3) : c.diameter / 2;
        m.compose(new THREE.Vector3(p[0], p[1], p[2]).add(off), q, new THREE.Vector3(r, len, r));
        this.pins!.setMatrixAt(i, m);
      });
      this.pins.instanceMatrix.needsUpdate = true;
    }
    this.needsRender = true;
  }

  highlight(id: string | null) {
    this.selectedId = id;
    this.refreshHighlight();
  }

  private setHovered(p: PartObject | null) {
    if (p === this.hovered) return;
    this.hovered = p;
    this.refreshHighlight();
    this.onHover?.(p?.id ?? null, this.pointer?.x ?? 0, this.pointer?.y ?? 0);
  }

  private refreshHighlight() {
    for (const p of this.parts) {
      const mat = p.object.material as THREE.MeshStandardMaterial;
      const on = p === this.hovered || p.id === this.selectedId;
      mat.emissive.set(on ? p.color : 0x000000);
      mat.emissiveIntensity = on ? 0.35 : 0;
    }
    this.needsRender = true;
  }

  private lastPick = 0;
  private pick() {
    const now = performance.now();
    if (now - this.lastPick < 50 || !this.pointer) return;
    this.lastPick = now;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2((this.pointer.x / r.width) * 2 - 1, -(this.pointer.y / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.parts.map((p) => p.object), false)[0];
    const part = hit ? this.parts.find((p) => p.object === hit.object) ?? null : null;
    this.setHovered(part);
    if (part) this.onHover?.(part.id, this.pointer.x, this.pointer.y);
  }

  // ---------- camera ----------
  frame() {
    const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(...this.size));
    const grow = [0, 1, 2].map((a) =>
      this.naturalDirs ? 0.45 * this.size[a] * (this.parts.length ? this.explode : 0) : ((this.gridDims[a] - 1) / 2) * this.gapFor(a) * (this.parts.length ? this.explode : 0),
    );
    box.min.sub(new THREE.Vector3(grow[0], grow[1], 0));
    box.max.add(new THREE.Vector3(grow[0], grow[1], grow[2] * 2));
    if (this.showBed && !this.opts.showcase) {
      const b = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(...this.bedSize));
      b.translate(this.bed.position);
      box.union(b);
    }
    // Find the closest camera distance at which all 8 box corners project inside the view.
    const center = box.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(...(this.opts.view ?? [0.9, -1.45, 0.85])).normalize();
    const corners: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const margin = this.opts.showcase ? 0.94 : 0.86;
    const span = box.getSize(new THREE.Vector3()).length() || 1;
    const fits = (d: number) => {
      this.camera.position.copy(center).addScaledVector(dir, d);
      this.camera.near = d / 1000;
      this.camera.far = d * 20 + span * 4;
      this.camera.lookAt(center);
      this.camera.updateMatrixWorld();
      this.camera.updateProjectionMatrix();
      for (const c of corners) {
        if (c.clone().applyMatrix4(this.camera.matrixWorldInverse).z > -this.camera.near) return false;
        const p = c.clone().project(this.camera);
        if (Math.abs(p.x) > margin || Math.abs(p.y) > margin) return false;
      }
      return true;
    };
    let lo = span * 0.01, hi = span * 20;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    const dist = hi * (this.opts.fit ?? 1);
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.camera.near = Math.max(0.1, dist / 1000);
    this.camera.far = dist * 20 + span * 4;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.needsRender = true;
  }

  render() {
    this.needsRender = true;
  }

  /** PNG of the current view at the given explode value (restored afterwards). */
  snapshot(explode = 0.45): Blob | null {
    const previous = this.explode;
    this.setExplode(explode);
    this.frame();
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    this.setExplode(previous);
    this.frame();
    const bin = atob(url.split(',')[1] || '');
    if (!bin) return null;
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  }
}

function cssVar(name: string, fallback: string) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function disposeObject(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  });
}
