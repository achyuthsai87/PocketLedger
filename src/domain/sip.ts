import { addDays, type ISODate } from './dates';
import { occurrencesThrough } from './recurring';
import { ACCOUNT_TYPES, type Account, type AssetClass, type Holding, type PaymentFrequency } from './types';

/**
 * SIPs (regular investment plans) and how holdings are spread. A SIP is a
 * plan you note against a holding; nothing here records money moving. The
 * "scheduled" amounts count instalments that were due on the plan's dates,
 * whether or not you actually made them, so they are estimates, not records.
 */

const PER_YEAR: Record<PaymentFrequency, number> = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };

export interface SipRow {
  holding: Holding;
  accountId: string;
  monthlyMinor: number;
  yearlyMinor: number;
  /** The next instalment date on or after today; null once the plan has ended. */
  nextDate: ISODate | null;
  /** Instalments that fell due from the start date through today, times the amount. An estimate of what the plan has put in. */
  scheduledSoFarMinor: number;
  instalmentsSoFar: number;
}

export function sipSummary(holdings: readonly Holding[], accounts: readonly Account[], currency: string, today: ISODate): { rows: SipRow[]; monthlyMinor: number; yearlyMinor: number; endedCount: number } {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const rows: SipRow[] = [];
  let ended = 0;
  for (const h of holdings) {
    const a = acc.get(h.accountId);
    if (!h.sip || !a || a.currencyCode !== currency || ACCOUNT_TYPES[a.accountType].cls !== 'investment') continue;
    const { amountMinor, frequency, startDate, endDate } = h.sip;
    if (endDate && endDate < today) { ended++; continue; }
    const through = occurrencesThrough({ startDate, frequency, endDate }, today);
    const ahead = occurrencesThrough({ startDate, frequency, endDate }, addDays(today, 400)).find((d) => d >= today) ?? null;
    const yearly = amountMinor * PER_YEAR[frequency];
    rows.push({ holding: h, accountId: h.accountId, yearlyMinor: yearly, monthlyMinor: Math.round(yearly / 12), nextDate: ahead, scheduledSoFarMinor: through.length * amountMinor, instalmentsSoFar: through.length });
  }
  rows.sort((x, y) => (x.nextDate ?? '9999') < (y.nextDate ?? '9999') ? -1 : (x.nextDate ?? '9999') > (y.nextDate ?? '9999') ? 1 : x.holding.name.localeCompare(y.holding.name));
  return { rows, monthlyMinor: rows.reduce((s, r) => s + r.monthlyMinor, 0), yearlyMinor: rows.reduce((s, r) => s + r.yearlyMinor, 0), endedCount: ended };
}

export interface AllocationSlice { assetClass: AssetClass | null; valueMinor: number; share: number }

/** How the current value of your holdings (one currency) is spread across the types you labelled. Unlabelled holdings are grouped together. */
export function allocationByClass(holdings: readonly Holding[], accounts: readonly Account[], currency: string): { slices: AllocationSlice[]; totalMinor: number } {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const by = new Map<AssetClass | null, number>();
  let total = 0;
  for (const h of holdings) {
    if (acc.get(h.accountId)?.currencyCode !== currency) continue;
    by.set(h.assetClass ?? null, (by.get(h.assetClass ?? null) ?? 0) + h.valueMinor);
    total += h.valueMinor;
  }
  const slices = [...by.entries()].map(([assetClass, valueMinor]) => ({ assetClass, valueMinor, share: total > 0 ? valueMinor / total : 0 })).filter((s) => s.valueMinor > 0).sort((a, b) => b.valueMinor - a.valueMinor);
  return { slices, totalMinor: total };
}

/* ------------------------------------------------------------------ */
/* Projection                                                          */
/* ------------------------------------------------------------------ */

export const MAX_YEARS = 50;
export const MIN_RETURN_PCT = -20;
export const MAX_RETURN_PCT = 30;

export interface ProjectionInput { currentMinor: number; monthlyMinor: number; years: number; annualReturnPct: number }
export interface Projection { investedMinor: number; projectedMinor: number; gainMinor: number; months: number }

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** Monthly compounding at a rate you choose. A what-if, not a forecast: real returns vary and can be negative. */
export function sipProjection(i: ProjectionInput): Projection {
  const months = Math.round(clamp(i.years, 0, MAX_YEARS) * 12);
  const r = clamp(i.annualReturnPct, MIN_RETURN_PCT, MAX_RETURN_PCT) / 100 / 12;
  const invested = i.currentMinor + i.monthlyMinor * months;
  const growth = Math.pow(1 + r, months);
  const fv = r === 0 ? invested : i.currentMinor * growth + (i.monthlyMinor * (growth - 1)) / r;
  const projected = Math.round(fv);
  return { investedMinor: invested, projectedMinor: projected, gainMinor: projected - invested, months };
}

/** The monthly amount that reaches `targetMinor` in `years` at the chosen rate; 0 when what you have already gets there. */
export function monthlyNeeded(i: { targetMinor: number; currentMinor: number; years: number; annualReturnPct: number }): number {
  const months = Math.round(clamp(i.years, 0, MAX_YEARS) * 12);
  if (months <= 0) return Math.max(i.targetMinor - i.currentMinor, 0);
  const r = clamp(i.annualReturnPct, MIN_RETURN_PCT, MAX_RETURN_PCT) / 100 / 12;
  const growth = Math.pow(1 + r, months);
  const gap = i.targetMinor - i.currentMinor * growth;
  if (gap <= 0) return 0;
  return Math.ceil(r === 0 ? gap / months : (gap * r) / (growth - 1));
}
