// Shared by test-engine.ts and test-natural.ts: proves each dovetail of a split works as a joint.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { MeshData, SplitResult, Vec3 } from '../src/shared/types';

/**
 * For every dovetail: its tongue (cut out of the lower part with a box around the joint) sits in the groove with the
 * clearance all round (no contact when moved by 0.9 × clearance across the slide or out of the face, contact at
 * 2 × clearance), slides out of the upper part one way without touching it, and meets no tongue of another joint.
 */
export function dovetailCheck(wasm: ManifoldToplevel, r: SplitResult, clearance: number): { ok: boolean; text: string } {
  const solid = (m: MeshData) => new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));
  const cells = new Map<string, Manifold>();
  const cellSolid = (cell: Vec3) => {
    const k = cell.join();
    if (!cells.has(k)) {
      const ms = r.parts.filter((p) => p.cell.join() === k).map((p) => solid(p.mesh));
      cells.set(k, wasm.Manifold.union(ms));
      for (const m of ms) m.delete();
    }
    return cells.get(k)!;
  };
  let good = 0;
  const notes: string[] = [];
  const tongues: { hi: string; m: Manifold }[] = [];
  for (const c of r.connectors) {
    const d = c.dovetail!;
    const n: Vec3 = [0, 0, 0], s: Vec3 = [0, 0, 0], t: Vec3 = [0, 0, 0], o: Vec3 = [0, 0, 0];
    const th = (d.angle * Math.PI) / 180, ua = (c.axis + 1) % 3, va = (c.axis + 2) % 3;
    n[c.axis] = 1;
    s[ua] = Math.cos(th);
    s[va] = Math.sin(th);
    t[ua] = -Math.sin(th);
    t[va] = Math.cos(th);
    o[ua] = c.u;
    o[va] = c.v;
    o[c.axis] = c.at;
    const H = d.height + 0.5;
    const cube = wasm.Manifold.cube([d.length + 2, d.top + 2 * clearance + 1, H - 0.01], true);
    const lifted = cube.translate([0, 0, (H + 0.01) / 2]);
    const box = lifted.transform([s[0], s[1], s[2], 0, t[0], t[1], t[2], 0, n[0], n[1], n[2], 0, o[0], o[1], o[2], 1]);
    cube.delete();
    lifted.delete();
    const hi = cellSolid(c.hi);
    const tongue = cellSolid(c.lo).intersect(box);
    box.delete();
    const overlap = (v: Vec3, k: number) => {
      const moved = tongue.translate([v[0] * k, v[1] * k, v[2] * k]);
      const x = moved.intersect(hi);
      const vol = x.volume();
      moved.delete();
      x.delete();
      return vol;
    };
    const rest = overlap(n, 0);
    const near = Math.max(overlap(t, 0.9 * clearance), overlap(t, -0.9 * clearance), overlap(n, 0.9 * clearance));
    const far = Math.min(Math.max(overlap(t, 2 * clearance), overlap(t, -2 * clearance)), overlap(n, 2 * clearance));
    const steps = [1, 3, 10, 30, 60, 120, 250, 500];
    const out = Math.max(...steps.map((k) => overlap(s, k * d.open)));
    const fine = tongue.volume() > 1 && rest < 0.01 && near < 0.01 && far > 0.01 && out < 0.01;
    if (fine) good++;
    else notes.push(`${c.lo.join('.')}→${c.hi.join('.')} tongue ${tongue.volume().toFixed(0)} mm³, overlap ${rest.toFixed(3)}, at 0.9c ${near.toFixed(3)}, at 2c ${far.toFixed(3)}, sliding out ${out.toFixed(3)}`);
    tongues.push({ hi: c.hi.join(), m: tongue });
  }
  let clashes = 0;
  for (let i = 0; i < tongues.length; i++)
    for (let j = i + 1; j < tongues.length; j++) {
      if (tongues[i].hi !== tongues[j].hi) continue;
      const x = tongues[i].m.intersect(tongues[j].m);
      if (x.volume() > 0.01) {
        clashes++;
        notes.push(`tongues ${i} and ${j} overlap by ${x.volume().toFixed(1)} mm³`);
      }
      x.delete();
    }
  for (const t of tongues) t.m.delete();
  for (const m of cells.values()) m.delete();
  return {
    ok: r.connectors.length > 0 && good === r.connectors.length && !clashes,
    text: `${good}/${r.connectors.length} dovetails keep the ${clearance} mm gap and slide out on their open side, ${clashes} clashes${notes.length ? ' — ' + notes.slice(0, 3).join('; ') : ''}`,
  };
}
