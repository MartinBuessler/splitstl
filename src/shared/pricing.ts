export const CURRENCY = 'eur';

export type PassKind = 'pass30' | 'year';
export type ProPlan = 'monthly' | 'yearly' | 'business';
export const PLANS: ProPlan[] = ['monthly', 'yearly', 'business'];
export const parsePlan = (v: unknown): ProPlan | null => (PLANS.includes(v as ProPlan) ? (v as ProPlan) : null);

/** Prices in cents. Passes never renew automatically. */
export interface Pricing {
  currency: string;
  /** Single export up to `smallMaxParts` parts. */
  exportSmall: number;
  /** Single export above `smallMaxParts` parts. */
  exportLarge: number;
  smallMaxParts: number;
  pass30: number;
  year: number;
  /** Launch prices, offered while `launchRemaining` > 0. */
  pass30Launch: number;
  yearLaunch: number;
  launchRemaining: number;
  /** One free export (up to `smallMaxParts` parts) per account. */
  freeFirstExport: boolean;
  /** Exports included per rolling 30 days with a pass. */
  fairUse: number;
  /** Re-exporting a paid model is free during this many days. */
  reexportDays: number;
  /** SplitSTL Pro subscription, renews until cancelled (cents per month / per year). */
  proMonthly: number;
  proYearly: number;
  /** Image → 3D credits included in Pro every 30 days. */
  proCredits: number;
  /** SplitSTL Business (print farms, sellers): monthly price, credits every 30 days, higher limits. Pro features included. */
  businessMonthly: number;
  businessCredits: number;
  businessFairUse: number;
  businessAiPerDay: number;
  businessRepairsPerDay: number;
  /** Credits one figure costs, by quality. */
  figureCredits: { standard: number; quick: number };
  /** Cents of one standard or fast figure (image → 3D) bought on its own, without credits. */
  figurePrice: number;
  /** Premium generations (gift figurine on a base, text → 3D, multicolour AMS): credits, or cents on their own. */
  premiumCredits: number;
  premiumPrice: number;
  /** Credits one photo scan (photogrammetry) costs; each account's first scan is free. */
  scanCredits: number;
  /** Credits one HD depth of the photo relief costs (Depth Anything 3 on our GPU). Optional: the server adds it (RELIEF_HD_CREDITS). */
  reliefHdCredits?: number;
  /** Each account's first HD depth is free. Optional: the server adds it (RELIEF_HD_FIRST_FREE). */
  reliefHdFirstFree?: boolean;
  /** Credits one AI tracing of the logo → 3D page costs (Unlimited SVG on our GPU). Optional: the server adds it (SVG_TRACE_CREDITS). */
  svgTraceCredits?: number;
  /** Each account's first AI tracing is free. Optional: the server adds it (SVG_TRACE_FIRST_FREE). */
  svgTraceFirstFree?: boolean;
  /** Credit packs (credits never expire). */
  packs: { credits: number; cents: number }[];
}

export const DEFAULT_PRICING: Pricing = {
  currency: CURRENCY,
  exportSmall: 499,
  exportLarge: 499,
  smallMaxParts: 12,
  pass30: 1299,
  year: 4900,
  pass30Launch: 999,
  yearLaunch: 3900,
  launchRemaining: 0,
  freeFirstExport: true,
  fairUse: 40,
  reexportDays: 30,
  proMonthly: 799,
  proYearly: 5900,
  proCredits: 10,
  businessMonthly: 2900,
  businessCredits: 40,
  businessFairUse: 200,
  businessAiPerDay: 20,
  businessRepairsPerDay: 40,
  figureCredits: { standard: 2, quick: 1 },
  figurePrice: 299,
  premiumCredits: 3,
  premiumPrice: 499,
  scanCredits: 3,
  reliefHdCredits: 1,
  svgTraceCredits: 1,
  packs: [
    { credits: 10, cents: 999 },
    { credits: 30, cents: 2499 },
  ],
};

export const PASS_DAYS: Record<PassKind, number> = { pass30: 30, year: 365 };

export function exportPrice(parts: number, p: Pricing = DEFAULT_PRICING): number {
  return parts <= p.smallMaxParts ? p.exportSmall : p.exportLarge;
}

export function passPrice(kind: PassKind, p: Pricing = DEFAULT_PRICING): { cents: number; launch: boolean } {
  const launch = p.launchRemaining > 0;
  if (kind === 'pass30') return { cents: launch ? p.pass30Launch : p.pass30, launch };
  return { cents: launch ? p.yearLaunch : p.year, launch };
}

/**
 * Named values that page texts may contain ({proMonthly}, {proCredits}…). The site fills them at build time
 * from DEFAULT_PRICING and again in the browser from the server's prices, so texts never hardcode a price.
 */
export function priceVars(p: Pricing, locale = 'fr-FR'): Record<string, string> {
  const f = (c: number) => formatPrice(c, locale, p.currency);
  const [pack1, pack2] = [p.packs[0] ?? { credits: 10, cents: 999 }, p.packs[1] ?? p.packs[0] ?? { credits: 30, cents: 2499 }];
  return {
    price: f(p.exportSmall),
    unitPrice: f(p.exportSmall),
    proMonthly: f(p.proMonthly),
    proYearly: f(p.proYearly),
    proCredits: String(p.proCredits),
    yearlySave: String(Math.max(0, Math.round((1 - p.proYearly / (12 * p.proMonthly)) * 100))),
    figureCredits: String(p.figureCredits.standard),
    quickCredits: String(p.figureCredits.quick),
    premiumCredits: String(p.premiumCredits),
    premiumPrice: f(p.premiumPrice),
    figurePrice: f(p.figurePrice ?? p.exportSmall),
    scanCredits: String(p.scanCredits),
    reliefHdCredits: String(p.reliefHdCredits ?? 1),
    svgTraceCredits: String(p.svgTraceCredits ?? 1),
    figuresPerMonth: String(Math.floor(p.proCredits / Math.max(1, p.figureCredits.standard))),
    pack1Credits: String(pack1.credits),
    pack1Price: f(pack1.cents),
    pack2Credits: String(pack2.credits),
    pack2Price: f(pack2.cents),
    freeParts: String(p.smallMaxParts),
    fairUse: String(p.fairUse),
    businessMonthly: f(p.businessMonthly),
    businessCredits: String(p.businessCredits),
    businessFairUse: String(p.businessFairUse),
    businessAiPerDay: String(p.businessAiPerDay),
    businessRepairsPerDay: String(p.businessRepairsPerDay),
  };
}

export function formatPrice(cents: number, locale = 'fr-FR', currency = CURRENCY): string {
  // Whole amounts read better without decimals (39 €, not 39,00 €).
  const digits = cents % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat(locale, { style: 'currency', currency: currency.toUpperCase(), minimumFractionDigits: digits, maximumFractionDigits: digits }).format(cents / 100);
}
