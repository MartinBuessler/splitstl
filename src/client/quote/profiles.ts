// Machine and material profiles for the print-quote engine, plus the price helper.
//
// Values are the defaults of each maker's own slicer profile for a 0.4 mm nozzle at
// 0.20 mm layers (Bambu Studio "0.20mm Standard", PrusaSlicer "0.20mm SPEED", Creality Print,
// Elegoo/OrcaSlicer). Speeds in mm/s, accelerations in mm/s², volumes in mm³/s.
// They are typical, not measured: a shop should be able to override any field.

export interface MachineProfile {
  id: string;
  name: string;
  /** Printable volume in mm. */
  bed: [x: number, y: number, z: number];
  nozzle: number;
  /** Extrusion width the slicer uses with this nozzle (mm). */
  lineWidth: number;
  filamentDiameter: number;
  firstLayerHeight: number;
  speeds: {
    outerWall: number;
    /** Inner walls and infill (Kiri prints both at one feed rate). */
    innerWall: number;
    travel: number;
    firstLayer: number;
    firstLayerInfill: number;
  };
  /** Motion limits used by the time planner. */
  accel: {
    print: number;
    travel: number;
    firstLayer: number;
    /** Klipper square_corner_velocity, or the X/Y jerk on Marlin machines (mm/s). */
    cornerVelocity: number;
  };
  /** Hotend volumetric limit (mm³/s); the material limit applies too. */
  maxFlow: number;
  zSpeed: number;
  retract: { length: number; speed: number; zHop: number };
  /** Start sequence before the first layer (s): heating, homing, bed levelling, purge line, and
   *  on Bambu machines the default flow/vibration calibrations. Cooling and plate removal are not
   *  included (the shop's setup fee covers them). */
  startupSec: number;
}

export interface MaterialProfile {
  id: string;
  name: string;
  /** g/cm³ */
  density: number;
  /** Typical spool price, €/kg (a shop's own price goes in ShopRates.pricePerKg). */
  pricePerKg: number;
  /** Volumetric limit for a standard hotend (mm³/s). */
  maxFlow: number;
  /** Extrusion multiplier of the slicer profile. */
  flowRatio: number;
  /** Layers faster than this are slowed down for cooling (s). */
  minLayerTime: number;
  /** Slowest speed the cooling slowdown may use (mm/s). */
  minSpeed: number;
  nozzleTemp: number;
  bedTemp: number;
}

const bambuMotion = {
  speeds: { outerWall: 200, innerWall: 300, travel: 500, firstLayer: 50, firstLayerInfill: 105 },
  accel: { print: 8000, travel: 10000, firstLayer: 500, cornerVelocity: 9 },
  zSpeed: 15,
  retract: { length: 0.8, speed: 30, zHop: 0.4 },
};

const base04 = { nozzle: 0.4, lineWidth: 0.42, filamentDiameter: 1.75, firstLayerHeight: 0.2 };

export const MACHINES: MachineProfile[] = [
  {
    id: 'bambu-a1-mini', name: 'Bambu Lab A1 mini', bed: [180, 180, 180], ...base04, ...bambuMotion,
    maxFlow: 28, startupSec: 300,
  },
  {
    id: 'bambu-a1', name: 'Bambu Lab A1', bed: [256, 256, 256], ...base04, ...bambuMotion,
    maxFlow: 28, startupSec: 360,
  },
  {
    id: 'bambu-p1s', name: 'Bambu Lab P1S', bed: [256, 256, 256], ...base04, ...bambuMotion,
    maxFlow: 32, startupSec: 390,
  },
  {
    id: 'bambu-x1c', name: 'Bambu Lab X1 Carbon', bed: [256, 256, 256], ...base04, ...bambuMotion,
    maxFlow: 32, startupSec: 420,
  },
  {
    id: 'prusa-mk4s', name: 'Prusa MK4S', bed: [250, 210, 220], ...base04, lineWidth: 0.45,
    speeds: { outerWall: 150, innerWall: 200, travel: 300, firstLayer: 30, firstLayerInfill: 60 },
    accel: { print: 4000, travel: 5000, firstLayer: 800, cornerVelocity: 8 },
    maxFlow: 25, zSpeed: 12, retract: { length: 0.7, speed: 35, zHop: 0.2 }, startupSec: 210,
  },
  {
    id: 'creality-ender3-v3-se', name: 'Creality Ender-3 V3 SE', bed: [220, 220, 250], ...base04,
    speeds: { outerWall: 100, innerWall: 150, travel: 250, firstLayer: 30, firstLayerInfill: 50 },
    accel: { print: 2500, travel: 2500, firstLayer: 500, cornerVelocity: 8 },
    maxFlow: 15, zSpeed: 10, retract: { length: 0.8, speed: 40, zHop: 0.2 }, startupSec: 240,
  },
  {
    id: 'creality-k1c', name: 'Creality K1C', bed: [220, 220, 250], ...base04,
    speeds: { outerWall: 200, innerWall: 300, travel: 500, firstLayer: 50, firstLayerInfill: 80 },
    accel: { print: 8000, travel: 10000, firstLayer: 1000, cornerVelocity: 5 },
    maxFlow: 32, zSpeed: 15, retract: { length: 0.6, speed: 40, zHop: 0.2 }, startupSec: 210,
  },
  {
    id: 'elegoo-neptune4-pro', name: 'Elegoo Neptune 4 Pro', bed: [225, 225, 265], ...base04,
    speeds: { outerWall: 150, innerWall: 250, travel: 300, firstLayer: 40, firstLayerInfill: 60 },
    accel: { print: 5000, travel: 5000, firstLayer: 1000, cornerVelocity: 5 },
    maxFlow: 20, zSpeed: 12, retract: { length: 0.8, speed: 40, zHop: 0.2 }, startupSec: 210,
  },
];

export const MATERIALS: MaterialProfile[] = [
  {
    id: 'pla', name: 'PLA', density: 1.24, pricePerKg: 20, maxFlow: 21, flowRatio: 0.98,
    minLayerTime: 4, minSpeed: 20, nozzleTemp: 220, bedTemp: 60,
  },
  {
    id: 'petg', name: 'PETG', density: 1.27, pricePerKg: 22, maxFlow: 13, flowRatio: 0.95,
    minLayerTime: 8, minSpeed: 20, nozzleTemp: 250, bedTemp: 70,
  },
  {
    id: 'abs', name: 'ABS', density: 1.04, pricePerKg: 22, maxFlow: 16, flowRatio: 0.95,
    minLayerTime: 4, minSpeed: 20, nozzleTemp: 260, bedTemp: 90,
  },
  {
    id: 'tpu', name: 'TPU 95A', density: 1.21, pricePerKg: 32, maxFlow: 3.6, flowRatio: 1,
    minLayerTime: 8, minSpeed: 10, nozzleTemp: 230, bedTemp: 35,
  },
];

export function machineById(id: string): MachineProfile | undefined {
  return MACHINES.find(m => m.id === id);
}

export function materialById(id: string): MaterialProfile | undefined {
  return MATERIALS.find(m => m.id === id);
}

// ---------------------------------------------------------------- price

export interface ShopRates {
  /** Material price charged, €/kg. */
  pricePerKg: number;
  /** Machine time, €/hour. */
  hourlyRate: number;
  /** Per order: preparation, plate removal, post-processing (€). */
  setupFee: number;
  /** Floor for the final price (€). */
  minPrice: number;
  /** Margin added on material + machine + setup, in percent. */
  marginPct: number;
}

export interface PriceBreakdown {
  material: number;
  machine: number;
  setup: number;
  subtotal: number;
  margin: number;
  /** Amount added to reach minPrice (0 when the price is above it). */
  minimumTopUp: number;
  total: number;
  currency: 'EUR';
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Shop price for one estimated print. Every line is rounded to the cent. */
export function priceQuote(est: { grams: number; timeSec: number }, shop: ShopRates, quantity = 1): PriceBreakdown {
  const q = Math.max(1, Math.floor(quantity));
  const material = cents((est.grams / 1000) * shop.pricePerKg * q);
  const machine = cents((est.timeSec / 3600) * shop.hourlyRate * q);
  const setup = cents(shop.setupFee);
  const subtotal = cents(material + machine + setup);
  const margin = cents(subtotal * (shop.marginPct / 100));
  const beforeMin = cents(subtotal + margin);
  const total = cents(Math.max(beforeMin, shop.minPrice));
  return { material, machine, setup, subtotal, margin, minimumTopUp: cents(total - beforeMin), total, currency: 'EUR' };
}
