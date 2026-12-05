import type { SplitParams, Vec3 } from '../src/shared/types';
import { countCells } from '../src/shared/plan';

export class BadRequest extends Error {}

function num(v: unknown, min: number, max: number, name: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new BadRequest(`invalid ${name}`);
  return n;
}

function vec3(v: unknown, min: number, max: number, name: string): Vec3 {
  if (!Array.isArray(v) || v.length !== 3) throw new BadRequest(`invalid ${name}`);
  return v.map((x, i) => num(x, min, max, `${name}[${i}]`)) as Vec3;
}

export const MAX_CELLS = 400;

export function validateParams(raw: unknown): SplitParams {
  if (!raw || typeof raw !== 'object') throw new BadRequest('invalid params');
  const p = raw as Record<string, any>;
  const rotation = vec3(p.rotation, 0, 3, 'rotation').map(Math.round) as Vec3;
  const cuts = p.cuts;
  if (!Array.isArray(cuts) || cuts.length !== 3) throw new BadRequest('invalid cuts');
  const cleanCuts = cuts.map((list: unknown, a: number) => {
    if (!Array.isArray(list) || list.length > 60) throw new BadRequest(`invalid cuts[${a}]`);
    return list.map((c, i) => num(c, 0, 1e6, `cuts[${a}][${i}]`));
  }) as [number[], number[], number[]];
  if (countCells(cleanCuts) > MAX_CELLS) throw new BadRequest('too many parts');
  const c = p.connector || {};
  const type = c.type;
  if (type !== 'pins' && type !== 'pegs' && type !== 'magnets' && type !== 'dovetail' && type !== 'none') throw new BadRequest('invalid connector type');
  const shape = c.shape;
  if (shape !== undefined && shape !== 'round' && shape !== 'hex' && shape !== 'd') throw new BadRequest('invalid connector shape');
  const tilt = p.tilt;
  if (tilt !== undefined && (!Array.isArray(tilt) || tilt.length !== 2)) throw new BadRequest('invalid tilt');
  const cleanTilt = tilt === undefined ? undefined : (tilt.map((v: unknown, i: number) => num(v, -90, 90, `tilt[${i}]`)) as [number, number]);
  return {
    rotation,
    scale: num(p.scale, 1e-5, 1e5, 'scale'),
    bed: vec3(p.bed, 20, 3000, 'bed'),
    margin: num(p.margin, 0, 50, 'margin'),
    cuts: cleanCuts,
    connector: {
      type,
      diameter: num(c.diameter, 1.5, 40, 'diameter'),
      depth: num(c.depth, type === 'magnets' ? 0.5 : 2, 80, 'depth'),
      clearance: num(c.clearance, 0, 1.5, 'clearance'),
      // Shapes only change pins and pegs; round is the default and stays implicit.
      ...((type === 'pins' || type === 'pegs') && (shape === 'hex' || shape === 'd') ? { shape } : {}),
    },
    orient: Boolean(p.orient),
    labels: Boolean(p.labels),
    mode: p.mode === 'natural' ? 'natural' : 'grid',
    yaw: p.yaw === undefined ? 0 : num(p.yaw, -360, 360, 'yaw'),
    ...(cleanTilt && (cleanTilt[0] || cleanTilt[1]) ? { tilt: cleanTilt } : {}),
    ...(p.estimate && typeof p.estimate === 'object'
      ? {
          estimate: {
            material: String(p.estimate.material || 'pla').slice(0, 12),
            infill: num(p.estimate.infill, 0, 100, 'infill'),
            pricePerKg: num(p.estimate.pricePerKg, 0, 1000, 'pricePerKg'),
          },
        }
      : {}),
  };
}
