// Gridfinity generator core: storage bins and baseplates built with manifold-3d (same code in the browser and in Node).
//
// Dimension reference: gridfinity-rebuilt-openscad by kennetek and contributors (MIT licence,
// https://github.com/kennetek/gridfinity-rebuilt-openscad, src/core/standard.scad and src/core/gridfinity-baseplate.scad),
// which implements the Gridfinity system by Zack Freedman (also MIT). Only the published numbers are used here; the
// geometry is re-implemented from scratch (no OpenSCAD code copied). Credit line suggested for the tool page:
// "Gridfinity by Zack Freedman. Dimensions after gridfinity-rebuilt-openscad (MIT)."
//
// Dimensions used (mm):
// - Grid pitch 42 x 42, height unit 7. A bin of `units` is units x 7 tall from the underside of its feet to the top of its
//   wall, base included and stacking lip excluded (gridfinity-rebuilt `fromGridfinityUnits`, BASE_HEIGHT = 7).
// - Bin footprint n x 42 - 0.5 (0.25 clearance on each side, BASE_TOP_DIMENSIONS 41.5), outer corner radius 3.75
//   (BASE_TOP_RADIUS = 7.5 / 2).
// - Foot (one per cell), BASE_PROFILE from the bottom: 0.8 at 45 deg, 1.8 vertical, 2.15 at 45 deg (4.75 tall), so the
//   underside is 35.6 square with a 0.8 radius, then 0.25 straight up: the feet stay separate up to 5 (the 5 mm base,
//   h_base in earlier gridfinity-rebuilt), so the gaps between feet clear the baseplate ridges, which reach 5 above a
//   seated bin's underside. Default floor top at 7 (BASE_HEIGHT).
// - Stacking lip, STACKING_LIP_LINE from its inner bottom edge: 0.7 at 45 deg, 1.8 vertical, 1.9 at 45 deg out to the
//   outer wall; top filleted with r 0.6 (STACKING_LIP_FILLET_RADIUS), which lowers it to 3.55 above the wall top;
//   1.2 vertical support under the inner edge (STACKING_LIP_SUPPORT_HEIGHT), then 45 deg back to the wall.
//   A bin stacked on a lipped bin seats 0.35 below the lower bin's wall top.
// - Magnet holes 6.5 x 2.4 deep (MAGNET_HOLE_RADIUS, MAGNET_HOLE_DEPTH), M3 screw holes 3.0 x 6 deep, at +-13 from the
//   cell centre on each axis (26 apart, HOLE_DISTANCE_FROM_BOTTOM_EDGE 4.8 from the 35.6 underside).
// - Dividers 1.2 thick (d_div). Label tab 15.85 deep at most (_tab_depth), 36 deg support underneath
//   (_tab_support_angle), 1.2 thick at its tip (_tab_support_height). Wall default 1.2 (spec minimum d_wall 0.95).
// - Baseplate: pitch 42, outer corner radius 4 (BASEPLATE_OUTER_RADIUS), pocket profile _BASEPLATE_PROFILE from the
//   pocket bottom: 0.7 at 45 deg, 1.8 vertical, 2.15 at 45 deg (4.65), plus 0.35 straight below it so a bin's
//   underside sits 5 below the virtual top (BASEPLATE_HEIGHT 5). The knife-edge ridges are trimmed 0.1 mm (flat 0.2 mm
//   between cells, 0.1 mm at the border) so booleans stay robust; bins sit exactly as on the standard plate.
// - Baseplate screws: M3 through holes 3.5 with a 5.5 x 3 counterbore from below (BASEPLATE_SCREW_COUNTERBORE_*), at
//   the same +-13 positions, so screws from underneath go into the bins' screw holes.
//   Plates with magnets or screws get a floor (magnets 3.4, screws 4.0, both 6.4 = bp_h_bot) that is skeletonised
//   from below (1 mm skin left under each pocket, solid islands around every hole).
// - Half grid (21 mm pitch), after gridfinity-rebuilt-openscad's `half_grid` option (gridfinity-rebuilt-bins.scad:
//   grid_dimensions = GRID_DIMENSIONS_MM / 2, "Implies only corners"; src/core/base.scad: individual_base_size_mm =
//   grid_dimensions - BASE_GAP_MM): feet 20.5 square on a 21 mm pitch with the same profile, bin sizes in 0.5 steps of
//   the 42 mm unit, magnet and screw holes only at the bin's four outer corners (4.8 from the bottom outline, i.e. 8 mm
//   in from the grid outline, where a standard plate has its holes). Half-grid plates (and the 21 mm half cells that fill
//   a drawer) use the same pocket profile on 21 mm cells, without holes.
// - Drawer fit: drawer minus 0.5 clearance, as many cells as fit, the rest as a solid border (or one 21 mm half row /
//   column where it fits), centred or pushed to the front-left. Tiles split the plate on cell boundaries, so each
//   seam runs along the middle of a ridge and every tile edge is exactly a standard plate border.
// - Connectors: butterfly (double dovetail) keys pressed in from below across each seam, one per cell along it,
//   10 long x 8 wide, 4 at the waist, 2 deep, keys 0.15 smaller per side and 1.8 thick. Plates without magnets or
//   screws get a 2.6 mm floor to hold them (skeletonised like the others, 6 mm solid band along every cell edge).
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import type { MeshData } from './types';

type Vec2 = [number, number];
type Vec3 = [number, number, number];

// Stacking lip, insets from the bin's outer wall, z from the wall top.
const LIP_INNER = 2.6; // inset of the lip's inner bottom edge
const LIP_SUPPORT = 1.2;
const LIP_FILLET = 0.6;
/** Height of the fillet centre: the unrounded lip tip is at 4.4, tangent length r / tan(22.5 deg). */
const LIP_ARC_Z = 4.4 - LIP_FILLET / Math.tan(Math.PI / 8);

/** Gridfinity constants (mm), for the UI and for callers that place bins on plates. */
export const GF = {
  pitch: 42,
  /** Half-grid pitch. */
  halfPitch: 21,
  unit: 7,
  /** Bin footprint is n * pitch - gap. */
  gap: 0.5,
  binRadius: 3.75,
  plateRadius: 4,
  /** Height of the foot profile. */
  footHeight: 4.75,
  /** Height where the feet merge into one block (profile + 0.25 straight). */
  footBlock: 5,
  /** Standard floor top of a bin (BASE_HEIGHT). */
  baseHeight: 7,
  /** Height of the filleted stacking lip above the wall top. */
  lipHeight: LIP_ARC_Z + LIP_FILLET, // 3.55
  /** A bin stacked on a lipped bin seats this far below the lower bin's wall top. */
  stackSink: 0.35,
  magnetDiameter: 6.5,
  magnetDepth: 2.4,
  screwDiameter: 3,
  screwDepth: 6,
  /** Hole offset from the cell centre on each axis. */
  holeOffset: 13,
  divider: 1.2,
  /** Ridge trim of the baseplate top (see header). */
  plateTrim: 0.1,
  /** Total clearance taken off a drawer size before filling it (0.25 per side). */
  drawerClearance: 0.5,
  /** Butterfly connector keys across tile seams (see header). */
  connector: { length: 10, width: 8, waist: 4, depth: 2, clearance: 0.15, thickness: 1.8, floor: 2.6, band: 6 },
  /** Safety margin taken off the printer bed when splitting a plate into tiles (as in the split editor). */
  bedMargin: 5,
  limits: {
    binGrid: [1, 8] as Vec2,
    plateGrid: [1, 10] as Vec2,
    units: [2, 12] as Vec2,
    wall: [0.8, 2.4] as Vec2,
    floor: [0.8, 20] as Vec2,
    /** Smallest compartment side, which bounds the number of dividers. */
    minCompartment: 10,
    drawer: [42.5, 2000] as Vec2,
  },
};

const PITCH = GF.pitch;
const UNIT = GF.unit;
const R_BIN = GF.binRadius;
const R_PLATE = GF.plateRadius;
const FOOT = GF.footHeight;
const BLOCK = GF.footBlock;
const HALF_TOP = (PITCH - GF.gap) / 2; // 20.75
const DIV = GF.divider;
const HOLE = GF.holeOffset;
/** Segments per 90 deg corner of every rounded rectangle. */
const SEG = 8;
const HOLE_SEG = 32;

// Foot profile as (inset from the 41.5 top outline, z).
const FOOT_RINGS: Ring[] = [
  { inset: 2.95, z: 0 },
  { inset: 2.15, z: 0.8 },
  { inset: 2.15, z: 2.6 },
  { inset: 0, z: FOOT },
  { inset: 0, z: BLOCK },
];

// Label tab.
const TAB_DEPTH = 15.85;
const TAB_TIP = 1.2;
const TAB_SLOPE = Math.tan((36 * Math.PI) / 180);

// Baseplate.
const PLATE_SEAT = 5; // a bin's underside sits this far below the plate's virtual top
const TRIM = GF.plateTrim;
const SKIN = 1;

export interface BinParams {
  /** Grid cells along X and Y, 1..8 (0.5..8 in 0.5 steps with `half`). */
  gx: number;
  gy: number;
  /** Half-grid feet (21 mm pitch): sizes in 0.5 steps, magnet and screw holes only at the four outer corners. */
  half?: boolean;
  /** Height in 7 mm units, 2..12 (base included, stacking lip excluded). */
  units: number;
  /** Divider walls across X (compartments along X = dividersX + 1) and across Y; bounded so compartments stay >= 10 mm. */
  dividersX: number;
  dividersY: number;
  /** Stacking lip on top (adds GF.lipHeight). */
  lip: boolean;
  /** 6.5 x 2.4 magnet holes under every cell. */
  magnets: boolean;
  /** M3 screw holes (3.0 x 6) under every cell, through the magnet holes when both are on. */
  screws: boolean;
  /** Rounded ramp at the front (-Y) of every compartment. */
  scoop: boolean;
  /** Label shelf along the back (+Y) of every compartment. */
  labelTab: boolean;
  /** Outer wall thickness, 0.8..2.4 mm. */
  wall: number;
  /** Floor thickness above the feet block (z = 5), mm, 0.8..20 (default 2: floor top at the standard 7 mm). */
  floor?: number;
  /** No compartments: a solid block (the lip, magnets and screws still apply). */
  solid?: boolean;
}

export const DEFAULT_BIN: BinParams = {
  gx: 2,
  gy: 1,
  units: 6,
  dividersX: 1,
  dividersY: 0,
  lip: true,
  magnets: false,
  screws: false,
  scoop: true,
  labelTab: true,
  wall: 1.2,
  floor: 2,
  solid: false,
  half: false,
};

export interface BaseplateParams {
  /** Grid cells along X and Y, 1..10 (ignored when fitMm is set; 0.5 steps with `half`). */
  gx: number;
  gy: number;
  /** Half-grid plate: 21 mm cells (no magnet or screw holes). */
  half?: boolean;
  /** 6.5 x 2.4 magnet holes, open on top. */
  magnets: boolean;
  /** M3 through holes with a counterbore underneath, to screw bins down from below. */
  screws: boolean;
  /** Inner drawer size: the plate gets as many cells as fit (max 10 x 10) and a solid border, centred, filling the drawer
   *  minus GF.drawerClearance. */
  fitMm?: [number, number];
}

export const DEFAULT_BASEPLATE: BaseplateParams = { gx: 4, gy: 4, magnets: false, screws: false };

export interface Compartment {
  /** Centre and size in mesh coordinates (bin centred on X/Y, underside at z = 0). */
  x: number;
  y: number;
  w: number;
  d: number;
}

export interface LabelTab extends Compartment {
  /** Height of the flat label surface. */
  z: number;
}

export interface GridfinityMesh {
  mesh: MeshData;
  size: Vec3;
  /** mm^3 */
  volume: number;
}

export interface BinInfo {
  params: Required<BinParams>;
  compartments: Compartment[];
  /** Visible flat label surfaces (empty when there is no room for a tab or labelTab is off); along the back wall of a
   *  lipped bin the strip under the lip support is left out. */
  tabs: LabelTab[];
  /** Top of the floor inside compartments. */
  floorZ: number;
  /** Scoop radius actually used (0 = none). */
  scoopRadius: number;
}

export interface BaseplateInfo {
  params: BaseplateParams;
  gx: number;
  gy: number;
  /** Solid border added on each side (X, Y) when fitting a drawer. */
  padding: Vec2;
  /** z of a seated bin's underside. */
  seatZ: number;
  /** Floor thickness under the pockets (0 = open pockets). */
  floor: number;
}

export type BinResult = GridfinityMesh & BinInfo;
export type BaseplateResult = GridfinityMesh & BaseplateInfo;

// ---------------------------------------------------------------------------------------------------------------------
// Parameters

function num(v: unknown, name: string, lo: number, hi: number, def: number, int = false): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > 1e4) throw new RangeError(`gridfinity_invalid_${name}`);
  const x = int ? Math.round(v) : v;
  return Math.min(hi, Math.max(lo, x));
}

const bool = (v: unknown, def: boolean) => (v === undefined || v === null ? def : !!v);

/** Grid size in 42 mm units: whole numbers, or 0.5 steps on a half grid. */
function cells(v: unknown, name: string, lo: number, hi: number, def: number, half: boolean): number {
  if (!half) return num(v, name, lo, hi, def, true);
  const x = num(v, name, 0.5, hi, def, false);
  return Math.min(hi, Math.max(0.5, Math.round(x * 2) / 2));
}

/** Upper wall top of the compartments (dividers stop here). */
function compartmentTop(units: number, lip: boolean, wall: number) {
  const H = units * UNIT;
  return lip ? H - LIP_SUPPORT - (LIP_INNER - wall) : H;
}

function maxDividers(inner: number) {
  return Math.max(0, Math.floor((inner + DIV) / (GF.limits.minCompartment + DIV)) - 1);
}

/** Validates and clamps bin parameters. Throws RangeError('gridfinity_invalid_<name>') on non-numeric or absurd values. */
export function normalizeBin(input: Partial<BinParams> = {}): Required<BinParams> {
  const L = GF.limits;
  const half = bool(input.half, false);
  const gx = cells(input.gx, 'gx', L.binGrid[0], L.binGrid[1], DEFAULT_BIN.gx, half);
  const gy = cells(input.gy, 'gy', L.binGrid[0], L.binGrid[1], DEFAULT_BIN.gy, half);
  const units = num(input.units, 'units', L.units[0], L.units[1], DEFAULT_BIN.units, true);
  const wall = num(input.wall, 'wall', L.wall[0], L.wall[1], DEFAULT_BIN.wall);
  const lip = bool(input.lip, DEFAULT_BIN.lip);
  const W = gx * PITCH - GF.gap, D = gy * PITCH - GF.gap;
  const dividersX = num(input.dividersX, 'dividersX', 0, maxDividers(W - 2 * wall), 0, true);
  const dividersY = num(input.dividersY, 'dividersY', 0, maxDividers(D - 2 * wall), 0, true);
  // Leave at least 3 mm of compartment depth above the floor.
  const floorMax = Math.max(L.floor[0], Math.min(L.floor[1], compartmentTop(units, lip, wall) - BLOCK - 3));
  const floor = num(input.floor, 'floor', L.floor[0], floorMax, Math.min(DEFAULT_BIN.floor!, floorMax));
  return {
    gx, gy, units, dividersX, dividersY, lip, wall, floor, half,
    magnets: bool(input.magnets, DEFAULT_BIN.magnets),
    screws: bool(input.screws, DEFAULT_BIN.screws),
    scoop: bool(input.scoop, DEFAULT_BIN.scoop),
    labelTab: bool(input.labelTab, DEFAULT_BIN.labelTab),
    solid: bool(input.solid, false),
  };
}

/** Cells that fit a drawer (inner size in mm), capped at 10 x 10, and the solid border on each side. */
export function gridForDrawer(mm: [number, number]): { gx: number; gy: number; padding: Vec2; capped: boolean } {
  const [lo, hi] = GF.limits.drawer;
  const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (!Array.isArray(mm) || mm.length !== 2 || !ok(mm[0]) || !ok(mm[1])) throw new RangeError('gridfinity_invalid_fitMm');
  const avail = [mm[0] - GF.drawerClearance, mm[1] - GF.drawerClearance];
  const max = GF.limits.plateGrid[1];
  const full = avail.map((a) => Math.floor(a / PITCH + 1e-9));
  const g = full.map((n) => Math.min(max, n));
  return { gx: g[0], gy: g[1], padding: [(avail[0] - g[0] * PITCH) / 2, (avail[1] - g[1] * PITCH) / 2], capped: full.some((n) => n > max) };
}

/** Validates and clamps baseplate parameters (fitMm, when present, decides gx and gy). */
export function normalizeBaseplate(input: Partial<BaseplateParams> = {}): BaseplateParams & { padding: Vec2 } {
  const L = GF.limits;
  const half = bool(input.half, false);
  // Half-grid plates have no holes (a bin's corner holes can land anywhere on the 21 mm grid).
  const magnets = !half && bool(input.magnets, DEFAULT_BASEPLATE.magnets);
  const screws = !half && bool(input.screws, DEFAULT_BASEPLATE.screws);
  if (input.fitMm !== undefined && input.fitMm !== null) {
    if (half) {
      const d = drawerLayout(input.fitMm, { half: true });
      return { gx: d.gx, gy: d.gy, half, magnets, screws, fitMm: [input.fitMm[0], input.fitMm[1]], padding: [d.pad[0], d.pad[2]] };
    }
    const fit = gridForDrawer(input.fitMm);
    return { gx: fit.gx, gy: fit.gy, half, magnets, screws, fitMm: [input.fitMm[0], input.fitMm[1]], padding: fit.padding };
  }
  const gx = cells(input.gx, 'gx', L.plateGrid[0], L.plateGrid[1], DEFAULT_BASEPLATE.gx, half);
  const gy = cells(input.gy, 'gy', L.plateGrid[0], L.plateGrid[1], DEFAULT_BASEPLATE.gy, half);
  return { gx, gy, half, magnets, screws, padding: [0, 0] };
}

/** Floor thickness of a baseplate under its pockets (connector keys need 2.6 mm). */
function plateFloor(magnets: boolean, screws: boolean, connectors = false) {
  const f = !magnets && !screws ? 0 : (magnets ? GF.magnetDepth : 0) + (screws ? 3 : 0) + SKIN;
  return connectors ? Math.max(f, GF.connector.floor) : f;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plate layouts: drawer fit, half cells, tiles that fit a printer bed

/** Cells and border of a baseplate. The plate is centred on the origin; X left to right, Y front to back. */
export interface PlateLayout {
  /** Cell widths along X and depths along Y, mm: 42, or 21 for half cells (every cell is 21 on a half-grid plate). */
  cols: number[];
  rows: number[];
  /** Solid border, mm: left, right, front, back. */
  pad: [number, number, number, number];
}

export interface DrawerFitOptions {
  /** Half-grid plate: every cell is 21 mm. */
  half?: boolean;
  /** Space left after the full cells: a solid border ('pad', default), or a 21 mm half row / column where it fits
   *  (then a border for the rest). Ignored on a half grid. */
  fill?: 'pad' | 'half';
  /** Centre the grid, the border split on both sides (default), or push it to the front-left corner. */
  center?: boolean;
}

export interface DrawerLayout extends PlateLayout {
  /** Grid size in 42 mm units (0.5 steps with half cells). */
  gx: number;
  gy: number;
  /** Outer size of the plate (drawer minus the clearance). */
  size: Vec2;
  /** A 21 mm half column (X) or half row (Y) was added to a 42 mm grid. */
  halfCells: [boolean, boolean];
}

const sum = (a: number[]) => a.reduce((n, v) => n + v, 0);
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Outer size of a layout, mm. */
export function layoutSize(l: PlateLayout): Vec2 {
  return [sum(l.cols) + l.pad[0] + l.pad[1], sum(l.rows) + l.pad[2] + l.pad[3]];
}

/** A plain grid of gx x gy cells of 42 mm (or of 21 mm cells on a half grid, gx and gy still in 42 mm units). */
export function gridLayout(gx: number, gy: number, half = false): PlateLayout {
  const p = half ? GF.halfPitch : PITCH;
  return { cols: Array(Math.round((gx * PITCH) / p)).fill(p), rows: Array(Math.round((gy * PITCH) / p)).fill(p), pad: [0, 0, 0, 0] };
}

/**
 * Fills a drawer (inner size in mm, GF.limits.drawer on each side): the drawer minus GF.drawerClearance, as many full
 * cells as fit, then a 21 mm half row / column where it fits (fill 'half'), then a solid border for the rest.
 */
export function drawerLayout(mm: [number, number], opts: DrawerFitOptions = {}): DrawerLayout {
  const [lo, hi] = GF.limits.drawer;
  const ok = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  if (!Array.isArray(mm) || mm.length !== 2 || !ok(mm[0]) || !ok(mm[1])) throw new RangeError('gridfinity_invalid_fitMm');
  const pitch = opts.half ? GF.halfPitch : PITCH;
  const halfFill = !opts.half && opts.fill === 'half';
  const center = opts.center ?? true;
  const axes = mm.map((v) => {
    const avail = v - GF.drawerClearance;
    const n = Math.floor(avail / pitch + 1e-9);
    const list: number[] = Array(n).fill(pitch);
    let rest = avail - n * pitch;
    let half = false;
    if (halfFill && rest >= GF.halfPitch - 1e-9) {
      list.push(GF.halfPitch);
      rest -= GF.halfPitch;
      half = true;
    }
    rest = Math.max(0, r6(rest));
    return { list, pads: center ? [rest / 2, rest / 2] : [0, rest], half, avail };
  });
  const [x, y] = axes;
  return {
    cols: x.list,
    rows: y.list,
    pad: [x.pads[0], x.pads[1], y.pads[0], y.pads[1]],
    gx: sum(x.list) / PITCH,
    gy: sum(y.list) / PITCH,
    size: [x.avail, y.avail],
    halfCells: [x.half, y.half],
  };
}

function checkLayout(l: PlateLayout) {
  const okCell = (c: unknown) => c === PITCH || c === GF.halfPitch;
  const okList = (a: unknown) => Array.isArray(a) && a.length >= 1 && a.length <= 100 && a.every(okCell);
  const okPad = (p: unknown) => typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 100;
  if (!l || !okList(l.cols) || !okList(l.rows) || !Array.isArray(l.pad) || l.pad.length !== 4 || !l.pad.every(okPad))
    throw new RangeError('gridfinity_invalid_layout');
}

/** One printable piece of a plate: cells [c0, c1) x [r0, r1), plus the border on the sides it shares with the plate. */
export interface Tile {
  /** Column letter and row number, A1 = front left. */
  name: string;
  c0: number;
  c1: number;
  r0: number;
  r1: number;
  /** Front-left corner in the plate frame (plate centred on the origin). */
  x: number;
  y: number;
  size: Vec2;
  /** Printed a quarter turn round to fit the bed. */
  turn: boolean;
}

export interface TilePlan {
  tiles: Tile[];
  /** Tile counts along X and Y. */
  nx: number;
  ny: number;
  /** Every tile fits the bed (minus the margin). Always true without a bed. */
  fits: boolean;
  /** Usable bed (bed minus margin), or null for one piece. */
  bed: Vec2 | null;
  /** Connector keys along the seams (one per cell along each seam). */
  keys: number;
}

/** Tile name from its column and row index: A1, B1… (columns past Z become AA, AB…). */
export function tileName(i: number, j: number): string {
  let s = '';
  for (let n = i; n >= 0; n = Math.floor(n / 26) - 1) s = String.fromCharCode(65 + (n % 26)) + s;
  return `${s}${j + 1}`;
}

/** Splits widths into k consecutive groups with the smallest largest group (returns the k + 1 boundaries). */
function partition(w: number[], k: number): number[] {
  const n = w.length;
  const pre = [0];
  for (const v of w) pre.push(pre[pre.length - 1] + v);
  const best = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const from = Array.from({ length: k + 1 }, () => new Int32Array(n + 1));
  best[0][0] = 0;
  for (let j = 1; j <= k; j++)
    for (let i = j; i <= n; i++)
      for (let m = j - 1; m < i; m++) {
        const v = Math.max(best[j - 1][m], pre[i] - pre[m]);
        if (v < best[j][i] - 1e-9) {
          best[j][i] = v;
          from[j][i] = m;
        }
      }
  const cuts = [n];
  for (let j = k, i = n; j > 0; j--) cuts.unshift((i = from[j][i]));
  return cuts;
}

/**
 * Splits a plate into the fewest tiles that fit a printer bed (bed minus `margin`, each tile may be turned a quarter
 * turn), with the seams on cell boundaries and the tiles as even as possible. `bed` null = one piece.
 */
export function planTiles(layout: PlateLayout, bed: Vec2 | null, margin: number = GF.bedMargin): TilePlan {
  checkLayout(layout);
  const { cols, rows, pad } = layout;
  const [W, D] = layoutSize(layout);
  const wx = cols.map((c, i) => c + (i === 0 ? pad[0] : 0) + (i === cols.length - 1 ? pad[1] : 0));
  const wy = rows.map((r, j) => r + (j === 0 ? pad[2] : 0) + (j === rows.length - 1 ? pad[3] : 0));
  const usable: Vec2 | null = bed ? [Math.max(1, bed[0] - margin), Math.max(1, bed[1] - margin)] : null;
  const fit = (w: number, d: number) => !usable || (w <= usable[0] + 1e-6 && d <= usable[1] + 1e-6) || (w <= usable[1] + 1e-6 && d <= usable[0] + 1e-6);
  const groups = (w: number[], k: number) => {
    const b = partition(w, k);
    return b.slice(1).map((e, i) => ({ a: b[i], b: e, size: r6(sum(w.slice(b[i], e))) }));
  };
  const memoX = new Map<number, ReturnType<typeof groups>>(), memoY = new Map<number, ReturnType<typeof groups>>();
  const gx = (k: number) => memoX.get(k) ?? (memoX.set(k, groups(wx, k)), memoX.get(k)!);
  const gy = (k: number) => memoY.get(k) ?? (memoY.set(k, groups(wy, k)), memoY.get(k)!);
  let best: { nx: number; ny: number; key: number[] } | null = null;
  if (usable) {
    for (let nx = 1; nx <= cols.length; nx++) {
      if (best && nx > best.key[0]) break;
      for (let ny = 1; ny <= rows.length; ny++) {
        const count = nx * ny;
        if (best && count > best.key[0]) break;
        const X = gx(nx), Y = gy(ny);
        if (!X.every((a) => Y.every((b) => fit(a.size, b.size)))) continue;
        // Fewest tiles, then fewest seams, then the smallest largest tile.
        const key = [count, nx + ny, Math.max(...X.map((a) => a.size)) * Math.max(...Y.map((b) => b.size))];
        if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2] - 1e-6))))
          best = { nx, ny, key };
      }
    }
  }
  const fits = !usable || !!best;
  const nx = best?.nx ?? (usable ? cols.length : 1), ny = best?.ny ?? (usable ? rows.length : 1);
  const X = gx(nx), Y = gy(ny);
  const tiles: Tile[] = [];
  let y = -D / 2;
  Y.forEach((b, j) => {
    let x = -W / 2;
    X.forEach((a, i) => {
      const flat = !usable || (a.size <= usable[0] + 1e-6 && b.size <= usable[1] + 1e-6);
      tiles.push({ name: tileName(i, j), c0: a.a, c1: a.b, r0: b.a, r1: b.b, x, y, size: [a.size, b.size], turn: !flat && fit(a.size, b.size) });
      x += a.size;
    });
    y += b.size;
  });
  return { tiles, nx, ny, fits, bed: usable, keys: (nx - 1) * rows.length + (ny - 1) * cols.length };
}

/** Butterfly key outline across a seam: u across the seam (centred on it), v along it. */
function keyOutline(offset = 0): Vec2[] {
  const { length, width, waist } = GF.connector;
  const u = length / 2, a = width / 2, b = waist / 2;
  const pts: Vec2[] = [[-u, -a], [0, -b], [u, -a], [u, a], [0, b], [-u, a]];
  if (!offset) return pts;
  // Inset every edge by `offset` (exact for this convex-per-half shape: move each vertex along its bisector).
  const n = pts.length;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], q = pts[i], r = pts[(i + 1) % n];
    const e1 = norm([q[0] - p[0], q[1] - p[1]]), e2 = norm([r[0] - q[0], r[1] - q[1]]);
    // Inward normals (the outline is counter-clockwise): (-ey, ex).
    const n1: Vec2 = [-e1[1], e1[0]], n2: Vec2 = [-e2[1], e2[0]];
    const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const k = offset / (m[0] * n1[0] + m[1] * n1[1]);
    out.push([q[0] + m[0] * k, q[1] + m[1] * k]);
  }
  return out;
}

function norm(v: Vec2): Vec2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}

// ---------------------------------------------------------------------------------------------------------------------
// Geometry helpers

/** Frees every WASM object it was handed. */
class Scope {
  private items: { delete(): void }[] = [];
  keep<T extends { delete(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }
  free() {
    for (const i of this.items) {
      try {
        i.delete();
      } catch {
        /* already freed */
      }
    }
    this.items = [];
  }
}

interface Ring {
  /** Inward offset of the rounded rectangle (negative = outward). */
  inset: number;
  z: number;
}

/**
 * Closed solid lofted through rounded rectangles: each ring is the outline (half sizes hx, hy, corner radius r)
 * offset inward by `inset`, at height `z`. Every ring has the same vertex count, so chamfers are exact offsets
 * (corner arcs keep their centres) and bins, lips and baseplate pockets built from the same outline line up exactly.
 */
function loft(wasm: ManifoldToplevel, hx: number, hy: number, r: number, rings: Ring[]): Manifold {
  const n = 4 * (SEG + 1);
  const m = rings.length;
  const pos = new Float32Array((n * m + 2) * 3);
  let o = 0;
  for (const g of rings) {
    const rr = Math.max(r - g.inset, 0.05);
    const ax = hx - g.inset - rr, ay = hy - g.inset - rr;
    for (let c = 0; c < 4; c++) {
      const cx = c === 0 || c === 3 ? ax : -ax, cy = c < 2 ? ay : -ay;
      for (let s = 0; s <= SEG; s++) {
        const a = ((c + s / SEG) * Math.PI) / 2;
        pos[o++] = cx + rr * Math.cos(a);
        pos[o++] = cy + rr * Math.sin(a);
        pos[o++] = g.z;
      }
    }
  }
  pos[o + 2] = rings[0].z;
  pos[o + 5] = rings[m - 1].z;
  const B = n * m, T = n * m + 1;
  const tri = new Uint32Array((2 * n * (m - 1) + 2 * n) * 3);
  let t = 0;
  for (let i = 0; i < m - 1; i++) {
    for (let j = 0; j < n; j++) {
      const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
      tri[t++] = a; tri[t++] = b; tri[t++] = d;
      tri[t++] = a; tri[t++] = d; tri[t++] = c;
    }
  }
  const top = (m - 1) * n;
  for (let j = 0; j < n; j++) {
    tri[t++] = B; tri[t++] = (j + 1) % n; tri[t++] = j;
    tri[t++] = T; tri[t++] = top + j; tri[t++] = top + ((j + 1) % n);
  }
  return new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: pos, triVerts: tri }));
}

/** Prism along X from a polygon drawn in the (y, z) plane. */
function prismX(s: Scope, cs: CrossSection, x0: number, x1: number): Manifold {
  const m = s.keep(cs.extrude(x1 - x0));
  // (a, b, c) -> (c + x0, a, b) is a cyclic permutation, i.e. a rotation, so the orientation is kept.
  return m.warp((v) => {
    const a = v[0], b = v[1], c = v[2];
    v[0] = c + x0;
    v[1] = a;
    v[2] = b;
  });
}

/** Stepped hole revolved around Z: list of (radius, z top) steps from z0 upward. */
function steppedHole(wasm: ManifoldToplevel, s: Scope, z0: number, steps: Vec2[]): Manifold {
  const k = 1 / Math.cos(Math.PI / HOLE_SEG); // circumscribe: the true hole is never smaller than nominal
  const pts: Vec2[] = [[0, z0]];
  let z = z0;
  for (const [r, top] of steps) {
    pts.push([r * k, z], [r * k, top]);
    z = top;
  }
  pts.push([0, z]);
  const cs = s.keep(new wasm.CrossSection([pts], 'NonZero'));
  return cs.revolve(HOLE_SEG);
}

function extractMesh(m: Manifold): MeshData {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const nv = vp.length / np;
  const positions = new Float32Array(nv * 3);
  if (np === 3) positions.set(vp);
  else
    for (let i = 0; i < nv; i++) {
      positions[i * 3] = vp[i * np];
      positions[i * 3 + 1] = vp[i * np + 1];
      positions[i * 3 + 2] = vp[i * np + 2];
    }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/** Checks a solid and extracts its mesh, size and volume (does not delete it). */
export function finish(m: Manifold): GridfinityMesh {
  if (m.status() !== 'NoError') throw new Error(`gridfinity_not_manifold_${m.status()}`);
  const box = m.boundingBox();
  const size: Vec3 = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  return { mesh: extractMesh(m), size, volume: m.volume() };
}

const cellCentres = (gx: number, gy: number, pitch = PITCH): Vec2[] => {
  const out: Vec2[] = [];
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) out.push([(i - (gx - 1) / 2) * pitch, (j - (gy - 1) / 2) * pitch]);
  return out;
};

const HOLE_SPOTS: Vec2[] = [[HOLE, HOLE], [-HOLE, HOLE], [-HOLE, -HOLE], [HOLE, -HOLE]];

// ---------------------------------------------------------------------------------------------------------------------
// Bin

/**
 * Magnet and screw hole centres under a bin: 4 per cell, or on a half grid only the 4 outer corners, 8 mm in from the
 * grid outline (none when a side is a single 21 mm cell: the holes would overlap).
 */
export function binHoleSpots(p: { gx: number; gy: number; half?: boolean; magnets?: boolean; screws?: boolean }): Vec2[] {
  if (!p.magnets && !p.screws) return [];
  if (!p.half) return cellCentres(p.gx, p.gy).flatMap(([x, y]) => HOLE_SPOTS.map(([u, v]) => [x + u, y + v] as Vec2));
  if (p.gx < 1 || p.gy < 1) return [];
  const hx = (p.gx * PITCH) / 2 - (PITCH / 2 - HOLE), hy = (p.gy * PITCH) / 2 - (PITCH / 2 - HOLE);
  return [[hx, hy], [-hx, hy], [-hx, -hy], [hx, -hy]];
}

/** Top of a solid bin's block (inside the stacking lip, whose support starts 1.2 below the wall top). */
export function solidTop(units: number, lip: boolean): number {
  return units * UNIT - (lip ? LIP_SUPPORT : 0);
}

/** Inset from a bin's outer outline that pockets cut into a solid bin keep clear of (lip slope + 2 mm, or 2.5 mm). */
export function pocketInset(lip: boolean): number {
  return lip ? LIP_INNER + 2 : 2.5;
}

/**
 * Builds a bin as a Manifold (caller owns it and must delete() it). Centred on X/Y, underside at z = 0,
 * front (scoop side) towards -Y, label tabs along the back (+Y) of each compartment.
 */
export function makeBin(wasm: ManifoldToplevel, input: Partial<BinParams> = {}): { solid: Manifold } & BinInfo {
  const p = normalizeBin(input);
  const { Manifold, CrossSection } = wasm;
  const s = new Scope();
  try {
    const W = p.gx * PITCH - GF.gap, D = p.gy * PITCH - GF.gap;
    const H = p.units * UNIT;
    const w = p.wall;
    const floorZ = BLOCK + p.floor;
    const ceil = compartmentTop(p.units, p.lip, w); // dividers and tabs end here
    const arc = (deg: number): Ring => {
      const a = (deg * Math.PI) / 180;
      return { inset: LIP_FILLET + LIP_FILLET * Math.cos(a), z: H + LIP_ARC_Z + LIP_FILLET * Math.sin(a) };
    };

    // Outer envelope: wall from the top of the feet, then the outer half of the lip fillet up to its crest.
    const env: Ring[] = [{ inset: 0, z: BLOCK }];
    if (p.lip) for (const d of [180, 157.5, 135, 112.5, 90]) env.push(arc(d));
    else env.push({ inset: 0, z: H });
    const solids: Manifold[] = [s.keep(loft(wasm, W / 2, D / 2, R_BIN, env))];
    // Feet: one per 42 mm cell, or one per 21 mm cell on a half grid.
    const pitch = p.half ? GF.halfPitch : PITCH;
    const footHalf = p.half ? (GF.halfPitch - GF.gap) / 2 : HALF_TOP;
    const foot = s.keep(loft(wasm, footHalf, footHalf, R_BIN, FOOT_RINGS));
    const cells = cellCentres(Math.round((p.gx * PITCH) / pitch), Math.round((p.gy * PITCH) / pitch), pitch);
    for (const [x, y] of cells) solids.push(s.keep(foot.translate([x, y, 0])));
    const body = s.keep(Manifold.union(solids));

    // Compartments (all identical), each with its scoop and label tab, then the lip's inner profile.
    const compartments: Compartment[] = [];
    const tabs: LabelTab[] = [];
    let scoopRadius = 0;
    let cavity: Manifold | null = null;
    if (!p.solid) {
      const nx = p.dividersX + 1, ny = p.dividersY + 1;
      const iw = W - 2 * w, id = D - 2 * w;
      const cw = (iw - p.dividersX * DIV) / nx, cd = (id - p.dividersY * DIV) / ny;
      const rc = Math.min(R_BIN - w, cw / 2 - 0.5, cd / 2 - 0.5);
      const top = p.lip ? ceil : H + 1;
      let cell = s.keep(loft(wasm, cw / 2, cd / 2, rc, [{ inset: 0, z: floorZ }, { inset: 0, z: top }]));
      const fills: Manifold[] = [];
      const depth = ceil - floorZ;
      const rs = Math.min(depth / 2, cd / 2 - 0.5, 20);
      if (p.scoop && rs >= 3) {
        // Ramp filling the front-bottom edge: square corner minus a quarter disc (2/100 mm larger, so it meets the
        // floor and the wall transversally instead of exactly tangent).
        const y0 = -cd / 2;
        const sq = s.keep(CrossSection.square([rs + 1, rs + 1]).translate([y0 - 1, floorZ - 1]));
        const disc = s.keep(CrossSection.circle(rs + 0.02, 64).translate([y0 + rs, floorZ + rs]));
        fills.push(s.keep(prismX(s, s.keep(sq.subtract(disc)), -cw / 2 - 0.5, cw / 2 + 0.5)));
        scoopRadius = rs;
      }
      const td = Math.min(TAB_DEPTH, cd / 2 - 0.5, (depth - TAB_TIP - 2) / TAB_SLOPE);
      const withTab = p.labelTab && td >= 4;
      if (withTab) {
        const yb = cd / 2, zt = ceil;
        const poly: Vec2[] = [
          [yb + 1, zt + 1],
          [yb - td, zt + 1],
          [yb - td, zt - TAB_TIP],
          [yb, zt - TAB_TIP - td * TAB_SLOPE],
          [yb + 1, zt - TAB_TIP - (td + 1) * TAB_SLOPE],
        ];
        fills.push(s.keep(prismX(s, s.keep(new CrossSection([poly], 'NonZero')), -cw / 2 - 0.5, cw / 2 + 0.5)));
      }
      if (fills.length) cell = s.keep(cell.subtract(s.keep(Manifold.union(fills))));
      const copies: Manifold[] = [];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const x = -iw / 2 + cw / 2 + i * (cw + DIV), y = -id / 2 + cd / 2 + j * (cd + DIV);
          copies.push(s.keep(cell.translate([x, y, 0])));
          compartments.push({ x, y, w: cw, d: cd });
          if (withTab) {
            const hidden = p.lip && j === ny - 1 ? LIP_INNER - w : 0;
            tabs.push({ x, y: y + cd / 2 - hidden - (td - hidden) / 2, w: cw, d: td - hidden, z: ceil });
          }
        }
      }
      cavity = s.keep(Manifold.compose(copies));
    }
    if (p.lip) {
      const lip: Ring[] = p.solid ? [] : [{ inset: w, z: ceil }];
      lip.push(
        { inset: LIP_INNER, z: H - LIP_SUPPORT },
        { inset: LIP_INNER, z: H },
        { inset: 1.9, z: H + 0.7 },
        { inset: 1.9, z: H + 2.5 },
        arc(45), // tangent point of the fillet on the upper chamfer
        arc(62.5),
        arc(80),
        // Leave above the crest at 45 deg: crosses the crest plane mid-edge, a ~0.1 mm land at the very top.
        { inset: -0.4, z: H + 4.55 },
      );
      const cutter = s.keep(loft(wasm, W / 2, D / 2, R_BIN, lip));
      cavity = cavity ? s.keep(Manifold.union(cavity, cutter)) : cutter;
    }

    // Magnet and screw holes (blind, from the underside).
    const cutters: Manifold[] = cavity ? [cavity] : [];
    if (p.magnets || p.screws) {
      const steps: Vec2[] = [];
      if (p.magnets) steps.push([GF.magnetDiameter / 2, GF.magnetDepth]);
      if (p.screws) steps.push([GF.screwDiameter / 2, Math.min(GF.screwDepth, floorZ - 0.8)]);
      const hole = s.keep(steppedHole(wasm, s, -0.5, steps));
      for (const [x, y] of binHoleSpots(p)) cutters.push(s.keep(hole.translate([x, y, 0])));
    }
    const solid = cutters.length ? body.subtract(s.keep(Manifold.compose(cutters))) : body.translate([0, 0, 0]);
    return { solid, params: p, compartments, tabs, floorZ, scoopRadius };
  } finally {
    s.free();
  }
}

/** Builds a bin mesh. Throws RangeError on invalid parameters. */
export function buildBin(wasm: ManifoldToplevel, input: Partial<BinParams> = {}): BinResult {
  const { solid, ...info } = makeBin(wasm, input);
  try {
    return { ...finish(solid), ...info };
  } finally {
    solid.delete();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Baseplate

export interface PlateOptions {
  magnets?: boolean;
  screws?: boolean;
  /** Butterfly key slots across the seams of a tile (adds a 2.6 mm floor to plates without one). */
  connectors?: boolean;
}

/** Cells [c0, c1) x [r0, r1) of a layout. */
export interface CellRange {
  c0: number;
  c1: number;
  r0: number;
  r1: number;
}

/** Rectangle [x0, x1] x [y0, y1] with its own corner radius at each corner (front-left, front-right, back-right, back-left). */
function cornerRect(x0: number, x1: number, y0: number, y1: number, radii: [number, number, number, number]): Vec2[] {
  const pts: Vec2[] = [];
  const corners: [number, number, number][] = [[x0, y0, Math.PI], [x1, y0, 1.5 * Math.PI], [x1, y1, 0], [x0, y1, 0.5 * Math.PI]];
  corners.forEach(([x, y, a0], k) => {
    const r = radii[k];
    if (r <= 0) return void pts.push([x, y]);
    const cx = x + (x === x0 ? r : -r), cy = y + (y === y0 ? r : -r);
    for (let s = 0; s <= SEG; s++) {
      const a = a0 + ((s / SEG) * Math.PI) / 2;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  });
  return pts;
}

/**
 * Builds a baseplate, or one tile of it, from a layout (caller owns the solid). The plate is centred on X/Y with its
 * underside at z = 0, and a tile is built in place, so the tiles of a plan put together give the whole plate. Only the
 * plate's own corners are rounded; with `connectors`, every side a tile shares with another gets a key slot under each
 * cell along it.
 */
export function makePlate(wasm: ManifoldToplevel, layout: PlateLayout, opts: PlateOptions = {}, range?: CellRange): { solid: Manifold; floor: number; size: Vec2 } {
  checkLayout(layout);
  const { Manifold, CrossSection } = wasm;
  const { cols, rows, pad } = layout;
  const n = cols.length, m = rows.length;
  const rg = range ?? { c0: 0, c1: n, r0: 0, r1: m };
  if (!(rg.c0 >= 0 && rg.c0 < rg.c1 && rg.c1 <= n && rg.r0 >= 0 && rg.r0 < rg.r1 && rg.r1 <= m)) throw new RangeError('gridfinity_invalid_range');
  const s = new Scope();
  try {
    const conn = !!opts.connectors;
    const F = plateFloor(!!opts.magnets, !!opts.screws, conn);
    const V = F + PLATE_SEAT; // virtual (untrimmed) top
    const [W, D] = layoutSize(layout);
    const xs = [-W / 2 + pad[0]], ys = [-D / 2 + pad[2]];
    for (const c of cols) xs.push(xs[xs.length - 1] + c);
    for (const r of rows) ys.push(ys[ys.length - 1] + r);
    const X0 = rg.c0 === 0 ? -W / 2 : xs[rg.c0], X1 = rg.c1 === n ? W / 2 : xs[rg.c1];
    const Y0 = rg.r0 === 0 ? -D / 2 : ys[rg.r0], Y1 = rg.r1 === m ? D / 2 : ys[rg.r1];
    const round = (a: boolean, b: boolean) => (a && b ? R_PLATE : 0);
    const radii: [number, number, number, number] = [round(rg.c0 === 0, rg.r0 === 0), round(rg.c1 === n, rg.r0 === 0), round(rg.c1 === n, rg.r1 === m), round(rg.c0 === 0, rg.r1 === m)];
    const outline = s.keep(new CrossSection([cornerRect(X0, X1, Y0, Y1, radii)], 'Positive'));
    const block = s.keep(outline.extrude(V - TRIM));

    // One cutter per cell size: pocket (open at the bottom when there is no floor), holes, skeleton.
    const band = conn ? GF.connector.band : 5;
    const cutters = new Map<string, Manifold>();
    const cutterFor = (w: number, d: number) => {
      const key = `${w}x${d}`;
      const have = cutters.get(key);
      if (have) return have;
      const full = w === PITCH && d === PITCH; // holes only in full 42 mm cells
      const parts: Manifold[] = [
        s.keep(
          loft(wasm, w / 2, d / 2, R_PLATE, [
            { inset: 2.85, z: F > 0 ? F : -1 },
            { inset: 2.85, z: V - 4.65 },
            { inset: 2.15, z: V - 3.95 },
            { inset: 2.15, z: V - 2.15 },
            // Ends above the trimmed top, crossing it mid-edge; neighbouring cutters stay 0.1 mm apart.
            { inset: TRIM / 2, z: V - TRIM / 2 },
          ]),
        ),
      ];
      if (F > 0) {
        const holes = full && (opts.magnets || opts.screws);
        if (holes && opts.screws) {
          const hole = s.keep(steppedHole(wasm, s, -1, [[2.75, 3], [1.75, F + 0.5]]));
          for (const [u, v] of HOLE_SPOTS) parts.push(s.keep(hole.translate([u, v, 0])));
        }
        if (holes && opts.magnets) {
          const mag = s.keep(steppedHole(wasm, s, F - GF.magnetDepth, [[GF.magnetDiameter / 2, F + 0.5]]));
          for (const [u, v] of HOLE_SPOTS) parts.push(s.keep(mag.translate([u, v, 0])));
        }
        // Skeleton: hollow the floor from below, keeping a 1 mm skin, a solid band along the cell edges and a solid
        // island around each hole.
        let sk = s.keep(CrossSection.square([w - 2 * band, d - 2 * band], true));
        if (holes) for (const [u, v] of HOLE_SPOTS) sk = s.keep(sk.subtract(s.keep(CrossSection.circle(5.25, 48).translate([u, v]))));
        parts.push(s.keep(s.keep(sk.extrude(F - SKIN + 1)).translate([0, 0, -1])));
      }
      const cell = s.keep(Manifold.union(parts));
      cutters.set(key, cell);
      return cell;
    };
    const copies: Manifold[] = [];
    for (let j = rg.r0; j < rg.r1; j++)
      for (let i = rg.c0; i < rg.c1; i++) copies.push(s.keep(cutterFor(cols[i], rows[j]).translate([xs[i] + cols[i] / 2, ys[j] + rows[j] / 2, 0])));

    // Key slots from below across the seams this tile shares with its neighbours.
    if (conn) {
      const slot = s.keep(s.keep(s.keep(new CrossSection([keyOutline()], 'Positive')).extrude(GF.connector.depth + 1)).translate([0, 0, -1]));
      const across = s.keep(slot.rotate([0, 0, 90]));
      for (const x of [rg.c0 > 0 ? xs[rg.c0] : null, rg.c1 < n ? xs[rg.c1] : null])
        if (x !== null) for (let j = rg.r0; j < rg.r1; j++) copies.push(s.keep(slot.translate([x, ys[j] + rows[j] / 2, 0])));
      for (const y of [rg.r0 > 0 ? ys[rg.r0] : null, rg.r1 < m ? ys[rg.r1] : null])
        if (y !== null) for (let i = rg.c0; i < rg.c1; i++) copies.push(s.keep(across.translate([xs[i] + cols[i] / 2, y, 0])));
    }
    const solid = block.subtract(s.keep(Manifold.compose(copies)));
    return { solid, floor: F, size: [X1 - X0, Y1 - Y0] };
  } finally {
    s.free();
  }
}

/** Builds a baseplate as a Manifold (caller owns it). Centred on X/Y, underside at z = 0. */
export function makeBaseplate(wasm: ManifoldToplevel, input: Partial<BaseplateParams> = {}): { solid: Manifold } & BaseplateInfo {
  const { padding, ...p } = normalizeBaseplate(input);
  const layout: PlateLayout =
    p.fitMm && p.half ? drawerLayout(p.fitMm, { half: true }) : { ...gridLayout(p.gx, p.gy, p.half), pad: [padding[0], padding[0], padding[1], padding[1]] };
  const { solid, floor } = makePlate(wasm, layout, p);
  return { solid, params: p, gx: p.gx, gy: p.gy, padding, seatZ: floor, floor };
}

/** Builds a baseplate mesh. Throws RangeError on invalid parameters. */
export function buildBaseplate(wasm: ManifoldToplevel, input: Partial<BaseplateParams> = {}): BaseplateResult {
  const { solid, ...info } = makeBaseplate(wasm, input);
  try {
    return { ...finish(solid), ...info };
  } finally {
    solid.delete();
  }
}

export interface TileResult extends GridfinityMesh {
  tile: Tile;
}

/** Builds one tile of a plan (mesh in the plate frame, so the tiles assemble in place). */
export function buildTile(wasm: ManifoldToplevel, layout: PlateLayout, opts: PlateOptions, tile: Tile): TileResult {
  const { solid } = makePlate(wasm, layout, opts, tile);
  try {
    return { ...finish(solid), tile };
  } finally {
    solid.delete();
  }
}

/** Connector keys to print with the tiles, laid out in rows of 10 (caller owns the solid). Null for no keys. */
export function makeKeys(wasm: ManifoldToplevel, count: number): Manifold | null {
  const n = Math.max(0, Math.min(2000, Math.floor(count)));
  if (!n) return null;
  const s = new Scope();
  try {
    const { length, width, clearance, thickness } = GF.connector;
    const key = s.keep(s.keep(new wasm.CrossSection([keyOutline(clearance)], 'Positive')).extrude(thickness));
    const copies: Manifold[] = [];
    for (let k = 0; k < n; k++) copies.push(s.keep(key.translate([(k % 10) * (length + 3), Math.floor(k / 10) * (width + 3), 0])));
    return wasm.Manifold.compose(copies);
  } finally {
    s.free();
  }
}

/** Connector keys as a mesh (null for none). */
export function buildKeys(wasm: ManifoldToplevel, count: number): GridfinityMesh | null {
  const m = makeKeys(wasm, count);
  if (!m) return null;
  try {
    return finish(m);
  } finally {
    m.delete();
  }
}
