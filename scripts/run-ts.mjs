// Runs a TypeScript script with Node: bundles it with esbuild (like build-server.mjs), then imports it.
// usage: node scripts/run-ts.mjs scripts/content-pages.ts [args…]
import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const entry = process.argv[2];
if (!entry) throw new Error('usage: node scripts/run-ts.mjs <script.ts>');
mkdirSync('node_modules/.cache/run-ts', { recursive: true });
const outfile = resolve('node_modules/.cache/run-ts', basename(entry).replace(/\.ts$/, '.mjs'));
await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node20', packages: 'external', logLevel: 'warning' });
process.argv.splice(2, 1);
await import(pathToFileURL(outfile).href + '?t=' + Date.now());
