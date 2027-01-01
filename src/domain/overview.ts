import { addMinor, sumMinor } from './money';
import { addDays, customPeriod, diffDays, periodContaining, shiftPeriod, type ISODate, type PeriodPrefs } from './dates';
import { throughToday } from './analytics';
import { balancesByAccount } from './ledger';
import { periodSummary, type PeriodSummary } from './reports';
import type { LedgerState } from './types';

/**
 * The picture of one currency. Each balance comes from the journal, so the
 * same money is never counted twice: checking, savings and cash on hand are
 * separate accounts, card balances are debts (not money you have), and
 * transfers or card payments never appear as income or spending.
 */
export interface FinancialOverview {
  currency: string;
  checkingMinor: number;
  savingsMinor: number;
  cashOnHandMinor: number;
  /** Checking + savings + cash on hand. */
  cashTotalMinor: number;
  creditCardDebtMinor: number;
  otherDebtMinor: number;
  netWorthMinor: number;
  /** This month through today, as Analytics counts it. An entry dated later counts from its own date. */
  month: PeriodSummary;
  /** Last month's first `elapsedDays` days, so a partial month is compared fairly. */
  lastMonthSameDays: PeriodSummary;
  elapsedDays: number;
  /** Income minus spending this month (what stayed with you; transfers aren't savings or spending). */
  savedMinor: number;
}

export function financialOverview(
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'categories'>, currency: string, today: ISODate, prefs: PeriodPrefs,
): FinancialOverview {
  const bal = balancesByAccount(state, { asOf: today });
  let checking = 0, savings = 0, cash = 0, card = 0, other = 0, assets = 0, debt = 0;
  for (const a of state.accounts) {
    if (a.isArchived && !(bal.get(a.id))) continue;
    if (a.currencyCode !== currency) continue;
    const b = bal.get(a.id) ?? 0;
    switch (a.accountType) {
      case 'checking': checking = addMinor(checking, b); assets = addMinor(assets, b); break;
      case 'savings': savings = addMinor(savings, b); assets = addMinor(assets, b); break;
      case 'cash': cash = addMinor(cash, b); assets = addMinor(assets, b); break;
      case 'investment': case 'other_asset': assets = addMinor(assets, b); break;
      case 'credit_card': card = addMinor(card, -b); debt = addMinor(debt, -b); break;
      default: other = addMinor(other, -b); debt = addMinor(debt, -b);
    }
  }
  const month = periodContaining('month', today, prefs);
  const elapsedDays = diffDays(month.start, today) + 1;
  const prev = shiftPeriod(month, -1, prefs);
  const prevSame = customPeriod(prev.start, addDays(prev.start, Math.min(elapsedDays, diffDays(prev.start, prev.end) + 1) - 1));
  const cur = periodSummary(state, throughToday(month, today), currency);
  return {
    currency, checkingMinor: checking, savingsMinor: savings, cashOnHandMinor: cash, cashTotalMinor: sumMinor([checking, savings, cash]),
    creditCardDebtMinor: card, otherDebtMinor: other, netWorthMinor: addMinor(assets, -debt),
    month: cur, lastMonthSameDays: periodSummary(state, prevSame, currency), elapsedDays, savedMinor: cur.netCashFlow,
  };
}
