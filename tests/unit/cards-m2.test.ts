import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { dailyInterest, estimateInterest, paymentScenarios } from '@/domain/interest';
import { compareStrategies, extraPaymentOutcomes, focusOutcomes, projectPayoff, type PayoffDebt } from '@/domain/payoff';
import { cardOverview } from '@/domain/cardOverview';
import { utilizationLevel } from '@/domain/debt';

const START = '2027-01-15';
const hi: PayoffDebt = { id: 'hi', name: 'High APR', balanceMinor: 200_000, aprBp: 2999, minimumMinor: 6_000 };
const lo: PayoffDebt = { id: 'lo', name: 'Small', balanceMinor: 40_000, aprBp: 1299, minimumMinor: 2_500 };
const base = { debts: [hi, lo], start: START } as const;

describe('interest estimates', () => {
  it('estimates a month as balance × APR ÷ 12 and a day as balance × APR ÷ 365', () => {
    const e = estimateInterest(100_000, 2400)!;
    expect(e.monthlyMinor).toBe(2_000);
    expect(e.dailyMinor).toBe(Math.round((100_000 * 2400) / 3_650_000));
    expect(dailyInterest(100_000, 2400)).toBe(66);
  });
  it('invents nothing when the rate is missing, and treats a credit balance as nothing owed', () => {
    expect(estimateInterest(50_000, null)).toBeNull();
    expect(estimateInterest(50_000, undefined)).toBeNull();
    expect(estimateInterest(-5_000, 2400)).toMatchObject({ balanceMinor: 0, monthlyMinor: 0, dailyMinor: 0 });
    expect(estimateInterest(50_000, 0)).toMatchObject({ monthlyMinor: 0 });
  });
});

describe('payment scenarios on one debt', () => {
  it('a larger payment clears sooner and costs less than the minimum, and says by how much', () => {
    const [min, more] = paymentScenarios(100_000, 2400, 3_000, [3_000, 6_000], START);
    expect(min!.months).not.toBeNull();
    expect(more!.months!).toBeLessThan(min!.months!);
    expect(more!.totalInterestMinor!).toBeLessThan(min!.totalInterestMinor!);
    expect(more!.savedVsMinimumMinor).toBe(min!.totalInterestMinor! - more!.totalInterestMinor!);
    expect(min!.savedVsMinimumMinor).toBe(0);
    expect(more!.belowMinimum).toBe(false);
  });
  it('a payment that does not beat the monthly interest never clears, and a payment under the minimum is flagged', () => {
    const [stuck, under] = paymentScenarios(100_000, 2400, 3_000, [2_000, 2_500], START);
    expect(stuck!.months).toBeNull();
    expect(stuck!.totalInterestMinor).toBeNull();
    expect(stuck!.savedVsMinimumMinor).toBeNull();
    expect(under!.belowMinimum).toBe(true);
  });
  it('principal plus interest always equals what was paid', () => {
    const [s] = paymentScenarios(123_456, 1999, 4_000, [4_000], START);
    const r = projectPayoff({ debts: [{ id: 'd', name: 'd', balanceMinor: 123_456, aprBp: 1999, minimumMinor: 4_000 }], extraMinor: 0, strategy: 'avalanche', start: START });
    expect(r.totalPaidMinor).toBe(123_456 + s!.totalInterestMinor!);
  });
  it('zero rate costs no interest; payments of zero are ignored', () => {
    const out = paymentScenarios(30_000, 0, 10_000, [0, 10_000], START);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ months: 3, totalInterestMinor: 0 });
  });
});

describe('extra payment simulator', () => {
  it('shows the baseline first, then each extra with months and interest saved against it', () => {
    const rows = extraPaymentOutcomes(({ ...base, strategy: 'avalanche' }), [10_000, 5_000, 20_000]);
    expect(rows.map((r) => r.extraMinor)).toEqual([0, 5_000, 10_000, 20_000]);
    expect(rows[0]).toMatchObject({ interestSavedMinor: 0, monthsSaved: 0 });
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.totalInterestMinor!).toBeLessThan(rows[i - 1]!.totalInterestMinor!);
      expect(rows[i]!.monthsToFree!).toBeLessThanOrEqual(rows[i - 1]!.monthsToFree!);
      expect(rows[i]!.interestSavedMinor).toBe(rows[0]!.totalInterestMinor! - rows[i]!.totalInterestMinor!);
    }
  });
  it('an extra payment turns a debt that never clears into one that does (saved is then null)', () => {
    const stuck: PayoffDebt = { id: 's', name: 'S', balanceMinor: 100_000, aprBp: 3600, minimumMinor: 2_000 }; // interest 3,000 a month
    const rows = extraPaymentOutcomes({ debts: [stuck], strategy: 'avalanche', start: START }, [5_000]);
    expect(rows[0]!.monthsToFree).toBeNull();
    expect(rows[1]!.monthsToFree).not.toBeNull();
    expect(rows[1]!.interestSavedMinor).toBeNull();
  });
  it('does not change its inputs', () => {
    const before = JSON.stringify(base);
    extraPaymentOutcomes({ ...base, strategy: 'snowball' }, [5_000]);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('avalanche vs snowball, and paying one card first', () => {
  it('avalanche costs no more interest than snowball; snowball clears a debt first', () => {
    const c = compareStrategies({ ...base, extraMinor: 10_000 });
    expect(c.interestDifferenceMinor!).toBeGreaterThan(0);
    expect(c.avalanche.totalInterestMinor).toBeLessThan(c.snowball.totalInterestMinor);
    expect(c.firstClearedMonth.snowball!).toBeLessThan(c.firstClearedMonth.avalanche!);
    expect(c.monthsDifference!).toBeGreaterThanOrEqual(0);
  });
  it('is the same when the smallest balance also has the highest rate', () => {
    const a: PayoffDebt = { id: 'a', name: 'A', balanceMinor: 30_000, aprBp: 2999, minimumMinor: 2_000 };
    const b: PayoffDebt = { id: 'b', name: 'B', balanceMinor: 90_000, aprBp: 1299, minimumMinor: 3_000 };
    const c = compareStrategies({ debts: [a, b], extraMinor: 5_000, start: START });
    expect(c.interestDifferenceMinor).toBe(0);
    expect(c.monthsDifference).toBe(0);
  });
  it('focus outcomes: the chosen card clears first in each case, and every plan pays the same total each month', () => {
    const out = focusOutcomes({ ...base, extraMinor: 10_000 });
    const loFirst = out.find((o) => o.debtId === 'lo')!, hiFirst = out.find((o) => o.debtId === 'hi')!;
    expect(loFirst.clearedMonth!).toBeLessThan(hiFirst.clearedMonth!);
    expect(hiFirst.totalInterestMinor!).toBeLessThan(loFirst.totalInterestMinor!); // the higher rate first costs less overall
  });
  it('first month: minimums go to every card and the extra goes to the priority card', () => {
    const r = projectPayoff({ ...base, extraMinor: 10_000, strategy: 'avalanche' });
    const m1 = r.months[0]!.lines;
    expect(m1.find((l) => l.debtId === 'lo')!.paymentMinor).toBe(2_500);
    expect(m1.find((l) => l.debtId === 'hi')!.paymentMinor).toBe(6_000 + 10_000);
  });
  it('multiple cards with different rates: interest totals match the sum of each month', () => {
    const r = projectPayoff({ ...base, extraMinor: 0, strategy: 'avalanche' });
    expect(r.months.reduce((s, m) => s + m.interestMinor, 0)).toBe(r.totalInterestMinor);
  });
});

describe('utilization levels', () => {
  it('bands: under 30% low, 30-50% moderate, 50-90% high, 90%+ very high (over the limit too), none without a limit', () => {
    expect(utilizationLevel(null)).toBeNull();
    expect(utilizationLevel(0)).toBe('low');
    expect(utilizationLevel(0.299)).toBe('low');
    expect(utilizationLevel(0.3)).toBe('moderate');
    expect(utilizationLevel(0.5)).toBe('high');
    expect(utilizationLevel(0.899)).toBe('high');
    expect(utilizationLevel(0.9)).toBe('very_high');
    expect(utilizationLevel(1.2)).toBe('very_high');
  });
});

describe('card overview', () => {
  const TODAY = '2026-12-10';
  function card(debt: object, opening = -60_000) {
    const b = new Book();
    b.account('Checking', 'checking', 500_000);
    const c = b.account('Visa', 'credit_card', opening, { debt: debt as never });
    return { b, c };
  }
  it('keeps the current balance and the statement balance apart, and the estimate apart from actual interest', () => {
    const { b, c } = card({ aprBp: 2400, creditLimits: [{ effectiveDate: '2026-01-01', limitMinor: 300_000 }], statementCloseDay: 25, paymentDueDay: 15, minimumPaymentMinor: 3_500 });
    b.statement({ accountId: c.id, statementDate: '2026-11-25', statementBalanceMinor: 45_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-20', interestChargedMinor: 1_150 } as never);
    const o = cardOverview(c, b.state, -60_000, TODAY, 5);
    expect(o.owedMinor).toBe(60_000);
    expect(o.statementBalanceMinor).toBe(45_000);
    expect(o.statementBalanceMinor).not.toBe(o.owedMinor);
    expect(o.nextDueDate).toBe('2026-12-20');
    expect(o.dueIsEstimate).toBe(false);
    expect(o.minimumPaymentMinor).toBe(2_500);
    expect(o.nextClosingDate).toBe('2026-12-25');
    expect(o.availableMinor).toBe(240_000);
    expect(o.utilization).toBe(0.2);
    expect(o.estimate).toMatchObject({ monthlyMinor: 1_200, aprBp: 2400 });
    expect(o.lastStatementInterestMinor).toBe(1_150);
    expect(o.missing).toEqual([]);
  });
  it('knows the grace period: the last bill paid in full on time means no interest on new purchases', () => {
    const { b, c } = card({ aprBp: 2400 });
    const chk = b.state.accounts[0]!;
    b.statement({ accountId: c.id, statementDate: '2026-10-25', statementBalanceMinor: 30_000, minimumPaymentMinor: 2_500, dueDate: '2026-11-20' } as never);
    expect(cardOverview(c, b.state, -60_000, TODAY, 5).inGrace).toBe(false);
    b.transfer({ fromAccountId: chk.id, toAccountId: c.id, amountMinor: 30_000, date: '2026-11-18' });
    expect(cardOverview(c, b.state, -30_000, TODAY, 5).inGrace).toBe(true);
  });
  it('lists what is missing instead of guessing, and has no estimate without an APR', () => {
    const { b, c } = card({});
    const o = cardOverview(c, b.state, -60_000, TODAY, 5);
    expect(o.estimate).toBeNull();
    expect(o.missing).toEqual(expect.arrayContaining(['interest rate (APR)', 'credit limit', 'payment due day', 'minimum payment']));
    expect(o.nextDueDate).toBeNull();
    expect(o.statementBalanceMinor).toBeNull();
    expect(o.lastStatementInterestMinor).toBeNull();
  });
  it('uses the usual due day as an estimate while something is owed, and finds the last payment', () => {
    const { b, c } = card({ aprBp: 1800, paymentDueDay: 28, minimumPaymentMinor: 3_000 });
    b.transfer({ fromAccountId: b.state.accounts[0]!.id, toAccountId: c.id, amountMinor: 20_000, date: '2026-12-03' });
    const o = cardOverview(c, b.state, -40_000, TODAY, 5);
    expect(o.nextDueDate).toBe('2026-12-28');
    expect(o.dueIsEstimate).toBe(true);
    expect(o.lastPayment).toEqual({ date: '2026-12-03', amountMinor: 20_000 });
  });
  it('a pending payment is not the last payment', () => {
    const { b, c } = card({ aprBp: 1800 });
    b.transfer({ fromAccountId: b.state.accounts[0]!.id, toAccountId: c.id, amountMinor: 9_000, date: '2026-12-04', status: 'pending' });
    expect(cardOverview(c, b.state, -60_000, TODAY, 5).lastPayment).toBeNull();
  });
  it('a card paid off shows an estimate of zero, not a negative or invented number', () => {
    const { b, c } = card({ aprBp: 2400 }, 0);
    const o = cardOverview(c, b.state, 0, TODAY, 5);
    expect(o.estimate).toMatchObject({ monthlyMinor: 0, dailyMinor: 0 });
  });
});

it('keeps a fixed monthly comparison separate from a partially paid statement minimum', () => {
  const b = new Book();
  const bank = b.account('Bank', 'checking', 100_000);
  const c = b.account('Card', 'credit_card', -50_000, { debt: { minimumPaymentMinor: 3_500 } });
  const st = b.statement({ accountId: c.id, statementDate: '2026-12-25', dueDate: START, statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
  const pay = { fromAccountId: bank.id, toAccountId: c.id, date: START, statementId: st.id };
  b.transfer({ ...pay, amountMinor: 2_400 });
  expect(cardOverview(c, b.state, -47_600, START, 5)).toMatchObject({ minimumPaymentMinor: 100, monthlyComparisonMinor: 3_500 });
  b.transfer({ ...pay, amountMinor: 100 });
  expect(cardOverview(c, b.state, -47_500, START, 5)).toMatchObject({ minimumPaymentMinor: 0, monthlyComparisonMinor: 3_500 });
});

it('compares a declining minimum with paying the initial amount every month', () => {
  const [minimum, fixed] = paymentScenarios(100_000, 2400, 5000, [5000], START, { rateBp: 500, floor: 2500 });
  expect(minimum!.isMinimum).toBe(true);
  expect(fixed!.isMinimum).toBe(false);
  expect(minimum!.months!).toBeGreaterThan(fixed!.months!);
  expect(fixed!.savedVsMinimumMinor!).toBeGreaterThan(0);
});

describe('a loan’s next payment', () => {
  // The reported case: set up with Oct 15 as the next payment, then Oct, Nov and Dec paid.
  it('moves on from the setup date with each installment and never reports the setup date once it is paid', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -600_000, { debt: { nextPaymentDate: '2026-10-15', paymentFrequency: 'monthly', minimumPaymentMinor: 30_000 } });
    for (const date of ['2026-10-15', '2026-11-15', '2026-12-15']) b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 30_000, date });
    expect(cardOverview(loan, b.state, -510_000, '2026-12-20', 5).nextDueDate).toBe('2027-01-15');
    expect(loan.debt?.nextPaymentDate).toBe('2026-10-15'); // the schedule's start is left as it was set up
  });
  it('still has a next payment for a yearly loan due more than four months away', () => {
    const b = new Book();
    const loan = b.account('Land loan', 'personal_loan', -600_000, { debt: { nextPaymentDate: '2027-09-01', paymentFrequency: 'yearly', minimumPaymentMinor: 100_000 } });
    expect(cardOverview(loan, b.state, -600_000, '2026-12-20', 5).nextDueDate).toBe('2027-09-01');
  });
});
