import type { ISODate } from './dates';
import { monthlyInterest, projectPayoff, type PayoffResult } from './payoff';

/**
 * Interest ESTIMATES for a card or loan. They are never the issuer's figure:
 * real statements depend on the daily balance, when payments land, any grace
 * period and fees, none of which are known here. The app labels every number
 * from this file as an estimate and shows interest actually charged (from
 * your statements or recorded interest entries) separately.
 *
 *   monthly estimate = balance x APR / 12      (same rule the payoff planner uses)
 *   daily estimate   = balance x APR / 365
 */

export const DAYS_PER_YEAR = 365;

/** About one day's interest on a balance. */
export function dailyInterest(balanceMinor: number, aprBp: number): number {
  return Math.round((Math.max(balanceMinor, 0) * aprBp) / (10_000 * DAYS_PER_YEAR));
}

export interface InterestEstimate {
  balanceMinor: number;
  aprBp: number;
  /** If this balance were carried for a month. */
  monthlyMinor: number;
  dailyMinor: number;
}

/** Null when the rate is unknown, so nothing is invented. */
export function estimateInterest(balanceMinor: number, aprBp: number | null | undefined): InterestEstimate | null {
  if (aprBp === null || aprBp === undefined || !Number.isFinite(aprBp) || aprBp < 0) return null;
  const b = Math.max(balanceMinor, 0);
  return { balanceMinor: b, aprBp, monthlyMinor: monthlyInterest(b, aprBp), dailyMinor: dailyInterest(b, aprBp) };
}

export interface PaymentScenario {
  /** A fixed amount paid every month. */
  paymentMinor: number;
  /** Null when it never clears (the payment doesn't beat the interest) or isn't cleared in 50 years. */
  months: number | null;
  totalInterestMinor: number | null;
  payoffDate: ISODate | null;
  /** Interest saved compared with paying only the minimum; null when either never clears. */
  savedVsMinimumMinor: number | null;
  monthsSavedVsMinimum: number | null;
  belowMinimum: boolean;
}

function run(balanceMinor: number, aprBp: number, paymentMinor: number, start: ISODate): PayoffResult {
  return projectPayoff({ debts: [{ id: 'd', name: 'd', balanceMinor, aprBp, minimumMinor: paymentMinor }], extraMinor: 0, strategy: 'avalanche', start });
}

/**
 * What a fixed monthly payment does to one debt: the months it takes and the
 * interest it costs, next to paying only the minimum. A payment under the
 * minimum is flagged. A minimum that is really a share of the balance (as
 * many cards use) is treated as the fixed amount you entered.
 */
export function paymentScenarios(balanceMinor: number, aprBp: number, minimumMinor: number, payments: readonly number[], start: ISODate): PaymentScenario[] {
  const base = minimumMinor > 0 ? run(balanceMinor, aprBp, minimumMinor, start) : null;
  return payments.filter((p) => p > 0).map((paymentMinor) => {
    const r = run(balanceMinor, aprBp, paymentMinor, start);
    const done = r.monthsToFree !== null;
    const baseDone = !!base && base.monthsToFree !== null;
    return {
      paymentMinor,
      months: done ? r.monthsToFree : null,
      totalInterestMinor: done ? r.totalInterestMinor : null,
      payoffDate: done ? r.debtFreeDate : null,
      savedVsMinimumMinor: done && baseDone ? (base as PayoffResult).totalInterestMinor - r.totalInterestMinor : null,
      monthsSavedVsMinimum: done && baseDone ? ((base as PayoffResult).monthsToFree as number) - (r.monthsToFree as number) : null,
      belowMinimum: minimumMinor > 0 && paymentMinor < minimumMinor,
    };
  });
}
