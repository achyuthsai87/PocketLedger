import { describe, expect, it } from 'vitest';
import { comparePayoff, monthlyInterest, projectPayoff, type PayoffDebt } from '@/domain/payoff';

const card: PayoffDebt = { id: 'card', name: 'Card', balanceMinor: 100_000, aprBp: 2400, minimumMinor: 5_000 };
const loan: PayoffDebt = { id: 'loan', name: 'Loan', balanceMinor: 50_000, aprBp: 600, minimumMinor: 5_000 };
const base = { start: '2027-01-15', extraMinor: 0 } as const;

describe('payoff projection', () => {
  it('charges APR/12 each month, rounded to a cent', () => {
    expect(monthlyInterest(100_000, 2400)).toBe(2_000);
    expect(monthlyInterest(333, 1999)).toBe(Math.round((333 * 1999) / 120_000));
    expect(monthlyInterest(100_000, 0)).toBe(0);
  });

  it('a zero-rate debt paid by its minimum takes exactly balance ÷ minimum months and costs no interest', () => {
    const r = projectPayoff({ ...base, debts: [{ id: 'z', name: 'Z', balanceMinor: 30_000, aprBp: 0, minimumMinor: 10_000 }], strategy: 'avalanche' });
    expect(r.monthsToFree).toBe(3);
    expect(r.totalInterestMinor).toBe(0);
    expect(r.totalPaidMinor).toBe(30_000);
    expect(r.debtFreeDate).toBe('2027-03-15');
  });

  it('every dollar paid is either principal or interest: paid = starting balance + interest', () => {
    const r = projectPayoff({ ...base, debts: [card, loan], extraMinor: 7_500, strategy: 'avalanche' });
    expect(r.monthsToFree).not.toBeNull();
    expect(r.totalPaidMinor).toBe(150_000 + r.totalInterestMinor);
    expect(r.months.at(-1)?.balanceMinor).toBe(0);
  });

  it('avalanche sends extra money to the highest rate; snowball to the smallest balance', () => {
    const av = projectPayoff({ ...base, debts: [card, loan], extraMinor: 10_000, strategy: 'avalanche' });
    const sn = projectPayoff({ ...base, debts: [card, loan], extraMinor: 10_000, strategy: 'snowball' });
    expect(sn.payoffs[0]?.debtId).toBe('loan'); // the smaller balance clears first
    const firstAv = av.months[0]!.lines.find((l) => l.debtId === 'card')!.paymentMinor;
    const firstSn = sn.months[0]!.lines.find((l) => l.debtId === 'card')!.paymentMinor;
    expect(firstAv).toBeGreaterThan(firstSn); // avalanche pays the 24% card more
    expect(av.totalInterestMinor).toBeLessThanOrEqual(sn.totalInterestMinor); // and never costs more interest
  });

  it('a cleared debt’s minimum rolls over to the next one (same total every month until the last)', () => {
    const r = projectPayoff({ ...base, debts: [card, loan], extraMinor: 5_000, strategy: 'snowball' });
    const first = r.months[0]!;
    const secondLast = r.months[r.months.length - 2]!;
    expect(first.paidMinor).toBe(15_000);
    expect(secondLast.paidMinor).toBe(15_000);
  });

  it('a custom order is followed, and unlisted debts go last', () => {
    const r = projectPayoff({ ...base, debts: [card, loan], extraMinor: 20_000, strategy: 'custom', order: ['card'] });
    expect(r.payoffs[0]?.debtId).toBe('card');
  });

  it('says so when the payment never covers the interest', () => {
    const r = projectPayoff({ ...base, debts: [{ id: 'x', name: 'X', balanceMinor: 1_000_000, aprBp: 3000, minimumMinor: 10_000 }], strategy: 'avalanche' });
    expect(r.monthsToFree).toBeNull();
    expect(r.debtFreeDate).toBeNull();
    expect(r.stuck).toEqual(['x']);
  });

  it('the last payment is only what’s left, never more', () => {
    const r = projectPayoff({ ...base, debts: [{ id: 'a', name: 'A', balanceMinor: 12_345, aprBp: 1000, minimumMinor: 5_000 }], strategy: 'snowball' });
    expect(r.months.at(-1)!.lines[0]!.balanceMinor).toBe(0);
    expect(r.months.at(-1)!.paidMinor).toBeLessThanOrEqual(5_000);
  });

  it('extra money saves interest and months compared with minimums only', () => {
    const c = comparePayoff({ ...base, debts: [card, loan], extraMinor: 10_000, strategy: 'avalanche' });
    expect(c.interestSavedMinor).toBeGreaterThan(0);
    expect(c.monthsSaved).toBeGreaterThan(0);
  });

  it('ignores debts with nothing owed', () => {
    const r = projectPayoff({ ...base, debts: [{ ...card, balanceMinor: 0 }], strategy: 'avalanche' });
    expect(r.months).toHaveLength(0);
    expect(r.monthsToFree).toBe(0);
  });
});

describe('minimum-only comparison', () => {
  it('does not recycle a cleared loan payment into a card', () => {
    const result = comparePayoff({ ...base, debts: [{ ...card, aprBp: 0 }, { ...loan, balanceMinor: 1000, aprBp: 0 }], strategy: 'avalanche' });
    expect(result.minimumsOnly.monthsToFree).toBe(20);
    expect(result.plan.monthsToFree).toBe(11);
  });

  it('recalculates a percentage down to a floor and caps the final payment', () => {
    const debt = { ...card, aprBp: 0, minimumMinor: 5000, minimumRateBp: 1000 };
    const { minimumsOnly, plan } = comparePayoff({ ...base, debts: [debt], strategy: 'avalanche' });
    expect(minimumsOnly.months.slice(0, 2).map(m => m.paidMinor)).toEqual([10000, 9000]);
    expect(minimumsOnly.months[8]?.paidMinor).toBe(5000);
    expect(minimumsOnly.months.at(-1)!.paidMinor).toBeLessThanOrEqual(5000);
    expect(minimumsOnly.totalPaidMinor).toBe(100000);
    expect(plan.monthsToFree).toBe(10);
  });
});

it('rounds the share to a minor unit and reconciles interest through the last payment', () => {
  const debt = { ...card, balanceMinor: 100_010, minimumMinor: 2500, minimumRateBp: 500 };
  const result = comparePayoff({ ...base, debts: [debt], strategy: 'avalanche' });
  expect(result.minimumsOnly.months[0]?.paidMinor).toBe(5001);
  for (const projection of [result.minimumsOnly, result.plan]) {
    expect(projection.monthsToFree).not.toBeNull();
    expect(projection.totalPaidMinor).toBe(debt.balanceMinor + projection.totalInterestMinor);
    expect(projection.months.at(-1)?.balanceMinor).toBe(0);
  }
});
