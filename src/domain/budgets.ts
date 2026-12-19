import { addMonths, customPeriod, diffDays, isISODate, periodContaining, shiftPeriod, type ISODate, type Period, type PeriodPrefs } from './dates';
import { entriesById, isCounted, linesByEntry } from './journal';
import { isMinor, isSupportedCurrency } from './money';
import { periodSummary } from './reports';
import { occurrencesThrough } from './recurring';
import type { Budget, BudgetPeriod, Category, LedgerState, RecurringRule } from './types';

/**
 * Budgets are read against the journal, never written into it.
 * "Spent" is exactly what the reports call spending:
 * - debits to spending categories (card purchases, interest and fees included),
 * - minus refunds, which credit the category they reduce, in the refund's period,
 * - split purchases count in each part's own category,
 * - transfers, card and loan payments, opening balances and adjustments never
 *   touch a spending category, so they can't count,
 * - only posted entries count; pending, voided and deleted ones don't.
 * No carryover: each period starts fresh.
 */

export type BudgetStatus = 'ok' | 'near' | 'over';

/** "Near the limit" from 80% of the budget. */
export const NEAR_LIMIT = 0.8;

type ReportState = Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>;

/** The period a budget covers on a date (its month, or its fixed custom dates). */
export function budgetPeriod(b: Budget, date: ISODate, prefs: PeriodPrefs): Period {
  if (b.period === 'custom' && b.startDate && b.endDate) return customPeriod(b.startDate, b.endDate);
  return periodContaining('month', date, prefs);
}

/** The amount in force for a period, or null when the budget didn't exist yet. */
export function budgetAmountFor(b: Budget, period: Period): number | null {
  let best: { effectiveFrom: ISODate; amountMinor: number } | null = null;
  for (const a of b.amounts) {
    if (a.effectiveFrom <= period.start && (!best || a.effectiveFrom >= best.effectiveFrom)) best = a;
  }
  return best ? best.amountMinor : null;
}

/** Net spending per category in a period (refunds already subtracted). */
export function spendingByCategory(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, period: Period, currency: string): Map<string, number> {
  const expense = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const entries = entriesById(state.entries);
  const out = new Map<string, number>();
  for (const l of state.postings) {
    if (l.ledgerKind !== 'category' || l.currencyCode !== currency || !expense.has(l.ledgerId)) continue;
    const e = entries.get(l.entryId);
    if (!e || !isCounted(e) || e.date < period.start || e.date > period.end) continue;
    out.set(l.ledgerId, (out.get(l.ledgerId) ?? 0) + l.amountMinor);
  }
  return out;
}

export interface BudgetProgress {
  budget: Budget;
  period: Period;
  amountMinor: number;
  /** Net spending in the period; can be negative when refunds exceed purchases. */
  spentMinor: number;
  /** amount - spent; negative when over. */
  remainingMinor: number;
  /** Share used, 0 when nothing (net) was spent. */
  ratio: number;
  status: BudgetStatus;
}

export function statusFor(spentMinor: number, amountMinor: number): BudgetStatus {
  if (spentMinor > amountMinor) return 'over';
  if (spentMinor >= amountMinor * NEAR_LIMIT) return 'near';
  return 'ok';
}

/** Spending a budget counts in a period. Pass `byCategory` to reuse one scan for many budgets. */
function budgetSpent(b: Budget, state: ReportState, period: Period, byCategory?: Map<string, number>): number {
  if (b.categoryId === null) return periodSummary(state, period, b.currencyCode).spending;
  const map = byCategory ?? spendingByCategory(state, period, b.currencyCode);
  return map.get(b.categoryId) ?? 0;
}

export function budgetProgress(b: Budget, state: ReportState, period: Period, byCategory?: Map<string, number>): BudgetProgress | null {
  const amountMinor = budgetAmountFor(b, period);
  if (amountMinor === null) return null;
  const spentMinor = budgetSpent(b, state, period, byCategory);
  return {
    budget: b, period, amountMinor, spentMinor,
    remainingMinor: amountMinor - spentMinor,
    ratio: amountMinor > 0 ? Math.max(spentMinor, 0) / amountMinor : 0,
    status: statusFor(spentMinor, amountMinor),
  };
}

/** Up to `count` periods ending with the one containing `date`, newest first; periods before the budget existed are skipped. */
export function budgetHistory(b: Budget, state: ReportState, date: ISODate, prefs: PeriodPrefs, count = 6): BudgetProgress[] {
  if (b.period === 'custom') {
    const p = budgetProgress(b, state, budgetPeriod(b, date, prefs));
    return p ? [p] : [];
  }
  const out: BudgetProgress[] = [];
  let period = budgetPeriod(b, date, prefs);
  for (let i = 0; i < count; i++) {
    const p = budgetProgress(b, state, period);
    if (!p) break;
    out.push(p);
    period = shiftPeriod(period, -1, prefs);
  }
  return out;
}

/** Days left in a period counting today, 0 once it has ended. */
export function daysLeft(period: Period, today: ISODate): number {
  if (today > period.end) return 0;
  if (today < period.start) return diffDays(period.start, period.end) + 1;
  return diffDays(today, period.end) + 1;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export interface BudgetInput {
  categoryId: string | null;
  currencyCode: string;
  period: BudgetPeriod;
  amountMinor: number;
  startDate?: ISODate | null;
  endDate?: ISODate | null;
  notes?: string | null;
}

export function validateBudget(input: BudgetInput, ctx: { categories: readonly Category[]; budgets: readonly Budget[] }, editingId?: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!isMinor(input.amountMinor) || input.amountMinor <= 0) e.amountMinor = 'Enter a budget above zero.';
  if (!isSupportedCurrency(input.currencyCode)) e.currencyCode = 'Choose a supported currency.';
  if (input.categoryId !== null) {
    const c = ctx.categories.find((x) => x.id === input.categoryId);
    if (!c || c.type !== 'expense') e.categoryId = 'Choose a spending category.';
  }
  if (input.period !== 'monthly' && input.period !== 'custom') e.period = 'Choose monthly or custom dates.';
  if (input.period === 'custom') {
    if (!input.startDate || !isISODate(input.startDate)) e.startDate = 'Choose the first day.';
    if (!input.endDate || !isISODate(input.endDate)) e.endDate = 'Choose the last day.';
    else if (input.startDate && isISODate(input.startDate) && input.endDate < input.startDate) e.endDate = 'The last day comes after the first.';
  }
  if (input.notes && input.notes.trim().length > 200) e.notes = 'Keep notes under 200 characters.';
  if (input.period === 'monthly') {
    const clash = ctx.budgets.find((b) => b.id !== editingId && b.period === 'monthly' && b.categoryId === input.categoryId && b.currencyCode === input.currencyCode);
    if (clash) e.categoryId = input.categoryId === null ? 'You already have a monthly budget for all spending.' : 'This category already has a monthly budget. Edit that one instead.';
  }
  return e;
}

/**
 * New amount history when a monthly budget's amount changes "from this
 * period on": earlier periods keep what applied to them.
 */
export function withAmountFrom(amounts: readonly { effectiveFrom: ISODate; amountMinor: number }[], from: ISODate, amountMinor: number) {
  return [...amounts.filter((a) => a.effectiveFrom < from), { effectiveFrom: from, amountMinor }].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
}

/* ------------------------------------------------------------------ */
/* Projection                                                          */
/* ------------------------------------------------------------------ */

export interface BudgetProjection {
  /** Where the period is expected to end: bills already paid and still to come, one-off purchases as they were, and everyday spending at its own pace. An estimate, not a promise. */
  projectedMinor: number;
  willExceed: boolean;
  /** How much over the limit the projection ends up; 0 when it doesn't. */
  exceedByMinor: number;
  /** The parts, so the screen can say what the estimate is made of. They add up to `projectedMinor`. */
  parts: {
    /** Recurring bills confirmed so far plus the ones still due in the period. Counted once each, not extrapolated. */
    billsMinor: number;
    /** Large single purchases so far, counted as they were. */
    oneOffMinor: number;
    /** Everyday spending so far, and what that pace adds up to over the whole period. */
    everydaySoFarMinor: number;
    everydayProjectedMinor: number;
  };
}

/** A single purchase this share of the budget (or more) is treated as a one-off, not as a pace. */
const ONE_OFF_SHARE = 0.3;

export interface ProjectionContext {
  state: ReportState;
  recurring: readonly RecurringRule[];
}

const normalized = (s?: string | null) => s?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';

// Only unambiguous, single-category charges can stand in for a scheduled
// occurrence. Matching is local to the forecast and never confirms a rule.
export function manualBills(state: ReportState, currency: string, start: ISODate, today: ISODate, fromRule: Set<string>) {
  const lines = linesByEntry(state.postings);
  type Charge = { id: string; date: ISODate; amount: number };
  const groups = new Map<string, Map<string, Charge[]>>();
  const since = addMonths(start, -2).slice(0, 7);
  const key = (account: string, category: string, merchant: string) => JSON.stringify([account, category, merchant]);
  for (const e of state.entries) {
    // A bill typed without a merchant is grouped by its description.
    const merchant = normalized(e.merchant) || normalized(e.description);
    if (!merchant || e.kind !== 'expense' || !isCounted(e) || e.date > today || e.date.slice(0, 7) < since) continue;
    const postings = lines.get(e.id) ?? [];
    const account = postings.find(l => l.ledgerKind === 'account');
    const category = postings.find(l => l.ledgerKind === 'category');
    if (postings.length !== 2 || !account || !category || category.currencyCode !== currency || category.amountMinor <= 0) continue;
    const k = key(account.ledgerId, category.ledgerId, merchant);
    const months = groups.get(k) ?? new Map<string, Charge[]>();
    const month = e.date.slice(0, 7);
    const charges = months.get(month) ?? [];
    charges.push({ id: e.id, date: e.date, amount: category.amountMinor });
    months.set(month, charges);
    groups.set(k, months);
  }
  const ids = new Set<string>();
  for (const months of groups.values()) {
    const single = (month: string) => {
      const charges = months.get(month);
      return charges?.length === 1 ? charges[0] : undefined;
    };
    for (const month of months.keys()) {
      const current = single(month);
      if (!current || current.date < start) continue;
      const previous = single(addMonths(current.date, -1).slice(0, 7));
      const oldest = single(addMonths(current.date, -2).slice(0, 7));
      // A bill's amount can vary (power, water, phone): within double of the smallest counts as the same bill.
      if (!previous || !oldest || Math.max(current.amount, previous.amount, oldest.amount) > 2 * Math.min(current.amount, previous.amount, oldest.amount)) continue;
      if ([diffDays(oldest.date, previous.date), diffDays(previous.date, current.date)].every(gap => gap >= 25 && gap <= 35)) {
        for (const charge of [current, previous, oldest]) ids.add(charge.id);
      }
    }
  }
  function match(r: RecurringRule, date: ISODate) {
    const merchant = normalized(r.merchant) || normalized(r.name);
    const candidates = groups.get(key(r.accountId, r.categoryId ?? '', merchant))?.get(date.slice(0, 7))
      ?.filter(c => c.date === date && c.amount === r.amountMinor && !fromRule.has(c.id));
    return candidates?.length === 1 ? candidates[0]?.id : undefined;
  }
  return { ids, match };
}

/**
 * Where a period will probably end. Spending is split first, because only
 * everyday spending repeats day after day:
 * - bills: entries confirmed from a recurring rule, plus unconfirmed dates of
 *   expense rules still due inside the period. Each counts once.
 * - one-offs: a single other purchase of 30% of the budget or more.
 * - everyday: everything else (refunds reduce it); its daily pace so far is
 *   carried over the whole period.
 * Returns null when it would mislead: the period hasn't started or has ended,
 * nothing net was spent or is due, or fewer than 5 days (and under 15% of the
 * period) have passed while everyday spending is what would be extrapolated.
 * Manual bills require an exact scheduled match or three monthly charges.
 */
export function projectBudget(p: BudgetProgress, today: ISODate, ctx: ProjectionContext): BudgetProjection | null {
  if (today < p.period.start || today > p.period.end) return null;
  const { state, recurring } = ctx;
  const b = p.budget;
  const expense = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const matches = (categoryId: string | null | undefined) => (b.categoryId === null ? !!categoryId && expense.has(categoryId) : categoryId === b.categoryId);

  // Entries that came from a recurring rule.
  const fromRule = new Set<string>();
  for (const r of recurring) for (const h of r.handled) if (h.entryId) fromRule.add(h.entryId);

  const entries = entriesById(state.entries);
  const net = new Map<string, number>();
  for (const l of state.postings) {
    if (l.ledgerKind !== 'category' || l.currencyCode !== b.currencyCode || !expense.has(l.ledgerId) || !matches(l.ledgerId)) continue;
    const e = entries.get(l.entryId);
    if (!e || !isCounted(e) || e.date < p.period.start || e.date > p.period.end) continue;
    net.set(l.entryId, (net.get(l.entryId) ?? 0) + l.amountMinor);
  }
  const manual = manualBills(state, b.currencyCode, p.period.start, today, fromRule);
  const matched = new Set<string>();
  // Bills still due in the period that haven't been confirmed or skipped.
  const accountCurrency = new Map(state.accounts.map((a) => [a.id, a.currencyCode]));
  let billsDue = 0;
  for (const r of recurring) {
    if (r.isPaused || r.kind !== 'expense' || !matches(r.categoryId) || accountCurrency.get(r.accountId) !== b.currencyCode) continue;
    const handled = new Set(r.handled.map((h) => h.date));
    for (const d of occurrencesThrough(r, p.period.end)) {
      if (d < p.period.start || handled.has(d)) continue;
      const id = manual.match(r, d);
      if (id && !matched.has(id)) matched.add(id);
      else billsDue += r.amountMinor;
    }
  }

  let billsSoFar = 0, oneOff = 0, everyday = 0;
  for (const [id, amount] of net) {
    const e = entries.get(id);
    const source = e?.refundOfId && net.has(e.refundOfId) ? e.refundOfId : id;
    if (fromRule.has(source) || matched.has(source) || manual.ids.has(source)) billsSoFar += amount;
    else if ((net.get(source) ?? 0) >= p.amountMinor * ONE_OFF_SHARE || (e && e.date > today)) oneOff += amount;
    else everyday += amount;
  }
  const bills = billsSoFar + billsDue;
  const everydaySoFar = Math.max(everyday, 0);
  if (bills + oneOff + everydaySoFar <= 0) return null;
  const total = diffDays(p.period.start, p.period.end) + 1;
  const elapsed = diffDays(p.period.start, today) + 1;
  if (everydaySoFar > 0 && elapsed < 5 && elapsed / total < 0.15) return null;
  const everydayProjected = Math.round((everydaySoFar / elapsed) * total);
  const projectedMinor = bills + oneOff + everydayProjected;
  const exceedByMinor = Math.max(projectedMinor - p.amountMinor, 0);
  return { projectedMinor, willExceed: exceedByMinor > 0, exceedByMinor, parts: { billsMinor: bills, oneOffMinor: oneOff, everydaySoFarMinor: everydaySoFar, everydayProjectedMinor: everydayProjected } };
}

/* ------------------------------------------------------------------ */
/* Month totals                                                        */
/* ------------------------------------------------------------------ */

export interface BudgetTotals {
  currency: string;
  amountMinor: number;
  spentMinor: number;
  remainingMinor: number;
  /** What can be spent each remaining day to land on budget, rounded down. Null when nothing is left. */
  perDayMinor: number | null;
  daysLeft: number;
  /** Share of the period gone by, today included: where spending would be if spread evenly. */
  elapsedShare: number;
  /** True when an all-spending budget sets the total; otherwise it is the sum of category budgets. */
  overall: boolean;
}

/**
 * One figure for the month's budgets in a currency: the all-spending budget
 * when there is one, otherwise the category budgets added up. Monthly budgets only.
 */
export function budgetTotals(rows: readonly BudgetProgress[], currency: string, today: ISODate): BudgetTotals | null {
  const monthly = rows.filter((r) => r.budget.period === 'monthly' && r.budget.currencyCode === currency);
  const overallRow = monthly.find((r) => !r.budget.categoryId);
  const use = overallRow ? [overallRow] : monthly;
  const first = use[0];
  if (!first) return null;
  const amountMinor = use.reduce((s, r) => s + r.amountMinor, 0);
  const spentMinor = use.reduce((s, r) => s + r.spentMinor, 0);
  const remainingMinor = amountMinor - spentMinor;
  const left = daysLeft(first.period, today);
  return {
    currency, amountMinor, spentMinor, remainingMinor, daysLeft: left,
    perDayMinor: remainingMinor > 0 && left > 0 ? Math.floor(remainingMinor / left) : null,
    elapsedShare: elapsedShare(first.period, today),
    overall: !!overallRow,
  };
}

/**
 * Spending this month in categories with no budget of their own, largest
 * first. Null when an all-spending budget already covers everything.
 */
export function unbudgetedSpending(byCategory: ReadonlyMap<string, number>, budgets: readonly Budget[], currency: string): { totalMinor: number; categories: { categoryId: string; amountMinor: number }[] } | null {
  const mine = budgets.filter((b) => b.currencyCode === currency && b.period === 'monthly');
  if (!mine.length || mine.some((b) => !b.categoryId)) return null;
  const covered = new Set(mine.map((b) => b.categoryId));
  const categories = [...byCategory].filter(([id, amount]) => !covered.has(id) && amount > 0)
    .map(([categoryId, amountMinor]) => ({ categoryId, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const totalMinor = categories.reduce((s, c) => s + c.amountMinor, 0);
  return totalMinor > 0 ? { totalMinor, categories } : null;
}

/** Share of a period gone by, today included: where spending sits if spread evenly. */
export function elapsedShare(period: Period, today: ISODate): number {
  const total = diffDays(period.start, period.end) + 1;
  return total > 0 ? Math.min(total, Math.max(0, total - daysLeft(period, today))) / total : 0;
}
