import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from './config';
import { gpuQueue, runTool } from './tasks';

export interface GpuInfo {
  available: boolean;
  device: string | null;
  cuda: boolean;
}

let info: GpuInfo = { available: false, device: null, cuda: false };

function run(args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const p = spawn(config.gpuPython, args, { windowsHide: true });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(e) });
    });
  });
}

export async function probeGpu(): Promise<GpuInfo> {
  if (!existsSync(config.gpuPython) || !existsSync(config.gpuScript)) return info;
  const r = await run([config.gpuScript, '--probe'], 120_000);
  try {
    const j = JSON.parse(r.stdout.trim().split('\n').pop() || '{}');
    info = { available: true, device: j.device ?? null, cuda: Boolean(j.cuda) };
  } catch {
    console.warn('[gpu] probe failed', r.stderr.slice(-500));
  }
  return info;
}

export const gpuInfo = () => info;

export const repairQueue = () => gpuQueue.size('repair');

/**
 * Repairs a broken model through the shared GPU queue: a local fix that keeps the original triangles when it
 * gives a valid solid, else a voxel remesh (winding numbers on the GPU). `stats.method` says which ('local' | 'remesh').
 */
export function repairMesh(input: Buffer, resolution: number, who: { uid?: string; priority?: boolean } = {}): Promise<{ stl: Buffer; stats: Record<string, unknown> }> {
  const { done } = gpuQueue.submit({
    kind: 'repair', uid: who.uid, priority: who.priority, label: 'repair', estimateSec: 25, minFreeMb: config.repairMinFreeMb, timeoutMs: 10 * 60_000,
    run: async (signal) => {
      const dir = join(config.dataDir, 'repair', randomBytes(8).toString('hex'));
      mkdirSync(dir, { recursive: true });
      try {
        const inPath = join(dir, 'in.stl.gz'), outPath = join(dir, 'out.stl');
        writeFileSync(inPath, input);
        const r = await runTool(config.gpuPython, [config.gpuScript, inPath, outPath, '--resolution', String(resolution)], { signal });
        if (!existsSync(outPath)) throw new Error(`repair_failed: ${r.error ?? ''} ${String(r.detail ?? '').slice(-600)}`);
        const { ok: _ok, ...stats } = r;
        void _ok;
        return { stl: readFileSync(outPath), stats };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  });
  return done;
}
