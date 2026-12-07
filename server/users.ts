import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PASS_DAYS, type PassKind, type ProPlan } from '../src/shared/pricing';
import { config } from './config';

export interface Pass {
  kind: PassKind;
  start: number;
  end: number;
  cents: number;
  sessionId: string;
}

/** What a signed-in account is entitled to. */
export interface UserRecord {
  uid: string;
  email?: string;
  name?: string;
  /** First and latest authenticated request (monitoring). */
  createdAt?: number;
  lastSeenAt?: number;
  freeExportUsedAt?: number;
  /** First photo scan (free once per account); cleared again when that scan fails. */
  freeScanUsedAt?: number;
  /** First HD depth of the photo relief (free once per account); cleared again when that job fails. */
  freeHdUsedAt?: number;
  /** First AI tracing of the logo → 3D page (free once per account); cleared again when that job fails. */
  freeSvgUsedAt?: number;
  passes: Pass[];
  /** Exports unlocked by a pass (for the fair-use limit). */
  passExports: { at: number; jobId: string }[];
  /** Models already paid for: re-exporting them is free for a while. */
  paidModels: { hash: string; at: number }[];
  /** Pass Checkout Sessions not confirmed yet: checked again on the next visit (works without webhooks). */
  pendingPasses?: { sessionId: string; jobId?: string; at: number }[];
  /** Stripe customer (created by the first subscription or credit purchase). */
  customerId?: string;
  /** SplitSTL Pro subscription, refreshed from Stripe from time to time. */
  sub?: Subscription;
  /** Credits bought in packs: they never expire. */
  credits?: number;
  /** Credits included with Pro for the current 30-day window, and that window's number. */
  includedCredits?: number;
  creditsWindow?: number;
  /** Subscription the included credits were granted for (a plan switch tops them up again). */
  creditsSub?: string;
  /** Previous subscriptions to cancel after a plan switch, when Stripe refused it the first time. */
  subsToCancel?: string[];
  /** Checkout Sessions already turned into a subscription or credits (idempotency). */
  grantedSessions?: string[];
  /** Subscription / credit Checkout Sessions not confirmed yet. */
  pendingBilling?: { sessionId: string; kind: 'sub' | 'credits'; jobId?: string; at: number }[];
}

export interface Subscription {
  id: string;
  plan: ProPlan;
  status: string;
  startedAt: number;
  periodEnd?: number;
  cancelAtPeriodEnd?: boolean;
  checkedAt: number;
}

/** Statuses during which Pro stays on (past_due: Stripe is still retrying the card). */
const LIVE = new Set(['active', 'trialing', 'past_due']);
/** Included credits are topped up every 30 days. */
const WINDOW = 30 * 864e5;

const DAY = 864e5;

export class UserStore {
  private dir = join(config.dataDir, 'users');
  private cache = new Map<string, UserRecord>();

  constructor() {
    mkdirSync(this.dir, { recursive: true });
  }

  private file(uid: string) {
    return join(this.dir, uid.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  }

  get(uid: string, email?: string): UserRecord {
    let u = this.cache.get(uid);
    if (!u) {
      const f = this.file(uid);
      u = existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as UserRecord) : { uid, passes: [], passExports: [], paidModels: [] };
      this.cache.set(uid, u);
    }
    if (email && u.email !== email) u.email = email;
    return u;
  }

  /** Records activity of a signed-in user; returns true the first time this account is seen. */
  seen(uid: string, email?: string, name?: string): boolean {
    const isNew = !this.cache.has(uid) && !existsSync(this.file(uid));
    const u = this.get(uid, email);
    if (name && u.name !== name) u.name = name;
    const now = Date.now();
    u.createdAt ??= now;
    // Saved at most every 5 minutes per user.
    const stale = !u.lastSeenAt || now - u.lastSeenAt > 5 * 60_000;
    u.lastSeenAt = now;
    if (isNew || stale) this.save(u);
    return isNew;
  }

  /** Every known account (files on disk merged with the cache). */
  list(): UserRecord[] {
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const u = JSON.parse(readFileSync(join(this.dir, f), 'utf8')) as UserRecord;
        if (!this.cache.has(u.uid)) this.cache.set(u.uid, u);
      } catch {
        /* skip broken file */
      }
    }
    return [...this.cache.values()];
  }

  save(u: UserRecord) {
    const f = this.file(u.uid);
    writeFileSync(f + '.tmp', JSON.stringify(u, null, 1));
    renameSync(f + '.tmp', f);
  }

  activePass(u: UserRecord, now = Date.now()): Pass | null {
    return u.passes.filter((p) => p.start <= now && p.end > now).sort((a, b) => b.end - a.end)[0] ?? null;
  }

  passExportsLast30(u: UserRecord, now = Date.now()) {
    return u.passExports.filter((e) => now - e.at < 30 * DAY).length;
  }

  /** Adds a pass (idempotent per Checkout Session); stacks after a pass that is still running. */
  grantPass(u: UserRecord, kind: PassKind, cents: number, sessionId: string): Pass {
    const existing = u.passes.find((p) => p.sessionId === sessionId);
    if (existing) return existing;
    const now = Date.now();
    const current = this.activePass(u, now);
    const start = current ? current.end : now;
    const pass: Pass = { kind, start, end: start + PASS_DAYS[kind] * DAY, cents, sessionId };
    u.passes.push(pass);
    this.save(u);
    return pass;
  }

  subActive(u: UserRecord) {
    return !!u.sub && LIVE.has(u.sub.status);
  }

  /** The owner's accounts (ADMIN_EMAILS): full access to every tool, nothing charged. */
  isOwner(u: UserRecord) {
    return !!u.email && config.adminEmails.includes(u.email.toLowerCase());
  }

  /** SplitSTL Business: Pro plus more credits, higher limits and GPU priority. */
  isBusiness(u: UserRecord) {
    if (this.isOwner(u)) return true;
    return this.subActive(u) && u.sub!.plan === 'business';
  }

  /** Pro features: an active subscription, or a pass bought before subscriptions existed. */
  isPro(u: UserRecord, now = Date.now()) {
    if (this.isOwner(u)) return true;
    return this.subActive(u) || !!this.activePass(u, now);
  }

  /** Tops up the credits included with Pro once per 30-day window since the subscription started. */
  refreshIncluded(u: UserRecord, perWindow: number, now = Date.now()) {
    if (!this.subActive(u)) {
      if (u.includedCredits) {
        u.includedCredits = 0;
        this.save(u);
      }
      return;
    }
    const w = Math.floor((now - u.sub!.startedAt) / WINDOW);
    // Records from before plan switches existed: same window, same subscription.
    if (u.creditsSub === undefined && u.creditsWindow === w) u.creditsSub = u.sub!.id;
    if (u.creditsWindow !== w || u.creditsSub !== u.sub!.id) {
      u.creditsWindow = w;
      u.creditsSub = u.sub!.id;
      u.includedCredits = perWindow;
      this.save(u);
    }
  }

  creditBalance(u: UserRecord) {
    if (this.isOwner(u)) return { included: 0, purchased: 9999, total: 9999 };
    return { included: u.includedCredits ?? 0, purchased: u.credits ?? 0, total: (u.includedCredits ?? 0) + (u.credits ?? 0) };
  }

  /** Spends included credits first, then purchased ones. Null when there aren't enough. */
  spendCredits(u: UserRecord, n: number): { included: number; purchased: number } | null {
    if (this.isOwner(u)) return { included: 0, purchased: 0 };
    const b = this.creditBalance(u);
    if (b.total < n) return null;
    const included = Math.min(b.included, n), purchased = n - included;
    u.includedCredits = b.included - included;
    u.credits = b.purchased - purchased;
    this.save(u);
    return { included, purchased };
  }

  refundCredits(u: UserRecord, spent: { included: number; purchased: number }) {
    if (this.isOwner(u)) return;
    u.includedCredits = (u.includedCredits ?? 0) + spent.included;
    u.credits = (u.credits ?? 0) + spent.purchased;
    this.save(u);
  }

  /** True the first time a Checkout Session is granted (so webhooks and returns don't double-count). */
  claimSession(u: UserRecord, sessionId: string) {
    u.grantedSessions ??= [];
    if (u.grantedSessions.includes(sessionId)) return false;
    u.grantedSessions.push(sessionId);
    if (u.grantedSessions.length > 300) u.grantedSessions.splice(0, u.grantedSessions.length - 300);
    u.pendingBilling = (u.pendingBilling ?? []).filter((p) => p.sessionId !== sessionId);
    return true;
  }

  bySubscription(id: string) {
    return this.list().find((u) => u.sub?.id === id);
  }

  recentlyPaid(u: UserRecord, hash: string, days: number, now = Date.now()) {
    return u.paidModels.some((m) => m.hash === hash && now - m.at < days * DAY);
  }

  rememberPaidModel(u: UserRecord, hash: string) {
    u.paidModels = u.paidModels.filter((m) => m.hash !== hash);
    u.paidModels.push({ hash, at: Date.now() });
    if (u.paidModels.length > 200) u.paidModels.splice(0, u.paidModels.length - 200);
    this.save(u);
  }
}

/** Counts passes sold at launch price. */
export class LaunchCounter {
  private file = join(config.dataDir, 'launch.json');
  sold = 0;

  constructor() {
    try {
      this.sold = JSON.parse(readFileSync(this.file, 'utf8')).sold ?? 0;
    } catch {
      this.sold = 0;
    }
  }

  remaining() {
    return Math.max(0, config.launchLimit - this.sold);
  }

  increment() {
    this.sold++;
    writeFileSync(this.file, JSON.stringify({ sold: this.sold }));
  }
}
