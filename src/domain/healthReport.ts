import { comparisonWindow, throughToday } from './analytics';
import { lastMonths, periodContaining, type ISODate, type Period, type PeriodPrefs } from './dates';
import { budgetProgress, spendingLookup } from './budgets';
import { categoryTotals, periodSummary, type PeriodSummary } from './reports';
import type { Budget, LedgerState } from './types';

/** One month in plain numbers, compared with the month before. Facts from recorded entries; no score and no advice. */

interface CategoryMove { categoryId: string; amountMinor: number; previousMinor: number; changeMinor: number }

export interface MonthlyReport {
  currency: string;
  period: Period;
  /** The month is not over, so its numbers are still moving. */
  partial: boolean;
  summary: PeriodSummary;
  previous: PeriodSummary;
  hasPrevious: boolean;
  topCategories: CategoryMove[];
  budgets: { total: number; over: number; near: number };
  /** Spending on interest and fees this month (a part of spending, not extra). */
  interestMinor: number;
  feesMinor: number;
}

export function monthlyBudgetSummary(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>,
  budgets: readonly Budget[], period: Period, currency: string,
) {
  const amounts = spendingLookup(state)(period, currency);
  const rows = budgets.flatMap(b => {
    if (b.currencyCode !== currency || b.period !== 'monthly') return [];
    const progress = budgetProgress(b, state, period, b.rules ? undefined : amounts);
    return progress ? [progress] : [];
  });
  const over = rows.filter(p => p.status === 'over').length;
  const near = rows.filter(p => p.status === 'near').length;
  const urgent = rows.filter(p => p.status !== 'ok').sort((a, b) => a.remainingMinor - b.remainingMinor)[0];
  return { over, near, total: rows.length, urgent };
}

export function monthlyReport(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>, budgets: readonly Budget[],
  month: ISODate, today: ISODate, currency: string, prefs: PeriodPrefs,
): MonthlyReport {
  const full = periodContaining('month', month, prefs);
  const { current: period, previous: prev, comparable, partial, days } = comparisonWindow(full, today, prefs);
  const summary = periodSummary(state, period, currency);
  const previous = periodSummary(state, prev, currency);
  const now = categoryTotals(state, period, currency, 'expense');
  const before = new Map(categoryTotals(state, prev, currency, 'expense').map((r) => [r.categoryId, r.amountMinor]));
  const sysId = (k: string) => state.categories.find((c) => c.systemKey === k)?.id;
  const topCategories = now.filter(c => c.amountMinor > 0).slice(0, 5).map((r) => ({ categoryId: r.categoryId, amountMinor: r.amountMinor, previousMinor: before.get(r.categoryId) ?? 0, changeMinor: r.amountMinor - (before.get(r.categoryId) ?? 0) }));
  const { total, over, near } = monthlyBudgetSummary(state, budgets, period, currency);
  const money = (id?: string) => now.find((r) => r.categoryId === id)?.amountMinor ?? 0;
  return {
    currency, period, partial, summary, previous,
    hasPrevious: comparable && (!partial || days >= 7) && !!(previous.income || previous.grossSpending || previous.refunds),
    topCategories, budgets: { total, over, near }, interestMinor: money(sysId('interest')), feesMinor: money(sysId('fees')),
  };
}

/** Months that can be reported on: those with any recorded activity, newest first, at most 12. */
export function reportableMonths(state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>, currency: string, today: ISODate, prefs: PeriodPrefs): Period[] {
  return lastMonths(12, today, prefs).filter((p) => periodSummary(state, throughToday(p, today), currency).entryCount > 0).reverse();
}
