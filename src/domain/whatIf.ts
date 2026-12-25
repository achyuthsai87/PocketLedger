import { lastMonths, periodContaining, type ISODate, type PeriodPrefs } from './dates';
import { categoryTotals, periodSummary, wholePeriods } from './reports';
import type { LedgerState } from './types';

/**
 * "What if" projections. They start from your recent monthly average and
 * change a few numbers; they never touch recorded data and are not
 * predictions: prices, pay and habits move.
 */

export interface Baseline {
  currency: string;
  /** Completed months with anything recorded that the averages are built from. */
  months: number;
  incomeMinor: number;
  spendingMinor: number;
  keptMinor: number;
  /** Average spending per category, biggest first. */
  categories: { categoryId: string; amountMinor: number }[];
}

export function baseline(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>, currency: string, today: ISODate, prefs: PeriodPrefs, count = 3): Baseline {
  const current = periodContaining('month', today, prefs);
  const periods = wholePeriods(state, lastMonths(count + 1, today, prefs).filter((p) => p.start < current.start), currency);
  let used = 0, income = 0, spending = 0;
  const cats = new Map<string, number>();
  for (const p of periods) {
    const s = periodSummary(state, p, currency);
    if (!s.entryCount) continue;
    used++; income += s.income; spending += s.spending;
    for (const r of categoryTotals(state, p, currency, 'expense')) cats.set(r.categoryId, (cats.get(r.categoryId) ?? 0) + r.amountMinor);
  }
  const avg = (n: number) => (used ? Math.round(n / used) : 0);
  return {
    currency, months: used, incomeMinor: avg(income), spendingMinor: avg(spending), keptMinor: avg(income) - avg(spending),
    categories: [...cats.entries()].map(([categoryId, v]) => ({ categoryId, amountMinor: avg(v) })).filter((c) => c.amountMinor > 0).sort((a, b) => b.amountMinor - a.amountMinor),
  };
}

export interface WhatIfInput {
  baseline: Baseline;
  /** Percent (0–100) cut from each listed category's average. */
  cuts: { categoryId: string; percent: number }[];
  /** Extra income per month (negative for less). */
  incomeChangeMinor: number;
  /** Months to project. */
  months: number;
  /** Optional goal amount to reach. */
  targetMinor?: number | null;
  /** Savings you already have (counts toward the target). */
  startingMinor?: number;
}

export interface WhatIfResult {
  monthlyKeptBeforeMinor: number;
  monthlyKeptAfterMinor: number;
  monthlyChangeMinor: number;
  /** Extra money kept over the period compared with changing nothing. */
  extraOverPeriodMinor: number;
  savedAfterMinor: number;
  /** Months to reach the target at the new pace; null when it is never reached or no target was set. */
  monthsToTarget: number | null;
  monthsToTargetBefore: number | null;
}

const reach = (target: number, start: number, perMonth: number): number | null => {
  if (start >= target) return 0;
  if (perMonth <= 0) return null;
  return Math.ceil((target - start) / perMonth);
};

export function whatIf(i: WhatIfInput): WhatIfResult {
  const cutMinor = i.cuts.reduce((s, c) => {
    const base = i.baseline.categories.find((x) => x.categoryId === c.categoryId)?.amountMinor ?? 0;
    return s + Math.round((base * Math.min(Math.max(c.percent, 0), 100)) / 100);
  }, 0);
  const before = i.baseline.keptMinor;
  const after = before + cutMinor + i.incomeChangeMinor;
  const start = i.startingMinor ?? 0;
  const months = Math.max(Math.floor(i.months), 0);
  const t = i.targetMinor && i.targetMinor > 0 ? i.targetMinor : null;
  return {
    monthlyKeptBeforeMinor: before, monthlyKeptAfterMinor: after, monthlyChangeMinor: after - before,
    extraOverPeriodMinor: (after - before) * months, savedAfterMinor: start + after * months,
    monthsToTarget: t === null ? null : reach(t, start, after), monthsToTargetBefore: t === null ? null : reach(t, start, before),
  };
}
