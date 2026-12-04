// Tactile figure for the home page "Accessibility" section: a public-domain SMK painting run through the real
// photo relief tool (tools/photo-relief.html, Depth Anything V2 Small in the browser), then the exported STL rendered
// under a low raking light. CPU only: WebGPU is hidden so the depth model runs on WebAssembly, WebGL is SwiftShader.
//   npx vite preview --port 5207 --strictPort        (built site in dist/)
//   node scripts/museum/tactile-figure.mjs <painting.jpg> <outDir> [relief mm] [flat %]
// Writes <outDir>/tool-stage.png (the tool's own 3D preview), relief.stl and relief-render.png.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [img, outDir, reliefMm = '6', flatPct = '15'] = process.argv.slice(2);
if (!img || !outDir) throw new Error('usage: tactile-figure.mjs <painting.jpg> <outDir> [relief] [flat]');
mkdirSync(outDir, { recursive: true });
const base = 'http://localhost:5207';
const only = process.env.ONLY || 'tool,render';

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebGPU'] });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1, locale: 'en-GB', acceptDownloads: true });
// Never touch an API (no visit or tool-use counts anywhere).
await ctx.route('**/api/**', (r) => r.fulfill({ status: 204, body: '' }));
await ctx.addInitScript(() => { try { delete Navigator.prototype.gpu; } catch {} });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', String(e)));
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));

if (only.includes('tool')) {
  await page.goto(`${base}/en/tools/photo-relief.html`, { waitUntil: 'networkidle' });
  await page.fill('#relief', reliefMm);
  await page.dispatchEvent('#relief', 'change');
  await page.fill('#flat', flatPct);
  await page.click('#shape button[data-value="rect"]');
  const t0 = Date.now();
  await page.setInputFiles('#file', img);
  await page.waitForSelector('#download:not([disabled])', { timeout: 600000 });
  console.log('relief built in', Math.round((Date.now() - t0) / 1000), 's:', await page.textContent('#out-size'));
  await page.waitForTimeout(2500);
  await page.locator('#stage').screenshot({ path: `${outDir}/tool-stage.png` });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  await dl.saveAs(`${outDir}/relief.stl`);
  console.log('exported', dl.suggestedFilename());
}

if (only.includes('render')) {
  // Own render: warm plaster, white background, grazing light from the upper left.
  const lib = resolve('node_modules/three');
  await page.route('http://render.local/**', (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/') return r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body style="margin:0;background:#fff"><script type="importmap">{"imports":{"three":"/three.module.js","three/addons/":"/addons/"}}</script></body></html>` });
    if (p === '/relief.stl') return r.fulfill({ contentType: 'application/octet-stream', body: readFileSync(`${outDir}/relief.stl`) });
    const file = p === '/three.module.js' ? `${lib}/build/three.module.js` : p === '/three.core.js' ? `${lib}/build/three.core.js` : `${lib}/examples/jsm/${p.replace('/addons/', '')}`;
    return r.fulfill({ contentType: 'text/javascript', body: readFileSync(file) });
  });
  const S = Number(process.env.SIZE || 1400);
  await page.setViewportSize({ width: S, height: S });
  await page.goto('http://render.local/');
  const opts = { S, az: Number(process.env.AZ || 135), el: Number(process.env.EL || 35), tilt: Number(process.env.TILT || 0), amb: Number(process.env.AMB || 0.6), sun: Number(process.env.SUN || 2.6), exp: Number(process.env.EXP || 1.15) };
  await page.evaluate(async (o) => {
    const THREE = await import('three');
    const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
    const geo = new STLLoader().parse(await (await fetch('/relief.stl')).arrayBuffer());
    geo.computeBoundingBox();
    const bb = geo.boundingBox, c = new THREE.Vector3();
    bb.getCenter(c);
    geo.translate(-c.x, -c.y, -bb.min.z);
    geo.computeVertexNormals();
    const W = bb.max.x - bb.min.x, H = bb.max.y - bb.min.y;
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(o.S, o.S);
    r.setClearColor(0xffffff);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = Number(o.exp);
    document.body.appendChild(r.domElement);
    const scene = new THREE.Scene();
    const mat = new THREE.MeshStandardMaterial({ color: 0xf1ebe0, roughness: 0.82, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    scene.add(new THREE.HemisphereLight(0xfffaf2, 0xe4ddd2, Number(o.amb)));
    const sun = new THREE.DirectionalLight(0xfff4e4, Number(o.sun));
    const az = (o.az * Math.PI) / 180, el = (o.el * Math.PI) / 180, d = 400;
    sun.position.set(Math.cos(az) * Math.cos(el) * d, Math.sin(az) * Math.cos(el) * d, Math.sin(el) * d);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -Math.max(W, H);
    sc.right = sc.top = Math.max(W, H);
    sc.near = 1;
    sc.far = 1000;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.05;
    sun.shadow.radius = 4;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xe8eef8, 0.25);
    fill.position.set(200, -150, 300);
    scene.add(fill);
    const half = (Math.max(W, H) / 2) * 1.04;
    const cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 2000);
    const tl = (o.tilt * Math.PI) / 180;
    cam.position.set(0, -Math.sin(tl) * 600, Math.cos(tl) * 600);
    cam.up.set(0, 1, 0);
    cam.lookAt(0, 0, 0);
    r.render(scene, cam);
  }, opts);
  await page.locator('canvas').screenshot({ path: `${outDir}/relief-render.png` });
  writeFileSync(`${outDir}/render-opts.json`, JSON.stringify(opts));
}
await browser.close();
