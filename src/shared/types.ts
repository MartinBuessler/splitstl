export type Vec3 = [number, number, number];
export type Axis = 0 | 1 | 2;
export type ConnectorType = 'pins' | 'pegs' | 'magnets' | 'none';

export interface ConnectorOptions {
  type: ConnectorType;
  /** Pin / peg / magnet diameter in mm. */
  diameter: number;
  /** Engagement depth on each side of the cut, in mm (magnet thickness for magnets). */
  depth: number;
  /** Radial clearance added to holes, in mm. */
  clearance: number;
}

export interface SplitParams {
  /** Quarter turns around X, then Y, then Z. */
  rotation: Vec3;
  /** Free rotation around Z in degrees, applied after the quarter turns. */
  yaw?: number;
  /** Uniform scale applied after rotation (unit conversion included). */
  scale: number;
  /** Printer build volume in mm. */
  bed: Vec3;
  /** Safety margin kept free on every bed axis, in mm. */
  margin: number;
  /** Cut plane positions per axis, in transformed model coordinates (min corner at origin). */
  cuts: [number[], number[], number[]];
  connector: ConnectorOptions;
  /** Rotate each part so that its largest cut face lies on the bed. */
  orient: boolean;
  /** Engrave each part's ID into its cut faces. */
  labels?: boolean;
  /** "grid": cut planes through the whole model (default). "natural": each piece cut on its own at its narrowest joints (Pro). */
  mode?: SplitMode;
  /** Material estimate shown in the README. */
  estimate?: { material: string; infill: number; pricePerKg: number };
}

export interface MeshData {
  positions: Float32Array;
  indices: Uint32Array;
}

export interface Connector {
  axis: Axis;
  /** Plane position along `axis`. */
  at: number;
  /** Coordinates on the plane, along axes (axis+1)%3 and (axis+2)%3. */
  u: number;
  v: number;
  diameter: number;
  depthNeg: number;
  depthPos: number;
  lo: Vec3;
  hi: Vec3;
}

export interface PartResult {
  id: string;
  cell: Vec3;
  /** Mesh in model coordinates (for preview). */
  mesh: MeshData;
  /** Mesh rotated and placed on the build plate (export only). */
  printMesh?: MeshData;
  size: Vec3;
  printSize: Vec3;
  volume: number;
  fits: boolean;
  /** Cut face lying on the bed, e.g. "+X". Null when no cut face is used. */
  downFace: string | null;
  connectors: number;
  /** Whether the part ID could be engraved (only set when labels are on). */
  labeled?: boolean;
}

export interface PinGroup {
  diameter: number;
  length: number;
  count: number;
  mesh?: MeshData;
}

export interface Warning {
  code: string;
  params?: Record<string, string | number>;
}

export type SplitMode = 'grid' | 'natural';

/** One joint of a natural-joint split: two parts meeting on a cut plane. */
export interface Join {
  axis: Axis;
  at: number;
  lo: string;
  hi: string;
  connectors: number;
}

export interface SplitResult {
  mode: SplitMode;
  /** Natural-joint split only: which parts meet where, in assembly order. */
  joins?: Join[];
  parts: PartResult[];
  /** Fit-test coupon (export only): three blocks with tighter / chosen / looser holes, plus a pin. */
  coupon?: MeshData;
  connectors: Connector[];
  pins: PinGroup[];
  warnings: Warning[];
  modelSize: Vec3;
  cuts: [number[], number[], number[]];
  grid: Vec3;
  volume: number;
  triangles: number;
  timings: Record<string, number>;
}

export type ProgressFn = (stage: string, fraction: number) => void;
