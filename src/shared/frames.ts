import type { Axis } from './types';

export type Mat4 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];

/** Maps (x,y,z) so the new Z is `axis` and new X/Y are the next two axes cyclically. */
export function cycMat(a: Axis): Mat4 {
  const src = [(a + 1) % 3, (a + 2) % 3, a];
  const m = new Array(16).fill(0);
  for (let r = 0; r < 3; r++) m[src[r] * 4 + r] = 1;
  m[15] = 1;
  return m as Mat4;
}

/** Inverse of cycMat: local (u, v, w) back to world coordinates. */
export function invCycMat(a: Axis): Mat4 {
  const m = new Array(16).fill(0);
  m[0 * 4 + (a + 1) % 3] = 1;
  m[1 * 4 + (a + 2) % 3] = 1;
  m[2 * 4 + a] = 1;
  m[15] = 1;
  return m as Mat4;
}
