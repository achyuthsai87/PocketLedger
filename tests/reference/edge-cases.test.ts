/**
 * Edge cases worked out by hand (cents): a refund against a card bill, pay and spending on the same day,
 * a late paycheck, payments that land on the same day, and due dates in February of leap and common years.
 */
import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { statementProgress, upcomingPayments } from '@/domain/debt';
import { balancesByAccount } from '@/domain/ledger';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import type { RecurringRule } from '@/domain/types';

const input = (b: Book, today: string, extra: Partial<SafeToSpendInput> = {}): SafeToSpendInput => ({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, ...extra,
});
const line = (r: ReturnType<typeof safeToSpend>, key: string) => r.lines.find((l) => l.key === key)?.amountMinor ?? 0;

describe('a refund on a card is a credit, not a payment', () => {
  // Bill of 200.00 (minimum 50.00) closed Nov 25. A 100.00 refund arrives Dec 2: the card now owes 100.00,
  // but the issuer still expects the 50.00 minimum as a payment by Dec 14.
  function card() {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 300_000);
    const c = b.account('Card', 'credit_card', 0, { openingDate: '2026-11-01' });
    const shoes = b.entry({ type: 'expense', accountId: c.id, amountMinor: 20_000, date: '2026-11-20', categoryId: 'sys-shopping' });
    const st = b.statement({ accountId: c.id, statementDate: '2026-11-25', dueDate: '2026-12-14', statementBalanceMinor: 20_000, minimumPaymentMinor: 5_000 });
    b.entry({ type: 'refund', accountId: c.id, amountMinor: 10_000, date: '2026-12-02', categoryId: 'sys-shopping', refundOfId: shoes.id });
    return { b, chk, c, st };
  }

  it('lowers what the card owes but leaves the minimum due', () => {
    const { b, c, st } = card();
    expect(balancesByAccount(b.state, { asOf: '2026-12-10' }).get(c.id)).toBe(-10_000);
    const p = statementProgress(st, b.state, '2026-12-10', 5);
    expect({ paid: p.paidMinor, minimumLeft: p.remainingMinimumMinor, status: p.status }).toEqual({ paid: 0, minimumLeft: 5_000, status: 'due' });
    expect(upcomingPayments(b.state, '2026-12-10', 5).find((x) => x.accountId === c.id)?.amountMinor).toBe(5_000);
  });

  it('a 50.00 payment then meets the minimum', () => {
    const { b, chk, c, st } = card();
    b.transfer({ fromAccountId: chk.id, toAccountId: c.id, amountMinor: 5_000, date: '2026-12-11' });
    expect(statementProgress(st, b.state, '2026-12-12', 5).remainingMinimumMinor).toBe(0);
  });
});

describe('Safe to spend around payday', () => {
  it('pay and spending recorded on the same day both count, and payday moves to next month', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 50_000);
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 400_000, date: '2026-12-10', categoryId: 'sys-salary' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100_000, date: '2026-12-10', categoryId: 'sys-housing' });
    const r = safeToSpend(input(b, '2026-12-10', { payday: { frequency: 'monthly', days: [10], weekend: 'same' } }));
    expect(r.spendableMinor).toBe(350_000);
    expect(r.payday).toBe('2027-01-10');
    expect(r.latePayday).toBeNull();
  });

  it('a paycheck that hasn’t arrived is flagged and not counted', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 50_000, { openingDate: '2026-10-01' });
    b.entry({ type: 'income', accountId: chk.id, amountMinor: 400_000, date: '2026-11-15', categoryId: 'sys-salary' });
    const r = safeToSpend(input(b, '2026-12-17', { payday: { frequency: 'monthly', days: [15], weekend: 'same' } }));
    expect(r.latePayday).toBe('2026-12-15');
    expect(r.spendableMinor).toBe(450_000);
    expect(r.limitations.some((l) => l.includes('isn’t recorded yet'))).toBe(true);
  });

  it('a card minimum, a loan installment and rent due the same day are each held back once', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 300_000);
    const c = b.account('Card', 'credit_card', -20_000);
    b.statement({ accountId: c.id, statementDate: '2026-11-25', dueDate: '2026-12-14', statementBalanceMinor: 20_000, minimumPaymentMinor: 5_000 });
    b.account('Car loan', 'auto_loan', -500_000, { debt: { minimumPaymentMinor: 30_000, paymentFrequency: 'monthly', nextPaymentDate: '2026-12-14' } });
    const rent: RecurringRule = { id: 'rent', name: 'Rent', kind: 'expense', amountMinor: 100_000, frequency: 'monthly', startDate: '2026-12-14', accountId: chk.id, categoryId: 'sys-housing', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW };
    const r = safeToSpend(input(b, '2026-12-10', { recurring: [rent], payday: { frequency: 'monthly', days: [15], weekend: 'same' } }));
    expect({ payments: line(r, 'payments'), bills: line(r, 'bills') }).toEqual({ payments: 35_000, bills: 100_000 });
    expect(r.restOfMonthMinor).toBe(300_000 - 35_000 - 100_000);
  });
});

describe('due dates in February', () => {
  const owing = (today: string) => {
    const b = new Book();
    b.account('Card', 'credit_card', -40_000, { openingDate: '2026-01-01', debt: { minimumPaymentMinor: 2_500, paymentDueDay: 30 } });
    return upcomingPayments(b.state, today, 5)[0]!;
  };
  it('a due day of the 30th falls on Feb 28 in a common year and Feb 29 in a leap year, then back to the 30th', () => {
    expect(owing('2027-02-10').dueDate).toBe('2027-02-28');
    expect(owing('2028-02-10').dueDate).toBe('2028-02-29');
    expect(owing('2028-03-01').dueDate).toBe('2028-03-30');
  });
});
