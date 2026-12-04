// Writes a 600 mm bar rotated 45° (STL) for UI tests: node scripts/make-test-bar.mjs out.stl
import * as THREE from 'three';
import { writeFileSync } from 'node:fs';
const g = new THREE.BoxGeometry(600, 60, 60).rotateZ(Math.PI / 4).toNonIndexed();
const p = g.getAttribute('position').array;
const n = p.length / 9;
const buf = Buffer.alloc(84 + n * 50);
buf.write('diagonal bar', 0);
buf.writeUInt32LE(n, 80);
for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) buf.writeFloatLE(p[t * 9 + k], 84 + t * 50 + 12 + k * 4);
writeFileSync(process.argv[2], buf);
