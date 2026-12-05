// Three.js drawing of a G-code toolpath: the whole path as one line strip coloured in the shader (feature type,
// speed, height or tool; travel moves hidden on request; layers outside the slider range not drawn; lower layers
// faded), the current layer as small extrusion beads (instanced prisms), and a nozzle marker for the move scrubber.
import * as THREE from 'three';
import { FEATURES, type ParsedFile } from '../../shared/gcode';

export type ColorMode = 'type' | 'speed' | 'layer' | 'tool';

export const FEATURE_COLORS: Record<string, string> = {
  travel: '#7ea6d8', outer: '#e0702e', inner: '#f0b429', overhang: '#2a6fdb', solid: '#8e44ad', top: '#d63031', bottom: '#6c5ce7',
  infill: '#a0413c', bridge: '#2a9d8f', gap: '#b5c234', skirt: '#16a085', support: '#4caf50', supportInterface: '#9ccc65',
  ironing: '#ff8fb1', tower: '#8a8f99', custom: '#5d6d7e', other: '#34495e',
};
const RAMP = ['#2c4f8f', '#2a9d8f', '#8bc34a', '#f0b429', '#d63031'];
const TOOL_DEFAULT = ['#e0702e', '#2a6fdb', '#4caf50', '#d63031', '#8e44ad', '#f0b429', '#16a085', '#5d6d7e'];
/** CSS gradient of the speed and height ramp, for the legend. */
export const RAMP_CSS = `linear-gradient(90deg, ${RAMP.join(', ')})`;

/** Filament colours as drawn: near-white filaments get a grey tone so they show on the white page. */
export function toolColors(fileColors: string[]): string[] {
  return Array.from({ length: 16 }, (_, i) => {
    const c = fileColors[i];
    if (!c) return TOOL_DEFAULT[i % TOOL_DEFAULT.length];
    const col = new THREE.Color(c);
    const lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    return lum > 0.82 ? '#' + col.lerp(new THREE.Color('#9aa0a6'), 0.55).getHexString() : c;
  });
}

function ramp(t: number, out: THREE.Color) {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  return out.set(RAMP[i]).lerp(new THREE.Color(RAMP[i + 1]), x - i);
}

const VERT = /* glsl */ `
attribute float aKind;
attribute float aTool;
attribute float aFeed;
uniform int uMode;
uniform vec3 uKind[17];
uniform vec3 uTool[16];
uniform vec3 uRamp[5];
uniform float uFeedMin;
uniform float uFeedMax;
uniform float uZMin;
uniform float uZMax;
uniform float uHiStart;
uniform float uPlayEnd;
uniform float uDim;
uniform float uTravel;
flat varying vec3 vColor;
flat varying float vHide;
vec3 ramp(float t) {
  float x = clamp(t, 0.0, 1.0) * 4.0;
  int i = int(min(3.0, floor(x)));
  return mix(uRamp[i], uRamp[i + 1], x - float(i));
}
void main() {
  float id = float(gl_VertexID);
  bool travel = aKind < 0.5;
  vec3 c;
  if (travel) c = uKind[0];
  else if (uMode == 0) c = uKind[int(aKind + 0.5)];
  else if (uMode == 1) c = ramp((aFeed / 60.0 - uFeedMin) / max(0.001, uFeedMax - uFeedMin));
  else if (uMode == 2) c = ramp((position.z - uZMin) / max(0.001, uZMax - uZMin));
  else c = uTool[int(aTool + 0.5)];
  if (id <= uHiStart) c = mix(c, vec3(1.0), uDim);
  vColor = c;
  vHide = ((travel && uTravel < 0.5) || id > uPlayEnd) ? 1.0 : 0.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = /* glsl */ `
flat varying vec3 vColor;
flat varying float vHide;
void main() {
  if (vHide > 0.5) discard;
  gl_FragColor = vec4(vColor, 1.0);
}`;

export class GcodeView {
  readonly group = new THREE.Group();
  private data: ParsedFile | null = null;
  private line: THREE.Line | null = null;
  private mat: THREE.ShaderMaterial;
  private beads: THREE.InstancedMesh | null = null;
  private beadIds: Uint32Array = new Uint32Array(0);
  private marker: THREE.Mesh;
  private beadGeo: THREE.BufferGeometry;
  private beadMat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.02 });
  mode: ColorMode = 'type';
  lo = 0;
  hi = 0;
  showTravel = false;
  showBeads = true;
  dim = true;
  private tools: string[] = toolColors([]);
  private play = 1;

  constructor() {
    // three compiles ShaderMaterial as GLSL ES 3.00 (WebGL 2): gl_VertexID and flat varyings are available.
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uMode: { value: 0 },
        uKind: { value: FEATURES.map((f) => new THREE.Color(FEATURE_COLORS[f])) },
        uTool: { value: this.tools.map((c) => new THREE.Color(c)) },
        uRamp: { value: RAMP.map((c) => new THREE.Color(c)) },
        uFeedMin: { value: 0 },
        uFeedMax: { value: 1 },
        uZMin: { value: 0 },
        uZMax: { value: 1 },
        uHiStart: { value: -1 },
        uPlayEnd: { value: 1e12 },
        uDim: { value: 0.55 },
        uTravel: { value: 0 },
      },
    });
    this.beadGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, false).rotateZ(-Math.PI / 2).translate(0.5, 0, 0);
    this.marker = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3, 18).rotateX(-Math.PI / 2).translate(0, 0, 1.5), new THREE.MeshStandardMaterial({ color: '#1d3f72', roughness: 0.4 }));
  }

  get layers() {
    return this.data ? this.data.layerStart.length : 0;
  }

  /** Vertex range of layer L: its moves end at vertices (start, end]. */
  layerRange(L: number): [number, number] {
    const d = this.data!;
    const start = d.layerStart[L];
    const end = L + 1 < d.layerStart.length ? d.layerStart[L + 1] : d.count - 1;
    return [start, end];
  }

  /** Loads a parsed file; the toolpath is shifted by `offset` (to sit on the printer bed drawn from 0). */
  setData(d: ParsedFile, offset: [number, number]) {
    this.disposeData();
    this.data = d;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.pos.subarray(0, d.count * 3), 3));
    g.setAttribute('aKind', new THREE.BufferAttribute(d.kind.subarray(0, d.count), 1));
    g.setAttribute('aTool', new THREE.BufferAttribute(d.tool.subarray(0, d.count), 1));
    g.setAttribute('aFeed', new THREE.BufferAttribute(d.feed.subarray(0, d.count), 1));
    const s = d.stats;
    // Frame on the extrusions, not on homing and parking moves.
    g.boundingBox = new THREE.Box3(new THREE.Vector3(...s.min), new THREE.Vector3(...s.max));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    this.line = new THREE.Line(g, this.mat);
    this.line.frustumCulled = false;
    this.group.position.set(offset[0], offset[1], 0);
    this.group.add(this.line);
    const u = this.mat.uniforms;
    u.uFeedMin.value = s.feedMin;
    u.uFeedMax.value = Math.max(s.feedMin + 1, s.feedMax);
    u.uZMin.value = s.min[2];
    u.uZMax.value = Math.max(s.min[2] + 0.1, s.max[2]);
    this.tools = toolColors(s.toolColors);
    u.uTool.value = this.tools.map((c) => new THREE.Color(c));
    this.lo = 0;
    this.hi = Math.max(0, this.layers - 1);
    this.play = 1;
    this.update(true);
  }

  toolColor(i: number) {
    return this.tools[i % 16];
  }

  /** Redraws after a change of range, mode or options; `beads` rebuilds the current layer's beads. */
  update(beads = false) {
    if (!this.data || !this.line) return;
    const u = this.mat.uniforms;
    u.uMode.value = ['type', 'speed', 'layer', 'tool'].indexOf(this.mode);
    u.uTravel.value = this.showTravel ? 1 : 0;
    const [hiStart, hiEnd] = this.layerRange(this.hi);
    const start = this.layerRange(this.lo)[0];
    this.line.geometry.setDrawRange(start, hiEnd - start + 1);
    // Lower layers fade only while a layer is inspected (not when the whole print is shown).
    u.uHiStart.value = this.dim && this.hi > this.lo && this.hi < this.layers - 1 ? hiStart : -1;
    const playEnd = this.play >= 1 ? hiEnd : hiStart + Math.round((hiEnd - hiStart) * this.play);
    u.uPlayEnd.value = playEnd;
    if (beads) this.buildBeads();
    if (this.beads) {
      let n = 0;
      while (n < this.beadIds.length && this.beadIds[n] <= playEnd) n++;
      this.beads.count = n;
      this.beads.visible = this.showBeads;
    }
    const d = this.data;
    // The marker joins the group only while scrubbing, so it never counts in the framing box.
    if (this.play < 1) {
      if (!this.marker.parent) this.group.add(this.marker);
      this.marker.position.set(d.pos[playEnd * 3], d.pos[playEnd * 3 + 1], d.pos[playEnd * 3 + 2]);
    } else if (this.marker.parent) this.group.remove(this.marker);
  }

  /** Fraction of the current layer's moves drawn (1 = all). */
  setPlay(f: number) {
    this.play = f;
    this.update();
  }

  /** Index of the move shown last when scrubbing, and how many moves the current layer has. */
  playInfo(): { at: number; total: number } {
    const [a, b] = this.layerRange(this.hi);
    return { at: Math.round((b - a) * this.play), total: b - a };
  }

  /** Colour of a vertex in the current mode (for the beads and the legend). */
  private colorOf(i: number, out: THREE.Color) {
    const d = this.data!;
    const s = d.stats;
    if (this.mode === 'type') return out.set(FEATURE_COLORS[FEATURES[d.kind[i]]]);
    if (this.mode === 'speed') return ramp((d.feed[i] / 60 - s.feedMin) / Math.max(0.001, s.feedMax - s.feedMin), out);
    if (this.mode === 'layer') return ramp((d.pos[i * 3 + 2] - s.min[2]) / Math.max(0.001, s.max[2] - s.min[2]), out);
    return out.set(this.tools[d.tool[i] % 16]);
  }

  private buildBeads() {
    if (this.beads) {
      this.group.remove(this.beads);
      this.beads.dispose();
      this.beads = null;
    }
    const d = this.data!;
    const [a, b] = this.layerRange(this.hi);
    let n = 0;
    for (let i = a + 1; i <= b; i++) if (d.kind[i]) n++;
    if (!n || n > 150_000) {
      this.beadIds = new Uint32Array(0);
      return;
    }
    const zHere = d.layerZ[this.hi], zBelow = this.hi > 0 ? d.layerZ[this.hi - 1] : 0;
    const h = Math.min(0.6, Math.max(0.08, Number.isFinite(zHere - zBelow) && zHere - zBelow > 0 ? zHere - zBelow : 0.2));
    const w = Math.max(0.2, d.stats.nozzle * 1.1);
    const mesh = new THREE.InstancedMesh(this.beadGeo, this.beadMat, n);
    const ids = new Uint32Array(n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), dir = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    let k = 0;
    for (let i = a + 1; i <= b; i++) {
      if (!d.kind[i]) continue;
      const x0 = d.pos[(i - 1) * 3], y0 = d.pos[(i - 1) * 3 + 1], z0 = d.pos[(i - 1) * 3 + 2];
      dir.set(d.pos[i * 3] - x0, d.pos[i * 3 + 1] - y0, d.pos[i * 3 + 2] - z0);
      const len = dir.length();
      if (len < 1e-6) dir.set(1, 0, 0);
      else dir.divideScalar(len);
      q.setFromUnitVectors(X, dir);
      p.set(x0, y0, z0 - h / 2);
      sc.set(Math.max(len, 1e-3), w, h);
      m.compose(p, q, sc);
      mesh.setMatrixAt(k, m);
      mesh.setColorAt(k, this.colorOf(i, col));
      ids[k++] = i;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    this.beads = mesh;
    this.beadIds = ids;
    this.group.add(mesh);
  }

  private disposeData() {
    if (this.line) {
      this.group.remove(this.line);
      this.line.geometry.dispose();
      this.line = null;
    }
    if (this.beads) {
      this.group.remove(this.beads);
      this.beads.dispose();
      this.beads = null;
    }
    this.data = null;
  }
}
