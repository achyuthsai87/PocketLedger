import { addDays, customPeriod, diffDays, lastMonths, periodContaining, shiftPeriod, type ISODate, type PeriodPrefs } from './dates';
import { budgetHistory, spendingByCategory } from './budgets';
import { isCounted, linesByEntry } from './journal';
import type { Budget, LedgerState } from './types';

/**
 * Rule-based observations read from recorded transactions. Nothing here
 * judges spending as good or bad; each one is a pointer to look at.
 *
 * To avoid unfair comparisons, this month so far is compared with the same
 * number of days of last month, never with a whole month, and no month
 * comparison is made until at least a week of the month has passed.
 */

export type InsightKind = 'increase' | 'decrease' | 'streak_down' | 'large_expense' | 'small_repeats' | 'over_budget_streak';

export interface Insight {
  kind: InsightKind;
  currency: string;
  categoryId?: string;
  merchant?: string;
  entryId?: string;
  /** Amount this period (or the single purchase, or the repeats' total). */
  currentMinor: number;
  previousMinor?: number;
  /** Change as a fraction of the earlier amount (0.25 = 25% more); null when it started from zero. */
  change?: number | null;
  count?: number;
  months?: number;
}

export interface InsightsResult {
  insights: Insight[];
  /** Days of this month used for the comparison. */
  elapsedDays: number;
  /** True when the month is too young to compare. */
  tooEarly: boolean;
}

export const MIN_DAYS_FOR_COMPARISON = 7;
const CHANGE_MIN = 0.2;
const MATERIAL_SHARE = 0.05;

interface Spend { entryId: string; date: ISODate; amountMinor: number; merchant: string }

/**
 * Purchase insights use the amount actually kept after linked refunds.
 * A refund in the same configured reporting month reduces that month's purchase insight;
 * a later-month refund is not retroactively applied to the earlier month's
 * purchase. Monthly category comparisons already use refund-date net totals.
 */
function expenseEntries(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, currency: string, asOf: ISODate, prefs: PeriodPrefs): Spend[] {
  const expenseCats = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const lines = linesByEntry(state.postings);
  const entries = new Map(state.entries.map((e) => [e.id, e]));
  const refunds = new Map<string, number>();
  for (const e of state.entries) {
    if (e.kind !== 'refund' || !e.refundOfId || !isCounted(e) || e.date > asOf) continue;
    const purchase = entries.get(e.refundOfId);
    if (!purchase || purchase.kind !== 'expense' || !isCounted(purchase)) continue;
    // Respect the user's configured month start.
    if (periodContaining('month', e.date, prefs).start !== periodContaining('month', purchase.date, prefs).start) continue;
    const refunded = (lines.get(e.id) ?? []).reduce((total, l) =>
      total + (l.ledgerKind === 'category' && l.currencyCode === currency && expenseCats.has(l.ledgerId) && l.amountMinor < 0 ? -l.amountMinor : 0), 0);
    if (refunded) refunds.set(purchase.id, (refunds.get(purchase.id) ?? 0) + refunded);
  }
  const out: Spend[] = [];
  for (const e of state.entries) {
    if (e.kind !== 'expense' || !isCounted(e)) continue;
    let amount = 0;
    for (const l of lines.get(e.id) ?? []) if (l.ledgerKind === 'category' && l.currencyCode === currency && expenseCats.has(l.ledgerId) && l.amountMinor > 0) amount += l.amountMinor;
    const net = Math.max(amount - (refunds.get(e.id) ?? 0), 0);
    if (net > 0) out.push({ entryId: e.id, date: e.date, amountMinor: net, merchant: (e.merchant ?? '').trim() });
  }
  return out;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) : 0;
};

export function spendingInsights(
  state: Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>, budgets: readonly Budget[], today: ISODate, currency: string, prefs: PeriodPrefs,
): InsightsResult {
  const month = periodContaining('month', today, prefs);
  const elapsedDays = diffDays(month.start, today) + 1;
  const insights: Insight[] = [];
  const tooEarly = elapsedDays < MIN_DAYS_FOR_COMPARISON;

  if (!tooEarly) {
    const so_far = customPeriod(month.start, today);
    const prev = shiftPeriod(month, -1, prefs);
    const prevSame = customPeriod(prev.start, addDays(prev.start, Math.min(elapsedDays, diffDays(prev.start, prev.end) + 1) - 1));
    const now = spendingByCategory(state, so_far, currency);
    const before = spendingByCategory(state, prevSame, currency);
    const prevTotal = [...before.values()].filter((v) => v > 0).reduce((s, v) => s + v, 0);
    const material = prevTotal * MATERIAL_SHARE;
    for (const id of new Set([...now.keys(), ...before.keys()])) {
      const cur = now.get(id) ?? 0, old = before.get(id) ?? 0;
      const diff = cur - old;
      if (Math.abs(diff) < material || Math.abs(diff) === 0) continue;
      if (old > 0 && Math.abs(diff) / old < CHANGE_MIN) continue;
      if (old <= 0 && diff <= 0) continue;
      insights.push({ kind: diff > 0 ? 'increase' : 'decrease', currency, categoryId: id, currentMinor: cur, previousMinor: old, change: old > 0 ? diff / old : null });
    }

    // Three falls in a row, using complete months only.
    const complete = lastMonths(5, today, prefs).slice(0, 4);
    const series = complete.map((p) => spendingByCategory(state, p, currency));
    for (const id of new Set(series.flatMap((m) => [...m.keys()]))) {
      const v = series.map((m) => m.get(id) ?? 0);
      if (v[0]! > v[1]! && v[1]! > v[2]! && v[2]! > v[3]! && v[3]! >= 0) insights.push({ kind: 'streak_down', currency, categoryId: id, currentMinor: v[3]!, previousMinor: v[0]!, months: 3 });
    }
  }

  const all = expenseEntries(state, currency, today, prefs);
  const monthSpend = all.filter((s) => s.date >= month.start && s.date <= today);
  const monthTotal = monthSpend.reduce((s, x) => s + x.amountMinor, 0);
  if (monthSpend.length >= 3) {
    const biggest = monthSpend.reduce((a, b) => (b.amountMinor > a.amountMinor ? b : a));
    if (biggest.amountMinor >= monthTotal * 0.25) insights.push({ kind: 'large_expense', currency, entryId: biggest.entryId, merchant: biggest.merchant || undefined, currentMinor: biggest.amountMinor, change: monthTotal > 0 ? biggest.amountMinor / monthTotal : null });
  }

  // Many small purchases at the same place in the last 30 days.
  const since30 = addDays(today, -29), since90 = addDays(today, -89);
  const typical = median(all.filter((s) => s.date >= since90 && s.date <= today).map((s) => s.amountMinor));
  if (typical > 0) {
    const groups = new Map<string, { name: string; n: number; total: number }>();
    for (const s of all) {
      if (s.date < since30 || s.date > today || !s.merchant || s.amountMinor > typical * 0.5) continue;
      const k = s.merchant.toLowerCase();
      const g = groups.get(k) ?? { name: s.merchant, n: 0, total: 0 };
      g.n += 1; g.total += s.amountMinor;
      groups.set(k, g);
    }
    for (const g of groups.values()) if (g.n >= 5) insights.push({ kind: 'small_repeats', currency, merchant: g.name, count: g.n, currentMinor: g.total });
  }

  // Monthly category budgets over their limit three complete months running.
  for (const b of budgets) {
    if (b.period !== 'monthly' || b.currencyCode !== currency || !b.categoryId) continue;
    const past = budgetHistory(b, state, today, prefs, 4).slice(1);
    if (past.length === 3 && past.every((p) => p.status === 'over')) insights.push({ kind: 'over_budget_streak', currency, categoryId: b.categoryId, currentMinor: past[0]!.spentMinor, previousMinor: past[0]!.amountMinor, months: 3 });
  }

  const rank: Record<InsightKind, number> = { over_budget_streak: 0, increase: 1, large_expense: 2, small_repeats: 3, decrease: 4, streak_down: 5 };
  insights.sort((a, b) => rank[a.kind] - rank[b.kind] || Math.abs((b.currentMinor - (b.previousMinor ?? 0))) - Math.abs((a.currentMinor - (a.previousMinor ?? 0))));
  return { insights, elapsedDays, tooEarly };
}

export interface DescribeCtx { money: (minor: number, currency: string) => string; categoryName: (id: string) => string }

export function describeInsight(i: Insight, c: DescribeCtx): string {
  const cat = i.categoryId ? c.categoryName(i.categoryId) : '';
  const pct = i.change != null ? `${Math.round(Math.abs(i.change) * 100)}%` : '';
  switch (i.kind) {
    case 'increase': return i.change == null ? `You’ve spent ${c.money(i.currentMinor, i.currency)} on ${cat} so far this month, and nothing in the same days last month.` : `You’ve spent ${pct} more on ${cat} than in the same days last month (${c.money(i.currentMinor, i.currency)} vs ${c.money(i.previousMinor ?? 0, i.currency)}).`;
    case 'decrease': return `You’ve spent ${pct} less on ${cat} than in the same days last month (${c.money(i.currentMinor, i.currency)} vs ${c.money(i.previousMinor ?? 0, i.currency)}).`;
    case 'streak_down': return `${cat} spending has fallen three months in a row, from ${c.money(i.previousMinor ?? 0, i.currency)} to ${c.money(i.currentMinor, i.currency)}.`;
    case 'large_expense': return `${i.merchant ? `A ${c.money(i.currentMinor, i.currency)} purchase at ${i.merchant}` : `One ${c.money(i.currentMinor, i.currency)} purchase`} is ${Math.round((i.change ?? 0) * 100)}% of this month’s purchase total after linked refunds.`;
    case 'small_repeats': return `${i.count} small purchases at ${i.merchant} in the last 30 days add up to ${c.money(i.currentMinor, i.currency)}. Worth a look.`;
    case 'over_budget_streak': return `${cat} has gone over its budget three months in a row (last month ${c.money(i.currentMinor, i.currency)} against ${c.money(i.previousMinor ?? 0, i.currency)}).`;
  }
}
