// Runs every automated check in sequence and prints PASS / FAIL counts per suite.
// Needs the local test services of docs/OPERATIONS.md (Auth emulator, stripe-mock, test servers on 8790 and 8791).
// usage: node scripts/run-all-tests.mjs [suite …]
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const SUITES = [
  ['engine', 'node', ['dist-server/scripts/test-engine.mjs']],
  ['tools geometry', 'node', ['dist-server/scripts/test-tools.mjs']],
  ['colour split', 'node', ['dist-server/scripts/test-colorsplit.mjs']],
  ['natural split', 'node', ['dist-server/scripts/test-natural.mjs']],
  ['task queue', 'node', ['scripts/run-ts.mjs', 'scripts/test-queue.ts']],
  ['toolbox pages', 'node', ['scripts/e2e-tools.mjs']],
  ['magnets', 'node', ['scripts/e2e-magnets.mjs']],
  ['new tools', 'node', ['scripts/e2e-new-tools.mjs']],
  ['pricing', 'node', ['scripts/e2e-pricing.mjs']],
  ['accounts', 'node', ['scripts/e2e-accounts.mjs']],
  ['pro options', 'node', ['scripts/e2e-pro.mjs']],
  ['subscription', 'node', ['scripts/e2e-subscription.mjs']],
  ['image to 3D', 'node', ['scripts/e2e-image3d.mjs']],
  ['AI tools', 'node', ['scripts/e2e-ai-tools.mjs']],
  ['server tools', 'node', ['scripts/e2e-server-tools.mjs']],
  ['surface texture', 'node', ['scripts/run-ts.mjs', 'scripts/test-texture.ts']],
  ['surface text', 'node', ['scripts/run-ts.mjs', 'scripts/test-surface-text.ts']],
  ['colour lithophane', 'node', ['scripts/e2e-litho-color.mjs', 'http://localhost:8791']],
  ['gridfinity', 'node', ['scripts/run-ts.mjs', 'scripts/test-gridfinity.ts']],
  ['gridfinity e2e', 'node', ['scripts/e2e-gridfinity-plus.mjs', 'http://localhost:8791']],
  ['QR and G-code', 'node', ['scripts/run-ts.mjs', 'scripts/test-qr-gcode.ts']],
  ['QR and G-code pages', 'node', ['scripts/e2e-qr-gcode.mjs', 'http://localhost:8791']],
  ['openscad', 'node', ['scripts/run-ts.mjs', 'scripts/test-openscad.ts']],
  ['mesh repair', 'gpu/.venv/Scripts/python.exe', ['gpu/test_repair.py', '--quick']],
  ['repair label', 'node', ['scripts/e2e-repair.mjs']],
];
const only = process.argv.slice(2);
mkdirSync('dist-server/test-logs', { recursive: true });
const rows = [];
for (const [name, cmd, args] of SUITES) {
  if (only.length && !only.includes(name)) continue;
  const t = Date.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  writeFileSync(`dist-server/test-logs/${name.replace(/\W+/g, '-')}.log`, out);
  const pass = (out.match(/^PASS/gm) || []).length;
  const fail = (out.match(/^FAIL/gm) || []).length;
  rows.push({ name, pass, fail, code: r.status, s: Math.round((Date.now() - t) / 1000) });
  console.log(`${fail || r.status ? 'FAIL' : 'ok  '} ${name.padEnd(16)} ${pass} passed, ${fail} failed (exit ${r.status}, ${rows.at(-1).s} s)`);
  if (fail) for (const l of out.split('\n').filter((x) => x.startsWith('FAIL')).slice(0, 5)) console.log('     ' + l.slice(0, 200));
}
const total = rows.reduce((n, r) => n + r.pass, 0), failed = rows.reduce((n, r) => n + r.fail + (r.code ? 1 : 0), 0);
console.log(`\n${total} checks passed${failed ? `, ${failed} problem(s)` : ', nothing failed'}`);
process.exit(failed ? 1 : 0);
