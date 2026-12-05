// Viewer of the "text on a model" tool: the model, the labels as ghost solids, a click (or tap) picks a point on the
// model. Same look as mini-viewer.ts (Z up, stone material, on-demand frames); a drag still turns the view.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface Pick {
  point: [number, number, number];
  normal: [number, number, number];
}

const STONE = '#b9ab8f';

const material = (color: string, opacity = 1) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide, transparent: opacity < 1, opacity, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

function meshOf(soup: Float32Array, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(soup, 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

function dispose(group: THREE.Group) {
  for (const c of [...group.children]) {
    const m = c as THREE.Mesh;
    m.geometry?.dispose();
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
    group.remove(c);
  }
}

export class SurfaceViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000);
  private controls: OrbitControls;
  private modelGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private resultGroup = new THREE.Group();
  private model: THREE.Mesh | null = null;
  private frame = 0;
  private raycaster = new THREE.Raycaster();
  onPick: ((p: Pick) => void) | null = null;

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.requestRender());
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.requestRender());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, -1.4, 2.2);
    this.camera.add(sun);
    this.scene.add(this.camera, this.modelGroup, this.ghostGroup, this.resultGroup);
    // A click or a tap (little movement, short press) picks a point; a drag turns the view.
    let down: { x: number; y: number; t: number } | null = null;
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, t: performance.now() }));
    canvas.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), long = performance.now() - down.t;
      down = null;
      if (moved > 6 || long > 600) return;
      const hit = this.pickAt(e.clientX, e.clientY);
      if (hit) this.onPick?.(hit);
    });
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  private resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.controls.update()) this.requestRender();
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** Point and outward normal of the model under a screen position, or null. */
  pickAt(clientX: number, clientY: number): Pick | null {
    if (!this.model) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObject(this.model, false)[0];
    if (!hit?.face) return null;
    const n = hit.face.normal.clone();
    // The side seen from the camera is the outside (also for files with inverted triangles).
    if (n.dot(this.raycaster.ray.direction) > 0) n.negate();
    return { point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z] };
  }

  /** Screen position (client px) of a model point, for tests and hints. */
  screenOf(p: [number, number, number]): [number, number] {
    const v = new THREE.Vector3(...p).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }

  setModel(soup: Float32Array) {
    dispose(this.modelGroup);
    dispose(this.ghostGroup);
    dispose(this.resultGroup);
    this.model = meshOf(soup, material(STONE));
    this.model.geometry.computeBoundingSphere();
    this.modelGroup.add(this.model);
    this.modelGroup.visible = true;
    this.frameAll();
  }

  /** Label solids drawn over the model (the preview before computing). */
  setGhosts(list: { soup: Float32Array; color: string; opacity: number }[]) {
    dispose(this.ghostGroup);
    for (const g of list) this.ghostGroup.add(meshOf(g.soup, material(g.color, g.opacity)));
    this.requestRender();
  }

  /** The computed model (replaces the model and its ghosts), or null to go back to the preview. */
  setResult(bodies: { soup: Float32Array; color: string }[] | null) {
    dispose(this.resultGroup);
    for (const b of bodies ?? []) this.resultGroup.add(meshOf(b.soup, material(b.color)));
    this.modelGroup.visible = this.ghostGroup.visible = !bodies;
    this.requestRender();
  }

  frameAll(view: [number, number, number] = [0.9, -1.3, 0.95]) {
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const d = (sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.15;
    const dir = new THREE.Vector3(...view).normalize();
    this.camera.position.copy(sphere.center).addScaledVector(dir, d);
    this.camera.near = Math.max(0.01, d / 1000);
    this.camera.far = d * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(sphere.center);
    this.controls.update();
    this.requestRender();
  }
}
