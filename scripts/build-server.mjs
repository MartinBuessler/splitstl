import { build, context } from 'esbuild';
import { existsSync } from 'node:fs';

const entryPoints = ['server/index.ts', 'server/split-worker.ts', 'scripts/test-engine.ts', 'scripts/test-tools.ts', 'scripts/test-colorsplit.ts', 'scripts/check-colorsplit-slicer.ts', 'scripts/test-natural.ts', 'scripts/check-mesh.ts', 'scripts/debug-repair.ts', 'scripts/test-library.ts', 'scripts/test-model.ts', 'scripts/components.ts', 'scripts/diag-labels.ts', 'scripts/build-hero.ts', 'scripts/bodies.ts', 'scripts/union-check.ts', 'scripts/split-volume.ts', 'scripts/scale-check.ts', 'scripts/repro.ts', 'scripts/incl-excl.ts', 'scripts/union-diff.ts'].filter((p) => existsSync(p));

const options = {
  entryPoints,
  outdir: 'dist-server',
  outbase: '.',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: true,
  outExtension: { '.js': '.mjs' },
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
