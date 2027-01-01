import { addMinor } from './money';
import { addDays, dayOfWeek, diffDays, inPeriod, lastMonths, type ISODate, type Period, type PeriodPrefs } from './dates';
import { expenseCharges, type Charge } from './purchases';
import { cashFlowSeries, periodSummary, wholePeriods, type CategoryAmount, type PeriodSummary, type ReportState } from './reports';
import type { LedgerState } from './types';

// The daily average uses reported spending. Purchase records use the purchase
// date and deduct linked refunds from the original charge.

type Books = Pick<LedgerState, 'categories' | 'entries' | 'postings'>;

const round = (n: number) => Math.round(n);

/** Where income went: what was kept, the largest categories, and the rest. */
export interface MoneyFlow { incomeMinor: number; /** The whole chart: income, or spending when that was more. */ totalMinor: number; /** Spent beyond the income. */ overMinor: number; keptMinor: number; /** Kept out of every 100 that came in, rounded to a whole number. */ keptPerHundred: number; parts: { categoryId: string | null; amountMinor: number }[] }

/**
 * Splits a period's income into money kept and spending by category, or its
 * spending by category when that was more than the income. Not for periods where
 * a category shows a net refund: the shares wouldn't add up.
 */
export function moneyFlow(summary: PeriodSummary, spending: readonly CategoryAmount[], top = 4): MoneyFlow | null {
  if (summary.income < 0 || summary.spending < 0 || !(summary.income || summary.spending)) return null;
  if (spending.some((c) => c.amountMinor < 0)) return null;
  const rows = spending.filter((c) => c.amountMinor > 0);
  const shown = rows.slice(0, rows.length > top + 1 ? top : top + 1);
  const rest = rows.slice(shown.length).reduce((s, c) => addMinor(s, c.amountMinor), 0);
  const parts: MoneyFlow['parts'] = shown.map((c) => ({ categoryId: c.categoryId, amountMinor: c.amountMinor }));
  if (rest > 0) parts.push({ categoryId: null, amountMinor: rest });
  const keptMinor = Math.max(0, summary.income - summary.spending);
  const overMinor = Math.max(0, summary.spending - summary.income);
  return { incomeMinor: summary.income, totalMinor: summary.income + overMinor, overMinor, keptMinor, keptPerHundred: summary.income ? Math.round((keptMinor * 100) / summary.income) : 0, parts };
}

export interface WeekdayPattern {
  /** Average spending per weekday, Sunday first. */
  averages: number[];
  /** The weekday with the highest average. */
  top: number;
  /** Average across the other six days. */
  othersMinor: number;
  weeks: number;
  /** Purchases left out as one-offs: each over a quarter of the window's spending. */
  leftOut: number;
}

/** A single purchase above this share of the window is a bill or one-off, not a habit. */
const ONE_OFF_WINDOW_SHARE = 0.25;

/**
 * Average spending by day of the week over the last `weeks` weeks ending today.
 * Null until there are that many weeks of purchases, or when nothing was spent.
 */
export function weekdayPattern(state: Books, currency: string, today: ISODate, weeks = 8): WeekdayPattern | null {
  const charges = expenseCharges(state, currency, today);
  const start = addDays(today, -(weeks * 7) + 1);
  const first = charges.reduce<ISODate | null>((min, c) => (min === null || c.date < min ? c.date : min), null);
  if (!first || first > start) return null;
  const inWindow = charges.filter((c) => c.date >= start && c.netMinor > 0);
  const windowTotal = inWindow.reduce((s, c) => addMinor(s, c.netMinor), 0);
  const habits = inWindow.filter((c) => c.netMinor <= windowTotal * ONE_OFF_WINDOW_SHARE);
  const sums = [0, 0, 0, 0, 0, 0, 0];
  for (const c of habits) {
    const index = dayOfWeek(c.date);
    sums[index] = addMinor(sums[index]!, c.netMinor);
  }
  if (sums.every((s) => s <= 0)) return null;
  const averages = sums.map((s) => round(s / weeks));
  const top = averages.indexOf(Math.max(...averages));
  const othersMinor = round((sums.reduce((a, b) => a + b, 0) - sums[top]!) / (weeks * 6));
  return { averages, top, othersMinor, weeks, leftOut: inWindow.length - habits.length };
}

export interface Regular { merchant: string; count: number; totalMinor: number; averageMinor: number }

/** Merchants visited at least twice in the period, most visits first. */
export function regulars(state: Books, currency: string, period: Period, limit = 4): Regular[] {
  const by = new Map<string, { merchant: string; count: number; totalMinor: number }>();
  for (const c of expenseCharges(state, currency, period.end)) {
    if (!c.merchant || !inPeriod(c.date, period)) continue;
    const key = c.merchant.toLocaleLowerCase();
    const row = by.get(key) ?? { merchant: c.merchant, count: 0, totalMinor: 0 };
    row.count += 1;
    row.totalMinor = addMinor(row.totalMinor, c.netMinor);
    by.set(key, row);
  }
  return [...by.values()].filter((r) => r.count >= 2)
    .sort((a, b) => b.count - a.count || b.totalMinor - a.totalMinor || a.merchant.localeCompare(b.merchant))
    .slice(0, limit)
    .map((r) => ({ ...r, averageMinor: round(r.totalMinor / r.count) }));
}

export interface PeriodRecords {
  /** Finished days: the period's days before today. Today is still going, so it isn't one yet. */
  days: number;
  /** The biggest day, today's spending so far included. */
  biggestDay: { date: ISODate; amountMinor: number } | null;
  /** Average over finished days. Null before the first one ends. */
  averageDayMinor: number | null;
  /** Finished days with no spending. */
  noSpendDays: ISODate[];
  largest: Charge | null;
}

/**
 * Day-level records for a period through `today`. Spending counts up to today, so today can be the
 * biggest day or hold the largest purchase. Day counts (average, no-spend days) use only finished
 * days: a day with nothing spent yet isn't a no-spend day until it's over.
 */
export function periodRecords(state: ReportState, currency: string, period: Period, today: ISODate): PeriodRecords {
  const through = period.end > today ? { ...period, end: today } : period;
  const daily = new Map<ISODate, number>();
  let largest: Charge | null = null;
  for (const c of expenseCharges(state, currency, through.end)) {
    if (!inPeriod(c.date, through) || c.netMinor <= 0) continue;
    daily.set(c.date, addMinor(daily.get(c.date) ?? 0, c.netMinor));
    if (!largest || c.netMinor > largest.netMinor) largest = c;
  }
  let biggestDay: PeriodRecords['biggestDay'] = null;
  let days = 0;
  const noSpendDays: ISODate[] = [];
  for (let d = through.start; d <= through.end; d = addDays(d, 1)) {
    const amount = daily.get(d) ?? 0;
    if (amount && (!biggestDay || amount > biggestDay.amountMinor)) biggestDay = { date: d, amountMinor: amount };
    if (d >= today) continue;
    days++;
    if (!amount) noSpendDays.push(d);
  }
  const averageDayMinor = days === 0 ? null : round(
    periodSummary(state, { ...period, end: addDays(period.start, days - 1) }, currency).spending / days,
  );
  return { days, biggestDay, averageDayMinor, noSpendDays, largest };
}

export interface SpendingPace {
  months: { period: Period; spending: number }[];
  /** Spending in the current month so far. */
  soFarMinor: number;
  /** Average spending by the same day in completed months with spending. Null with none. */
  typicalSoFarMinor: number | null;
  /** Average of completed months with spending. Null with none. */
  averageMinor: number | null;
}

/**
 * Net spending for the last 12 months, and this month so far against the same
 * number of days into earlier months. Comparing like days keeps rent and other
 * bills from being stretched across the month the way a daily pace would.
 */
export function spendingPace(state: ReportState, currency: string, today: ISODate, prefs: PeriodPrefs): SpendingPace {
  const periods = lastMonths(12, today, prefs);
  const current = periods[periods.length - 1]!;
  const cut = periods.map((p) => (p.end > today ? { ...p, end: today } : p));
  const series = cashFlowSeries(state, cut, currency);
  const months = series.map((s, i) => ({ period: periods[i]!, spending: s.spending }));
  const whole = new Set(wholePeriods(state, periods, currency));
  const done = months.slice(0, -1).filter((m) => m.spending > 0 && whole.has(m.period));
  const averageMinor = done.length ? round(done.reduce((s, m) => s + m.spending, 0) / done.length) : null;
  const elapsed = diffDays(current.start, today);
  const early = cashFlowSeries(state, done.map((m) => {
    const end = addDays(m.period.start, elapsed);
    return { ...m.period, end: end > m.period.end ? m.period.end : end };
  }), currency);
  const typicalSoFarMinor = early.length ? round(early.reduce((s, p) => s + p.spending, 0) / early.length) : null;
  return { months, soFarMinor: months[months.length - 1]!.spending, typicalSoFarMinor, averageMinor };
}

export interface SpendingByDay {
  /** Days in this month; the x axis. */
  days: number;
  /** Spending so far by the end of each day of this month, through today. */
  current: number[];
  /** The same for last month, by its day of the month, cut to this month's length. Empty with no spending. */
  previous: number[];
}

/**
 * Running spending total for this month and last month, day by day, for the Home sparkline. Uses the same
 * net spending as the month total, so the line ends exactly at the figure shown beside it.
 */
export function spendingByDay(state: ReportState, currency: string, today: ISODate, prefs: PeriodPrefs): SpendingByDay {
  const [prev, current] = lastMonths(2, today, prefs) as [Period, Period];
  const days = diffDays(current.start, current.end) + 1;
  const prefixes = (p: Period, n: number) => Array.from({ length: n }, (_, i) => ({ ...p, end: addDays(p.start, i) }));
  const run = (p: Period, n: number) => cashFlowSeries(state, prefixes(p, n), currency).map((s) => s.spending);
  const elapsed = Math.min(diffDays(current.start, today) + 1, days);
  const previous = run(prev, Math.min(diffDays(prev.start, prev.end) + 1, days));
  return { days, current: run(current, elapsed), previous: previous.some((v) => v !== 0) ? previous : [] };
}
