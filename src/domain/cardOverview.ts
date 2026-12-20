import { addMonths, daysInMonth, makeDate, parts, type ISODate } from './dates';
import { cardMinimum, cardSnapshot, paymentRequired, paymentsToDebt, statementProgress, statementsFor, upcomingPayments } from './debt';
import { isCounted } from './journal';
import { estimateInterest, type InterestEstimate } from './interest';
import type { Account, LedgerState } from './types';

/**
 * One card (or loan) at a glance, every field from what you've recorded.
 * Current balance and statement balance are separate numbers and are never
 * assumed equal. Anything not entered is null and listed in `missing`, so
 * the screen can say what to add rather than show a guess.
 */
export interface CardOverview {
  accountId: string;
  currency: string;
  /** Owed right now (posted entries). Negative means in credit. */
  owedMinor: number;
  /** From your latest recorded statement; null when none. */
  statementBalanceMinor: number | null;
  statementDate: ISODate | null;
  limitMinor: number | null;
  availableMinor: number | null;
  utilization: number | null;
  aprBp: number | null;
  /** Remaining minimum on the next statement, else the card's usual minimum. */
  minimumPaymentMinor: number | null;
  /** Fixed projection baseline, independent of this cycle’s partial payments. */
  monthlyComparisonMinor: number | null;
  nextDueDate: ISODate | null;
  /** True when the due date comes from the card's usual due day, not a recorded statement. */
  dueIsEstimate: boolean;
  /** Next statement closing day from the usual closing day; null if not entered. */
  nextClosingDate: ISODate | null;
  lastPayment: { date: ISODate; amountMinor: number } | null;
  /** ESTIMATES on the current balance. */
  estimate: InterestEstimate | null;
  /** ACTUAL interest on your latest statement, kept apart from the estimate. */
  lastStatementInterestMinor: number | null;
  /**
   * True when the latest bill whose due date has passed was paid in full by then: most cards then
   * charge no interest on new purchases (the grace period), so the estimate only applies if you carry a balance.
   */
  inGrace: boolean;
  missing: string[];
}

function nextDayOfMonth(day: number, today: ISODate): ISODate {
  const { y, m } = parts(today);
  const d = makeDate(y, m, Math.min(day, daysInMonth(y, m)));
  return d >= today ? d : addMonths(d, 1, day);
}

export function cardOverview(account: Account, state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'statements'>, balanceMinor: number, today: ISODate, leadDays: number): CardOverview {
  const snap = cardSnapshot(account, balanceMinor, today);
  const d = account.debt ?? {};
  const stmts = statementsFor(account.id, state.statements);
  const latest = stmts.length ? stmts.reduce((a, b) => (b.statementDate > a.statementDate ? b : a)) : null;
  // Look a full year ahead for loans, so a quarterly or yearly loan still has a next payment.
  const horizonDays = account.accountType === 'credit_card' ? 120 : 370;
  const dates = upcomingPayments(state, today, leadDays, horizonDays).filter((p) => p.accountId === account.id);
  const due = dates.find(paymentRequired) ?? dates[0] ?? null;
  const pay = paymentsToDebt(account.id, state).find((p) => isCounted(p.entry) && p.entry.date <= today) ?? null;
  const aprBp = d.aprBp ?? null;
  const lastDue = stmts.filter((s) => s.dueDate < today).reduce<typeof latest>((a, b) => (!a || b.statementDate > a.statementDate ? b : a), null);
  const lastDueProgress = lastDue ? statementProgress(lastDue, state, today, leadDays) : null;
  const inGrace = !!lastDueProgress && (lastDue!.statementBalanceMinor <= 0 || lastDueProgress.paidByDueMinor >= lastDue!.statementBalanceMinor);
  const missing: string[] = [];
  if (aprBp === null) missing.push('interest rate (APR)');
  if (account.accountType === 'credit_card') {
    if (snap.limitMinor === null) missing.push('credit limit');
    if (!d.paymentDueDay && !latest) missing.push('payment due day');
    if (d.minimumPaymentMinor == null && !d.minimumRateBp && !latest) missing.push('minimum payment');
  }
  return {
    accountId: account.id, currency: account.currencyCode, owedMinor: snap.owedMinor,
    statementBalanceMinor: latest ? latest.statementBalanceMinor : null, statementDate: latest ? latest.statementDate : null,
    limitMinor: snap.limitMinor, availableMinor: snap.availableMinor, utilization: snap.utilization,
    aprBp,
    minimumPaymentMinor: due?.label === 'statement_balance' ? 0 : due?.label === 'minimum' ? due.amountMinor : cardMinimum(d, snap.owedMinor),
    monthlyComparisonMinor: cardMinimum(d, snap.owedMinor) ?? latest?.minimumPaymentMinor ?? null,
    nextDueDate: due ? due.dueDate : null, dueIsEstimate: !!due && due.source === 'estimate',
    nextClosingDate: d.statementCloseDay ? nextDayOfMonth(d.statementCloseDay, today) : null,
    lastPayment: pay ? { date: pay.entry.date, amountMinor: pay.amountMinor } : null,
    estimate: estimateInterest(snap.owedMinor, aprBp),
    lastStatementInterestMinor: latest ? latest.interestChargedMinor : null,
    inGrace,
    missing,
  };
}
