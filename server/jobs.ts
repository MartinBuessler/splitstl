import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import type { SplitParams, Vec3, Warning } from '../src/shared/types';
import { config } from './config';

export type JobStatus = 'queued' | 'processing' | 'done' | 'error';

export interface JobSummary {
  parts: number;
  connectors: number;
  pins: { diameter: number; length: number; count: number }[];
  warnings: Warning[];
  modelSize: Vec3;
  grid: Vec3;
  files: string[];
  zipBytes: number;
  threeMFBytes: number;
  partsTooBig: number;
  timings: Record<string, number>;
  /** sha256 of the uploaded model, to recognise re-exports. */
  modelHash?: string;
}

export interface Job {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: JobStatus;
  stage: string;
  fraction: number;
  name: string;
  params: SplitParams;
  ip: string;
  /** Firebase user who created the job (absent for anonymous jobs). */
  uid?: string;
  email?: string;
  /** Stripe Checkout Session awaiting payment, checked again when the owner lists their exports. */
  pendingSessionId?: string;
  /** When the buyer asked for immediate delivery and acknowledged losing the withdrawal right. */
  waiverAcceptedAt?: number;
  summary?: JobSummary;
  error?: string;
  priceCents?: number;
  paid: boolean;
  paidAt?: number;
  payment?: { mode: string; sessionId?: string; amount?: number; email?: string };
}

const jobsDir = () => join(config.dataDir, 'jobs');

export class JobStore {
  private jobs = new Map<string, Job>();

  constructor() {
    mkdirSync(jobsDir(), { recursive: true });
    for (const id of readdirSync(jobsDir())) {
      try {
        const job = JSON.parse(readFileSync(join(jobsDir(), id, 'job.json'), 'utf8')) as Job;
        // Jobs interrupted by a restart are queued again.
        if (job.status === 'processing') job.status = 'queued';
        this.jobs.set(job.id, job);
      } catch {
        /* ignore broken dirs */
      }
    }
  }

  newId(): string {
    return randomBytes(16).toString('base64url');
  }

  dir(id: string): string {
    return join(jobsDir(), id);
  }

  create(job: Job, input: Buffer, preview?: Buffer): Job {
    mkdirSync(this.dir(job.id), { recursive: true });
    writeFileSync(join(this.dir(job.id), 'input.stl.gz'), input);
    if (preview) writeFileSync(join(this.dir(job.id), 'preview.png'), preview);
    this.jobs.set(job.id, job);
    this.save(job);
    return job;
  }

  get(id: string): Job | undefined {
    if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return undefined;
    return this.jobs.get(id);
  }

  all(): Job[] {
    return [...this.jobs.values()];
  }

  byUser(uid: string): Job[] {
    return this.all()
      .filter((j) => j.uid === uid)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  update(job: Job, patch: Partial<Job>, persist = true) {
    Object.assign(job, patch, { updatedAt: Date.now() });
    if (persist) this.save(job);
  }

  save(job: Job) {
    const file = join(this.dir(job.id), 'job.json');
    writeFileSync(file + '.tmp', JSON.stringify(job, null, 1));
    renameSync(file + '.tmp', file);
  }

  cleanup() {
    const now = Date.now();
    for (const job of this.jobs.values()) {
      const age = now - job.createdAt;
      const expired = job.paid ? age > config.paidTtlDays * 864e5 : age > config.unpaidTtlHours * 36e5;
      if (!expired) continue;
      try {
        rmSync(this.dir(job.id), { recursive: true, force: true });
      } catch {
        /* retry next time */
      }
      this.jobs.delete(job.id);
    }
  }

  outputPath(id: string, kind: 'zip' | '3mf') {
    const p = join(this.dir(id), kind === 'zip' ? 'output.zip' : 'output.3mf');
    return existsSync(p) ? p : null;
  }

  publicView(job: Job) {
    return {
      id: job.id,
      status: job.status,
      stage: job.stage,
      fraction: job.fraction,
      name: job.name,
      createdAt: job.createdAt,
      summary: job.summary,
      error: job.error,
      priceCents: job.priceCents,
      currency: config.currency,
      paid: job.paid,
      paidVia: job.payment?.mode,
      paymentMode: config.paymentMode,
      expiresAt: job.createdAt + (job.paid ? config.paidTtlDays * 864e5 : config.unpaidTtlHours * 36e5),
    };
  }
}
