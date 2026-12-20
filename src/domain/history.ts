import type { ISODate, Period } from './dates';
import { totalsByCurrency } from './ledger';
import type { LedgerState } from './types';

export interface WealthPoint {
  period: Period;
  /** The day the figures are as of: the period's last day, or today for the current period. */
  asOf: ISODate;
  assets: number;
  liabilities: number;
  netWorth: number;
  creditCardDebt: number;
  loanDebt: number;
  otherDebt: number;
}

/**
 * Assets, debts and net worth at the end of each period, in one currency.
 * Counts posted entries only, like every balance. Nothing is stored: each
 * point is a sum of journal lines up to that date.
 *
 * History never invents data: a period that ends before the first account
 * in the currency opened has no point at all, rather than a point at zero,
 * so a chart starts when tracking started instead of showing a jump from
 * nothing. With `of: 'debts'` the history starts with the first card, loan
 * or other debt, for charts of what is owed.
 */
export function wealthHistory(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>,
  periods: Period[],
  currency: string,
  today: ISODate,
  opts: { of?: 'all' | 'debts' } = {},
): WealthPoint[] {
  return periods.flatMap((period) => {
    const asOf = period.end > today ? today : period.end;
    const t = totalsByCurrency(state, { asOf }).get(currency);
    const tracked = opts.of === 'debts' ? t?.debtAccountCount : t?.accountCount;
    if (!t || !tracked) return [];
    return [{
      period, asOf,
      assets: t.assets, liabilities: t.liabilities, netWorth: t.netWorth,
      creditCardDebt: t.creditCardDebt, loanDebt: t.loanDebt, otherDebt: t.otherDebt,
    }];
  });
}
