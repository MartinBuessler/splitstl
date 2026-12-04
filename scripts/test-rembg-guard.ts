// engineAvailable() refuses image → 3D when the engine's rembg defaults to a model outside the licence allowlist.
// Fake venv in E:/SplitSTL/tmp (or the folder given); ComfyUI's URL points at a closed port. Run: node scripts/run-ts.mjs scripts/test-rembg-guard.ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] || 'E:/SplitSTL/tmp/test-rembg-guard';
const venv = join(root, 'fake-venv');
mkdirSync(join(venv, 'Scripts'), { recursive: true });
mkdirSync(join(venv, 'Lib', 'site-packages', 'rembg'), { recursive: true });
writeFileSync(join(venv, 'Scripts', 'python.exe'), '');
const factory = join(venv, 'Lib', 'site-packages', 'rembg', 'session_factory.py');
writeFileSync(factory, 'def new_session(model_name: str = "bria-rmbg", *args, **kwargs) -> BaseSession:\n    pass\n');
Object.assign(process.env, { IMAGE3D_PYTHON: join(venv, 'Scripts', 'python.exe'), IMAGE3D_ENGINE_DIR: venv, COMFY_HEALTH_URL: 'http://127.0.0.1:9/' });
const { engineAvailable } = await import('../server/image3d');
const { config } = await import('../server/config');
console.log('python', config.image3dPython === join(venv, 'Scripts', 'python.exe') ? 'fake venv' : config.image3dPython);
const bad = await engineAvailable();
console.log(bad === false ? 'PASS bria-rmbg default: image → 3D off' : 'FAIL bria-rmbg default accepted');
process.exit(bad === false ? 0 : 1);
