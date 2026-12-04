import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config';

/** Counters for one day (UTC). Only counts: no personal data. */
export interface DayStats {
  visits: number;
  previews: number;
  signups: number;
  jobs: number;
  exports: number;
  paidExports: number;
  passes: number;
  revenueCents: number;
  /** Robots and headless browsers (crawlers, tests): kept out of visits. */
  bots: number;
  /** Uses of each free tool. */
  tools?: Record<string, number>;
  /** Visits per page, per referring site, per country (anonymous counts). */
  pages?: Record<string, number>;
  refs?: Record<string, number>;
  countries?: Record<string, number>;
}

type Counter = Exclude<keyof DayStats, 'tools' | 'pages' | 'refs' | 'countries'>;
type Breakdown = 'tools' | 'pages' | 'refs' | 'countries';

/** One line of the payments ledger, kept even after the export files expire. */
export interface Payment {
  at: number;
  kind: 'export' | 'pass30' | 'year' | 'image3d' | 'pro_monthly' | 'pro_yearly' | 'business_monthly' | 'credits';
  cents: number;
  uid?: string;
  email?: string;
  ref: string;
}

const empty = (): DayStats => ({ visits: 0, previews: 0, signups: 0, jobs: 0, exports: 0, paidExports: 0, passes: 0, revenueCents: 0, bots: 0 });
export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

export class Stats {
  private file = join(config.dataDir, 'stats.json');
  private ledger = join(config.dataDir, 'payments.jsonl');
  private days: Record<string, DayStats> = {};
  private dirty = false;

  constructor() {
    mkdirSync(config.dataDir, { recursive: true });
    try {
      this.days = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      this.days = {};
    }
    setInterval(() => this.flush(), 15_000).unref();
  }

  add(field: Counter, n = 1, t = Date.now()) {
    const k = dayKey(t);
    (this.days[k] ??= empty())[field] += n;
    this.dirty = true;
  }

  toolUse(name: string, t = Date.now()) {
    this.bump('tools', name, t);
  }

  bump(map: Breakdown, key: string, t = Date.now()) {
    const d = (this.days[dayKey(t)] ??= empty());
    const m = (d[map] ??= {});
    // Keep each day's maps small.
    if (!(key in m) && Object.keys(m).length >= 200) key = 'other';
    m[key] = (m[key] ?? 0) + 1;
    this.dirty = true;
  }

  /** Totals of one breakdown over the last `n` days, biggest first. */
  breakdown(map: Breakdown, n: number, limit = 30): { key: string; count: number }[] {
    const out = new Map<string, number>();
    for (const d of this.series(n)) for (const [k, v] of Object.entries(d[map] ?? {})) out.set(k, (out.get(k) ?? 0) + v);
    return [...out].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
  }

  /** Tool uses over the last `n` days, most used first. */
  toolTotals(n: number): { tool: string; uses: number; today: number }[] {
    const out = new Map<string, { uses: number; today: number }>();
    const today = dayKey();
    for (const d of this.series(n)) {
      for (const [k, v] of Object.entries(d.tools ?? {})) {
        const e = out.get(k) ?? { uses: 0, today: 0 };
        e.uses += v;
        if (d.day === today) e.today += v;
        out.set(k, e);
      }
    }
    return [...out].map(([tool, e]) => ({ tool, ...e })).sort((a, b) => b.uses - a.uses);
  }

  recordPayment(p: Payment) {
    appendFileSync(this.ledger, JSON.stringify(p) + '\n');
    this.add('revenueCents', p.cents, p.at);
    this.add(p.kind === 'export' || p.kind === 'image3d' || p.kind === 'credits' ? 'paidExports' : 'passes', 1, p.at);
  }

  payments(): Payment[] {
    if (!existsSync(this.ledger)) return [];
    return readFileSync(this.ledger, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l) as Payment;
        } catch {
          return null;
        }
      })
      .filter((p): p is Payment => !!p);
  }

  /** The last `n` days, oldest first, with empty days filled in. */
  series(n: number): (DayStats & { day: string })[] {
    const out: (DayStats & { day: string })[] = [];
    for (let i = n - 1; i >= 0; i--) {
      const day = dayKey(Date.now() - i * 864e5);
      out.push({ day, ...empty(), ...this.days[day] });
    }
    return out;
  }

  totals(): DayStats {
    const t = empty();
    for (const d of Object.values(this.days))
      for (const k of Object.keys(t) as Counter[]) t[k] += d[k] ?? 0;
    return t;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    writeFileSync(this.file + '.tmp', JSON.stringify(this.days));
    renameSync(this.file + '.tmp', this.file);
  }
}
