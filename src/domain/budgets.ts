import { addDays, customPeriod, diffDays, isISODate, periodContaining, shiftPeriod, type ISODate, type Period, type PeriodPrefs } from './dates';
import { throughToday } from './analytics';
import { entriesById, isCounted, linesByEntry } from './journal';
import { addMinor, sumMinor, isMinor, isSupportedCurrency } from './money';

import { occurrencesBetween } from './recurring';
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
  if (b.period === 'custom' && b.startDate && b.endDate && b.rules?.repeat) {
    const days = diffDays(b.startDate, b.endDate) + 1;
    const offset = Math.max(0, Math.floor(diffDays(b.startDate, date) / days)) * days;
    return customPeriod(addDays(b.startDate, offset), addDays(b.endDate, offset));
  }
  if (b.period === 'custom' && b.startDate && b.endDate) return customPeriod(b.startDate, b.endDate);
  return periodContaining('month', date, prefs);
}

// A cache belongs to one ledger snapshot. Never share it across edits or restores.
export function spendingLookup(state: ReportState) {
  const cache = new Map<string, Map<string, number>>();
  return (period: Period, currency: string) => {
    const key = [currency, period.start, period.end].join(':');
    let amounts = cache.get(key);
    if (!amounts) {
      amounts = spendingByCategory({ ...state, entries: state.entries.filter(e => !e.excludeBudget) }, period, currency);
      cache.set(key, amounts);
    }
    return amounts;
  };
}

/**
 * Every budget's progress as of today. Spent stops at today, the same as Home and Analytics; entries dated
 * later in the period are kept apart as `laterMinor`, so they can be held back without being called spent.
 */
export function budgetRows(budgets: readonly Budget[], state: ReportState, today: ISODate, prefs: PeriodPrefs, lookup = spendingLookup(state)) {
  const monthlySpending = new Map<string, Map<string, number>>();
  const rows: BudgetProgress[] = [];
  for (const b of budgets) {
    const period = budgetPeriod(b, today, prefs);
    const amounts = lookup(throughToday(period, today), b.currencyCode);
    // Keep the full period for the limit and projection, but stop actuals at today.
    const p = budgetProgress(b, state, period, b.rules ? undefined : amounts, today);
    if (!p) continue;
    if (period.end > today) p.laterMinor = addMinor(budgetSpent(b, state, period, b.rules ? undefined : lookup(period, b.currencyCode)), -p.spentMinor);
    if (b.period === 'monthly') monthlySpending.set(b.currencyCode, amounts);
    rows.push(p);
  }
  rows.sort((a, b) => b.ratio - a.ratio);
  return { rows, monthlySpending };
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
    if (!e || e.kind === 'opening' || !isCounted(e) || e.date < period.start || e.date > period.end) continue;
    out.set(l.ledgerId, addMinor(out.get(l.ledgerId) ?? 0, l.amountMinor));
  }
  return out;
}

export interface BudgetProgress {
  parentId?: string;
  budget: Budget;
  period: Period;
  amountMinor: number;
  /** Net spending in the period; can be negative when refunds exceed purchases. */
  spentMinor: number;
  /** Net spending recorded for later in the period (dated after today): still to come, not spent. */
  laterMinor: number;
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
function includesCategory(b: Budget, id: string, parent?: string | null) {
  const rules = b.rules;
  if (!rules?.categories.length) return !b.categoryId || b.categoryId === id || b.categoryId === parent;
  return (rules.categories.includes(id) || (!!parent && rules.categories.includes(parent))) !== rules.exclude;
}

function eligibleEntries(state: ReportState, b: Budget) {
  const rules = b.rules;
  const accounts = rules?.accounts.length ? new Set(state.postings.filter(l =>
    l.ledgerKind === 'account' && rules.accounts.includes(l.ledgerId)).map(l => l.entryId)) : null;
  return state.entries.filter(e => !e.excludeBudget && (!accounts || accounts.has(e.id))
    && (!rules?.manual || e.assignedBudget === b.id));
}

function budgetSpent(b: Budget, state: ReportState, period: Period, byCategory?: Map<string, number>): number {
  if (!byCategory || b.rules) byCategory = spendingByCategory({ ...state, entries: eligibleEntries(state, b) }, period, b.currencyCode);
  if (b.categoryId === null) {
    let total = 0;
    for (const [id, amount] of byCategory) if (includesCategory(b, id, state.categories.find(c=>c.id===id)?.parentCategoryId)) total = addMinor(total, amount);
    return total;
  }
  let total = byCategory.get(b.categoryId) ?? 0;
  for (const c of state.categories) if (c.parentCategoryId === b.categoryId) total = addMinor(total, byCategory.get(c.id) ?? 0);
  return total;
}

/** Daily net charges after applying the same account, category and assignment rules as the budget. */
export function budgetDays(state: ReportState, p: BudgetProgress, today: ISODate) {
  const b = p.budget;
  const entries = entriesById(eligibleEntries(state,b));
  const categories = new Map(state.categories.filter(c=>c.type==='expense').map(c=>[c.id,c]));
  const days = new Map<string,number>();
  for (const l of state.postings) {
    if (l.ledgerKind !== 'category' || l.currencyCode !== b.currencyCode) continue;
    const cat = categories.get(l.ledgerId);
    if (!cat || !(b.categoryId ? cat.id===b.categoryId || cat.parentCategoryId===b.categoryId : includesCategory(b,cat.id,cat.parentCategoryId))) continue;
    const e = entries.get(l.entryId);
    if (!e || !isCounted(e) || e.kind==='opening' || e.date>today || e.date<p.period.start || e.date>p.period.end) continue;
    days.set(e.date,addMinor(days.get(e.date) ?? 0, l.amountMinor));
  }
  return days;
}

export function budgetProgress(b: Budget, state: ReportState, period: Period, byCategory?: Map<string, number>, asOf?: ISODate): BudgetProgress | null {
  const amountMinor = budgetAmountFor(b, period);
  if (amountMinor === null) return null;
  const spentMinor = budgetSpent(b, state, asOf ? throughToday(period,asOf) : period, byCategory);
  return {
    parentId: state.categories.find(c=>c.id===b.categoryId)?.parentCategoryId ?? undefined,
    budget: b, period, amountMinor, spentMinor, laterMinor: 0,
    remainingMinor: addMinor(amountMinor, -spentMinor),
    ratio: amountMinor > 0 ? Math.max(spentMinor, 0) / amountMinor : 0,
    status: statusFor(spentMinor, amountMinor),
  };
}

/** Up to `count` periods ending with the one containing `date`, newest first; periods before the budget existed are skipped. */
export function budgetHistory(b: Budget, state: ReportState, date: ISODate, prefs: PeriodPrefs, count = 6, lookup = spendingLookup(state)): BudgetProgress[] {
  if (b.period === 'custom') {
    const p = budgetProgress(b, state, budgetPeriod(b, date, prefs));
    return p ? [p] : [];
  }
  const out: BudgetProgress[] = [];
  let period = budgetPeriod(b, date, prefs);
  for (let i = 0; i < count; i++) {
    if (budgetAmountFor(b, period) === null) break;
    const p = budgetProgress(b, state, period, b.rules ? undefined : lookup(period, b.currencyCode));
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
  rules?: Budget['rules'];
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
  const rules = input.rules;
  if (rules && (typeof rules.name !== 'string' || !rules.name.trim() || rules.name.length > 60 ||
    !Array.isArray(rules.accounts) || !rules.accounts.every(id => typeof id === 'string') ||
    !Array.isArray(rules.categories) || !rules.categories.every(id => ctx.categories.some(c => c.id === id && c.type === 'expense')) ||
    typeof rules.manual !== 'boolean' || typeof rules.exclude !== 'boolean' || input.categoryId !== null)) {
    e.categoryId = 'Give this budget a name and check its filters.';
  }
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
    const clash = ctx.budgets.find((b) => !rules && !b.rules && b.id !== editingId && b.period === 'monthly' && b.categoryId === input.categoryId && b.currencyCode === input.currencyCode);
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

// Each split goes into its own category. Overall projections still net by entry.
export function projectionContext(state: ReportState, recurring: readonly RecurringRule[]): ProjectionContext {
  const byCategory = new Map<string, LedgerState['postings']>();
  for (const line of state.postings) {
    if (line.ledgerKind !== 'category') continue;
    const lines = byCategory.get(line.ledgerId);
    if (lines) lines.push(line);
    else byCategory.set(line.ledgerId, [line]);
  }
  return { state, recurring, byCategory };
}

export interface ProjectionContext {
  byCategory?: ReadonlyMap<string, LedgerState['postings']>;
  state: ReportState;
  recurring: readonly RecurringRule[];
}


export function budgetBillsDue(p: BudgetProgress, { state, recurring }: ProjectionContext): number {
  const b = p.budget;
  const expense = new Set(state.categories.filter(c => c.type === 'expense').map(c => c.id));
  const matches = (id?: string | null) => b.categoryId === null ? !!id && expense.has(id) : !!id;
  // Bills still due in the period that haven't been confirmed or skipped.
  const accountCurrency = new Map(state.accounts.map((a) => [a.id, a.currencyCode]));
  let billsDue = 0;
  const entries = entriesById(state.entries);
  const linkedPending = new Set<string>();
  for (const r of recurring) {
    // A linked pending payment replaces the estimate but is absent from posted
    // spending. Use its actual date, accounts and splits, even on a paused rule.
    if (r.kind !== 'expense') continue;
    for (const h of r.handled) {
      if (h.outcome !== 'posted' || !h.entryId) continue;
      const entry = entries.get(h.entryId);
      if (entry?.status === 'pending' && !entry.deletedAt && entry.kind === 'expense'
        && entry.date >= p.period.start && entry.date <= p.period.end) linkedPending.add(entry.id);
    }
    if (b.rules?.manual || (b.rules?.accounts.length && !b.rules.accounts.includes(r.accountId)) ||
      !includesCategory(b, r.categoryId ?? '', state.categories.find(c=>c.id===r.categoryId)?.parentCategoryId) || r.isPaused || !matches(r.categoryId) || accountCurrency.get(r.accountId) !== b.currencyCode) continue;
    const handled = new Set(r.handled.map((h) => h.date));
    for (const d of occurrencesBetween(r, p.period.start, p.period.end)) {
      if (handled.has(d)) continue;
      billsDue = addMinor(billsDue, r.amountMinor);
    }
  }

  if (linkedPending.size) {
    const lines = linesByEntry(state.postings);
    for (const id of linkedPending) {
      const entry = entries.get(id)!;
      const postings = lines.get(id) ?? [];
      if (entry.excludeBudget || (b.rules?.manual && entry.assignedBudget !== b.id)) continue;
      const accounts = b.rules?.accounts;
      if (accounts?.length && !postings.some(l => l.ledgerKind === 'account' && accounts.includes(l.ledgerId))) continue;
      for (const l of postings) {
        if (l.ledgerKind !== 'category' || l.currencyCode !== b.currencyCode || !expense.has(l.ledgerId)) continue;
        const parent = state.categories.find(c => c.id === l.ledgerId)?.parentCategoryId;
        if (includesCategory(b, l.ledgerId, parent)) billsDue = addMinor(billsDue, l.amountMinor);
      }
    }
  }
  return billsDue;
}

export function dailyBudget(remaining: number, due: number, days: number): number {
  return days > 0 ? Math.floor(Math.max(0, remaining - due) / days) : 0;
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
 * A payment recorded by hand is never assumed to be a bill: until you link it
 * (or add it to Bills) the bill and the payment both count, the safe side.
 */
export function projectBudget(p: BudgetProgress, today: ISODate, ctx: ProjectionContext, billsDue = budgetBillsDue(p, ctx)): BudgetProjection | null {
  if (today < p.period.start || today > p.period.end) return null;
  const { state, recurring } = ctx;
  const b = p.budget;
  const expense = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const matches = (categoryId: string | null | undefined) => (b.categoryId === null ? !!categoryId && expense.has(categoryId) : !!categoryId);

  // Entries that came from a recurring rule.
  const fromRule = new Set<string>();
  for (const r of recurring) for (const h of r.handled) if (h.entryId) fromRule.add(h.entryId);

  const entries = entriesById(eligibleEntries(state, b));
  const net = new Map<string, number>();
  const lines = b.categoryId && ctx.byCategory && !state.categories.some(c=>c.parentCategoryId===b.categoryId) ? ctx.byCategory.get(b.categoryId) ?? [] : state.postings;
  for (const l of lines) {
    if (l.ledgerKind !== 'category' || l.currencyCode !== b.currencyCode || !expense.has(l.ledgerId) || !includesCategory(b, l.ledgerId, state.categories.find(c=>c.id===l.ledgerId)?.parentCategoryId) || !matches(l.ledgerId)) continue;
    const e = entries.get(l.entryId);
    if (!e || e.kind === 'opening' || !isCounted(e) || e.date < p.period.start || e.date > p.period.end) continue;
    net.set(l.entryId, addMinor(net.get(l.entryId) ?? 0, l.amountMinor));
  }
  let billsSoFar = 0, oneOff = 0, everyday = 0;
  for (const [id, amount] of net) {
    const e = entries.get(id);
    const source = e?.refundOfId && net.has(e.refundOfId) ? e.refundOfId : id;
    if (fromRule.has(source)) billsSoFar = addMinor(billsSoFar, amount);
    else if ((net.get(source) ?? 0) >= p.amountMinor * ONE_OFF_SHARE || (e && e.date > today)) oneOff = addMinor(oneOff, amount);
    else everyday = addMinor(everyday, amount);
  }
  // A net credit reduces the final total once. It is not a daily source of income.
  oneOff = addMinor(oneOff, Math.min(everyday, 0));
  const bills = addMinor(billsSoFar, billsDue);
  const everydaySoFar = Math.max(everyday, 0);
  if (sumMinor([bills, oneOff, everydaySoFar]) <= 0) return null;
  const total = diffDays(p.period.start, p.period.end) + 1;
  const elapsed = diffDays(p.period.start, today) + 1;
  if (everydaySoFar > 0 && elapsed < 5 && elapsed / total < 0.15) return null;
  const everydayProjected = Math.round((everydaySoFar / elapsed) * total);
  const projectedMinor = sumMinor([bills, oneOff, everydayProjected]);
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
  billsDue: number;
  /** The part of billsDue that is already recorded with a later date. */
  laterMinor: number;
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
export function budgetTotals(rows: readonly BudgetProgress[], currency: string, today: ISODate, due: ReadonlyMap<string, number> = new Map()): BudgetTotals | null {
  const limits = rows.filter((r) => !r.budget.rules && r.budget.period === 'monthly' && r.budget.currencyCode === currency);
  const monthly = limits.filter(r=>!r.parentId || !limits.some(x=>x.budget.categoryId===r.parentId));
  const overallRow = monthly.find((r) => !r.budget.categoryId);
  const use = overallRow ? [overallRow] : monthly;
  const first = use[0];
  if (!first) return null;
  const amountMinor = use.reduce((s, r) => addMinor(s, r.amountMinor), 0);
  const spentMinor = use.reduce((s, r) => addMinor(s, r.spentMinor), 0);
  const remainingMinor = addMinor(amountMinor, -spentMinor);
  const billsDue = use.reduce((sum, row) => addMinor(sum, due.get(row.budget.id) ?? 0), 0);
  const laterMinor = use.reduce((sum, row) => addMinor(sum, Math.max(row.laterMinor, 0)), 0);
  const left = daysLeft(first.period, today);
  return {
    currency, amountMinor, spentMinor, remainingMinor, billsDue, laterMinor, daysLeft: left,
    perDayMinor: remainingMinor > 0 && left > 0 ? dailyBudget(remainingMinor, billsDue, left) : null,
    elapsedShare: elapsedShare(first.period, today),
    overall: !!overallRow,
  };
}

/**
 * Spending this month in categories with no budget of their own, largest
 * first. Null when an all-spending budget already covers everything.
 */
export function unbudgetedSpending(byCategory: ReadonlyMap<string, number>, budgets: readonly Budget[], currency: string, tree: ReportState["categories"] = []): { totalMinor: number; categories: { categoryId: string; amountMinor: number }[] } | null {
  const mine = budgets.filter((b) => !b.rules && b.currencyCode === currency && b.period === 'monthly');
  if (!mine.length || mine.some((b) => !b.categoryId)) return null;
  const covered = new Set(mine.map((b) => b.categoryId));
  for(const c of tree) if(c.parentCategoryId && covered.has(c.parentCategoryId)) covered.add(c.id);
  const categories = [...byCategory].filter(([id, amount]) => !covered.has(id) && amount > 0)
    .map(([categoryId, amountMinor]) => ({ categoryId, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const totalMinor = categories.reduce((s, c) => addMinor(s, c.amountMinor), 0);
  return totalMinor > 0 ? { totalMinor, categories } : null;
}

/** Share of a period gone by, today included: where spending sits if spread evenly. */
export function elapsedShare(period: Period, today: ISODate): number {
  const total = diffDays(period.start, period.end) + 1;
  if (total <= 0 || today < period.start) return 0;
  // Spending so far includes today's, so the even-pace mark does too.
  return Math.min(total, total - daysLeft(period, today) + 1) / total;
}
