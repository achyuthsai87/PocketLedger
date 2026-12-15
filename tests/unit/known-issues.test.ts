import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { upcomingPayments } from '@/domain/debt';

const TODAY = '2026-12-10';
const card = (b: Book, owed: number) => {
  const c = b.account('Visa', 'credit_card', 0, { debt: { aprBp: 2400, minimumPaymentMinor: 2_500, paymentDueDay: 20 } });
  if (owed) b.entry({ type: 'expense', accountId: c.id, amountMinor: owed, date: '2026-12-01', categoryId: 'sys-shopping' });
  return c;
};

describe('card reminders from the usual due day', () => {
  it('are not shown for a card that owes nothing', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    card(b, 0);
    expect(upcomingPayments({ ...b.state, statements: [] }, TODAY, 5)).toEqual([]);
  });
  it('are shown while something is owed, and never ask for more than is owed', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    card(b, 1_000);
    const r = upcomingPayments({ ...b.state, statements: [] }, TODAY, 5);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ source: 'estimate', dueDate: '2026-12-20', amountMinor: 1_000 });
    const b2 = new Book();
    b2.account('Checking', 'checking', 100_000);
    card(b2, 90_000);
    expect(upcomingPayments({ ...b2.state, statements: [] }, TODAY, 5)[0]!.amountMinor).toBe(2_500);
  });
});
