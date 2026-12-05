import type { ManifoldToplevel } from 'manifold-3d';
import { buildManifold, cycMat } from './engine';
import { transformSoup } from './geometry';
import { effectiveBed, fitsBox, round2 } from './plan';
import type { SplitParams, Vec3, Warning } from './types';

const SAMPLES = 160;

/**
 * Moves each axis' cuts toward thin cross-sections (smaller, less visible seams),
 * keeping the same number of parts and every part within the printer volume.
 */
export function smartCuts(wasm: ManifoldToplevel, soup: Float32Array, params: SplitParams): [number[], number[], number[]] {
  const { positions, size } = transformSoup(soup, params.rotation, params.scale, params.yaw ?? 0, params.tilt);
  const warnings: Warning[] = [];
  const model = buildManifold(wasm, positions, warnings);
  try {
    const eff = effectiveBed(params.bed, params.margin, params.connector);
    const counts = params.cuts.map((c) => c.length + 1);
    const even = size.map((s, i) => s / counts[i]) as Vec3;
    const out: [number[], number[], number[]] = [[...params.cuts[0]], [...params.cuts[1]], [...params.cuts[2]]];
    for (const a of [0, 1, 2] as const) {
      const n = counts[a];
      if (n <= 1) continue;
      // Longest piece along this axis that still fits, the other axes keeping their even size.
      let lo = even[a], hi = size[a];
      const dims = [...even] as Vec3;
      if (!fitsBox(dims, eff, params.orient)) continue;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        dims[a] = mid;
        if (fitsBox(dims, eff, params.orient)) lo = mid;
        else hi = mid;
      }
      const lMax = lo, lMin = Math.max(5, even[a] * 0.3);
      const xs: number[] = [], area: number[] = [];
      const rot = model.transform(cycMat(a));
      try {
        for (let k = 1; k < SAMPLES; k++) {
          const x = (size[a] * k) / SAMPLES;
          const cs = rot.slice(x);
          xs.push(x);
          area.push(cs.area());
          cs.delete();
        }
      } finally {
        rot.delete();
      }
      const maxA = Math.max(1e-9, ...area);
      const K = xs.length;
      // dp[j][k]: best cost with cut j at sample k.
      const dp: number[][] = [], from: number[][] = [];
      for (let j = 0; j < n - 1; j++) {
        dp.push(new Array(K).fill(Infinity));
        from.push(new Array(K).fill(-1));
        const target = even[a] * (j + 1);
        for (let k = 0; k < K; k++) {
          const cost = area[k] / maxA + (0.15 * Math.abs(xs[k] - target)) / even[a];
          if (j === 0) {
            if (xs[k] >= lMin && xs[k] <= lMax) dp[0][k] = cost;
            continue;
          }
          for (let p = 0; p < k; p++) {
            const gap = xs[k] - xs[p];
            if (gap < lMin || gap > lMax || dp[j - 1][p] === Infinity) continue;
            const c = dp[j - 1][p] + cost;
            if (c < dp[j][k]) {
              dp[j][k] = c;
              from[j][k] = p;
            }
          }
        }
      }
      let best = -1;
      for (let k = 0; k < K; k++) {
        const tail = size[a] - xs[k];
        if (tail < lMin || tail > lMax) continue;
        if (best < 0 || dp[n - 2][k] < dp[n - 2][best]) best = k;
      }
      if (best < 0 || dp[n - 2][best] === Infinity) continue;
      const cuts: number[] = [];
      for (let j = n - 2, k = best; j >= 0; k = from[j][k], j--) cuts.unshift(round2(xs[k]));
      out[a] = cuts;
    }
    return out;
  } finally {
    model.delete();
  }
}
