import { addMinor } from './money';
import { addDays, inPeriod, type ISODate, type Period } from './dates';
import { entriesById, isCounted, linesByEntry, transferParts } from './journal';
import { ACCOUNT_TYPES, type Account, type Category, type LedgerState, type Posting } from './types';

/**
 * Reporting policy (shown in the app's help text). Every figure is read from
 * the journal's category lines, so it can be traced line by line:
 * - Reports use the transaction date, not when an entry was created.
 * - Only posted entries count; pending, voided and deleted entries do not.
 * - Income: credits to income categories. Transfers and refunds never touch
 *   an income category, so they can never be income.
 * - Spending: debits to spending categories (card purchases, interest and
 *   fees included) minus refunds, which are credits to the same category,
 *   in the period of the refund.
 * - Transfers between your own accounts, card and loan payments, opening
 *   balances and balance adjustments only move money between your accounts
 *   and equity, so they are never income or spending.
 * - Net cash flow = income - spending. Savings rate = net cash flow / income,
 *   or null ("N/A") when there is no income.
 * - Amounts in different currencies are reported separately.
 */
export interface PeriodSummary {
  currency: string;
  income: number;
  grossSpending: number;
  refunds: number;
  spending: number;
  netCashFlow: number;
  /** null when income is zero, so the UI shows N/A instead of 0%. */
  savingsRate: number | null;
  interest: number;
  fees: number;
  /** Principal repaid on cards and loans from your own asset accounts. */
  debtRepayments: number;
  /** Net transfers into savings-type accounts. An allocation, not income. */
  movedToSavings: number;
  /** Transactions in the period (opening balances excluded). */
  entryCount: number;
}

export interface ReportContext {
  accountsById: Map<string, Account>;
  categoriesById: Map<string, Category>;
  lines: ReadonlyMap<string, readonly Posting[]>;
}

export function reportContext(state: Pick<LedgerState, 'accounts' | 'categories' | 'postings'>): ReportContext {
  return {
    accountsById: new Map(state.accounts.map((a) => [a.id, a])),
    categoriesById: new Map(state.categories.map((c) => [c.id, c])),
    lines: linesByEntry(state.postings),
  };
}

export type ReportState = Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>;

export function periodSummary(state: ReportState, period: Period, currency: string, ctx = reportContext(state)): PeriodSummary {
  const s: PeriodSummary = { currency, income: 0, grossSpending: 0, refunds: 0, spending: 0, netCashFlow: 0, savingsRate: null, interest: 0, fees: 0, debtRepayments: 0, movedToSavings: 0, entryCount: 0 };
  for (const e of state.entries) {
    if (!isCounted(e) || e.kind === 'opening' || !inPeriod(e.date, period)) continue;
    const ls = ctx.lines.get(e.id) ?? [];
    if (!ls.some((l) => l.currencyCode === currency)) continue;
    s.entryCount += 1;
    for (const l of ls) {
      if (l.ledgerKind !== 'category' || l.currencyCode !== currency) continue;
      const cat = ctx.categoriesById.get(l.ledgerId);
      if (!cat) continue;
      if (cat.type === 'income') {
        s.income = addMinor(s.income, -l.amountMinor);
      } else if (l.amountMinor > 0) {
        s.grossSpending = addMinor(s.grossSpending, l.amountMinor);
        if (cat.systemKey === 'interest') s.interest = addMinor(s.interest, l.amountMinor);
        else if (cat.systemKey === 'fees') s.fees = addMinor(s.fees, l.amountMinor);
      } else {
        s.refunds = addMinor(s.refunds, -l.amountMinor);
      }
    }
    if (e.kind === 'transfer') {
      const t = transferParts(ls);
      const src = t && ctx.accountsById.get(t.source.ledgerId);
      const dst = t && ctx.accountsById.get(t.destination.ledgerId);
      if (t && src && dst) {
        const srcLiability = ACCOUNT_TYPES[src.accountType].liability;
        const dstLiability = ACCOUNT_TYPES[dst.accountType].liability;
        if (dstLiability && !srcLiability && t.destination.currencyCode === currency) s.debtRepayments = addMinor(s.debtRepayments, t.toAmountMinor);
        if (dst.accountType === 'savings' && src.accountType !== 'savings' && t.destination.currencyCode === currency) s.movedToSavings = addMinor(s.movedToSavings, t.toAmountMinor);
        if (src.accountType === 'savings' && dst.accountType !== 'savings' && t.source.currencyCode === currency) s.movedToSavings = addMinor(s.movedToSavings, -t.principalMinor);
      }
    }
  }
  s.spending = s.grossSpending - s.refunds;
  s.netCashFlow = addMinor(s.income, -s.spending);
  s.savingsRate = s.income > 0 ? s.netCashFlow / s.income : null;
  return s;
}

export interface CategoryAmount {
  categoryId: string;
  amountMinor: number;
}

/**
 * Net amount per category in a period, straight from the category lines:
 * split purchases already have one line per category, and refunds are
 * credits to the category they reduce.
 */
export function categoryTotals(
  state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>,
  period: Period,
  currency: string,
  kind: 'expense' | 'income',
): CategoryAmount[] {
  const cats = new Map(state.categories.map((c) => [c.id, c]));
  const entries = entriesById(state.entries);
  const totals = new Map<string, number>();
  for (const l of state.postings) {
    if (l.ledgerKind !== 'category' || l.currencyCode !== currency) continue;
    if (cats.get(l.ledgerId)?.type !== kind) continue;
    const e = entries.get(l.entryId);
    if (!e || !isCounted(e) || !inPeriod(e.date, period)) continue;
    totals.set(l.ledgerId, addMinor(totals.get(l.ledgerId) ?? 0, kind === 'income' ? -l.amountMinor : l.amountMinor));
  }
  return [...totals.entries()]
    .filter(([, v]) => v !== 0)
    .map(([categoryId, amountMinor]) => ({ categoryId, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
}

export interface SeriesPoint {
  period: Period;
  income: number;
  spending: number;
  netCashFlow: number;
}

/** A month still counts as whole when the first entry is this many days in: quiet first days are normal. */
const FULL_MONTH_GRACE_DAYS = 6;

/**
 * The periods recorded from (about) their start, for averages. Someone who starts on the 25th has a week of
 * spending in that month; averaging it as a whole month makes a usual month and a usual day look far too small.
 */
export function wholePeriods<T extends Pick<Period, 'start'>>(state: Pick<LedgerState, 'entries' | 'postings'>, periods: readonly T[], currency: string): T[] {
  const inCurrency = new Set<string>();
  for (const p of state.postings) if (p.currencyCode === currency) inCurrency.add(p.entryId);
  let first: ISODate | null = null;
  for (const e of state.entries) if (isCounted(e) && e.kind !== 'opening' && e.kind !== 'adjustment' && (!first || e.date < first) && inCurrency.has(e.id)) first = e.date;
  return first ? periods.filter((p) => first <= addDays(p.start, FULL_MONTH_GRACE_DAYS)) : [];
}

export function cashFlowSeries(state: ReportState, periods: Period[], currency: string): SeriesPoint[] {
  const ctx = reportContext(state);
  return periods.map((p) => {
    const s = periodSummary(state, p, currency, ctx);
    return { period: p, income: s.income, spending: s.spending, netCashFlow: s.netCashFlow };
  });
}

/**
 * Currencies to offer in reports, base currency first. Pass every account,
 * archived ones included: reports add up all recorded entries, and an
 * archived account's history must stay reachable in its own currency.
 * (New-entry pickers use active accounts only; this is not used for those.)
 */
export function reportCurrencies(accounts: readonly Account[], base: string): string[] {
  return currenciesInUse(accounts, base);
}

/** Currencies that appear on accounts, base currency first. */
function currenciesInUse(accounts: readonly Account[], base: string): string[] {
  const set = new Set(accounts.map((a) => a.currencyCode));
  set.delete(base);
  return [base, ...[...set].sort()];
}
