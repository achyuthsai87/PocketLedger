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
 * Counts posted entries only, like every balance. An account that did not
 * exist yet contributes nothing, so history never invents data. Nothing is
 * stored: each point is a sum of journal lines up to that date.
 */
export function wealthHistory(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings'>,
  periods: Period[],
  currency: string,
  today: ISODate,
): WealthPoint[] {
  return periods.map((period) => {
    const asOf = period.end > today ? today : period.end;
    const t = totalsByCurrency(state, { asOf }).get(currency);
    return {
      period, asOf,
      assets: t?.assets ?? 0, liabilities: t?.liabilities ?? 0, netWorth: t?.netWorth ?? 0,
      creditCardDebt: t?.creditCardDebt ?? 0, loanDebt: t?.loanDebt ?? 0, otherDebt: t?.otherDebt ?? 0,
    };
  });
}
