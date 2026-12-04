// Small three.js viewer for the free tools: shows one or more bodies, Z up, with an optional printer bed.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface Body {
  soup: Float32Array;
  color?: string;
}

// museum edition: stone first (a plaster cast look), then blue, ochre, sage
const COLORS = ['#b9ab8f', '#3b5f8f', '#b0894f', '#5f7f6b'];

export class MiniViewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private bed = new THREE.Group();
  private frame = 0;

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.appendChild(this.renderer.domElement);
    // Frames are drawn on demand: draw again when the browser gives a lost WebGL context back.
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.requestRender());
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => this.requestRender());
    // ?demo=1 turns the model slowly (used to record the home page clips).
    if (new URLSearchParams(location.search).has('demo')) {
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 5;
    }
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, -1.4, 2.2);
    this.camera.add(sun);
    this.scene.add(this.camera, this.group, this.bed);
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

  /** Replaces the displayed bodies; `frame` re-centres the camera, looking along `view` (from the camera to the model, reversed). */
  show(bodies: Body[], frame = true, view?: [number, number, number]) {
    this.clear();
    bodies.forEach((b, i) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.soup, 3));
      g.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: b.color ?? COLORS[i % COLORS.length], roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
      this.group.add(new THREE.Mesh(g, mat));
    });
    if (frame) this.frameAll(view);
    this.requestRender();
  }

  /** A ready-made object (e.g. a GLB with vertex colours), Z up like the bodies. */
  async showObject(obj: THREE.Object3D, frame = true) {
    this.clear();
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.computeVertexNormals();
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat) {
          mat.side = THREE.DoubleSide;
          mat.roughness = 0.6;
          mat.metalness = 0.02;
        }
      }
    });
    this.group.add(obj);
    if (frame) this.frameAll();
    this.requestRender();
  }

  private clear() {
    for (const c of [...this.group.children]) {
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
      this.group.remove(c);
    }
  }

  /** Outline of the printer's build volume, from the origin. */
  setBed(size: [number, number, number] | null, ok = true) {
    for (const c of [...this.bed.children]) this.bed.remove(c);
    if (!size) return this.requestRender();
    const [x, y, z] = size;
    const box = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(x, y, z).translate(x / 2, y / 2, z / 2)),
      new THREE.LineBasicMaterial({ color: ok ? 0x22a06b : 0xc62828, transparent: true, opacity: 0.7 }),
    );
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(x, y).translate(x / 2, y / 2, -0.05), new THREE.MeshBasicMaterial({ color: ok ? 0x22a06b : 0xc62828, transparent: true, opacity: 0.08 }));
    this.bed.add(box, plate);
    this.requestRender();
  }

  frameAll(view: [number, number, number] = [0.9, -1.3, 0.95]) {
    const box = new THREE.Box3().setFromObject(this.group);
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
