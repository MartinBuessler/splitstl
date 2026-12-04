// Mesh ↔ STEP conversion of the STL converter, run on our PC: py/cad/step.py (OpenCascade from build123d's venv)
// through cpuQueue as a tool job ('step'). Free up to STEP_FREE_TRIANGLES (mesh → STEP), SplitSTL Pro up to
// STEP_PRO_TRIANGLES (everyone while payments are off); STEP → STL/3MF up to STEP_MAX_INPUT_MB. The uploaded file is
// deleted as soon as the job ends; the converted file stays in data/tools/<id>/ for the tool-job retention (7 days).
// Every limit below can be overridden in .env.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config';

const env = process.env;
const num = (name: string, fallback: number) => {
  const v = Number(env[name]);
  return env[name] !== undefined && env[name] !== '' && Number.isFinite(v) ? v : fallback;
};

export const stepConfig = {
  /** OpenCascade (OCP) Python: build123d's venv, same as the parametric parts. */
  python: env.STEP_PYTHON || config.cadPython,
  script: resolve(env.STEP_SCRIPT || 'py/cad/step.py'),
  /** Mesh → STEP: triangles accepted without Pro / with Pro or Business. */
  freeTriangles: num('STEP_FREE_TRIANGLES', 100_000),
  proTriangles: num('STEP_PRO_TRIANGLES', 500_000),
  /** Largest upload: STEP file (STEP → STL) and mesh file (mesh → STEP), in MB. */
  maxStepMb: num('STEP_MAX_INPUT_MB', 25),
  maxMeshMb: num('STEP_MAX_MESH_MB', 60),
  /** STEP → STL: the mesh is coarsened above this many triangles, refused if it can't get under. */
  meshMaxTriangles: num('STEP_MESH_MAX_TRIANGLES', 2_000_000),
  /** Conversions per account per day when payments are on (free / Pro), and per IP per hour (always). */
  freePerDay: num('STEP_FREE_PER_DAY', 20),
  proPerDay: num('STEP_PRO_PER_DAY', 200),
  perIpPerHour: num('STEP_PER_IP_PER_HOUR', 30),
  /** Time limit of one conversion (the queue kills the process tree) and memory cap of the Python process. */
  timeoutMin: num('STEP_TIMEOUT_MIN', 10),
  memoryMb: num('STEP_MEMORY_MB', 8192),
};

export const stepAvailable = () => existsSync(stepConfig.python) && existsSync(stepConfig.script);

export type StepInput = { kind: 'step'; ext: 'step' } | { kind: 'mesh'; ext: 'stl' | 'obj' | '3mf'; triangles: number | null };

/** What was uploaded: a STEP file (by its header) or a mesh, with the triangle count of a binary STL. */
export function sniffUpload(body: Buffer, fileName: string): StepInput | null {
  const head = body.subarray(0, 512).toString('latin1').replace(/^﻿|^\xEF\xBB\xBF/, '');
  if (/^\s*ISO-10303-21\s*;/.test(head)) return { kind: 'step', ext: 'step' };
  if (/\.(step|stp)$/i.test(fileName)) return null;
  if (head.startsWith('PK')) return { kind: 'mesh', ext: '3mf', triangles: null };
  if (/\.obj$/i.test(fileName)) return /^\s*(#|v |o |g |mtllib|usemtl|s )/m.test(head) ? { kind: 'mesh', ext: 'obj', triangles: null } : null;
  if (body.length >= 84) {
    const n = body.readUInt32LE(80);
    if (84 + 50 * n === body.length) return { kind: 'mesh', ext: 'stl', triangles: n };
  }
  // ASCII STL: step.py counts the triangles and refuses above the limit.
  if (/^\s*solid/i.test(head) && /facet/i.test(head)) return { kind: 'mesh', ext: 'stl', triangles: null };
  return null;
}

/** Rough run time for the queue's waiting estimates (measured: 100k triangles → STEP in ~35 s). */
export function stepEstimateSec(input: StepInput, bytes: number): number {
  if (input.kind === 'step') return Math.round(4 + (bytes / 1e6) * 3);
  return Math.round(5 + (input.triangles ?? bytes / 50) / 3000);
}

/** The deflection asked for STEP → STL, in mm (0.01–0.5, default 0.05). */
export function stepDeflection(v: unknown): number {
  const d = Number(v);
  return Number.isFinite(d) && d > 0 ? Math.max(0.01, Math.min(0.5, d)) : 0.05;
}

/** Deletes the uploaded file of a step job (the results stay until the tool-job cleanup). */
export function deleteStepInput(dir: string) {
  try {
    for (const f of readdirSync(dir)) if (f.startsWith('input.')) rmSync(join(dir, f), { force: true });
  } catch {
    /* folder already gone */
  }
}
