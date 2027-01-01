import { expect, it } from 'vitest';
import { accountHistory } from '@/domain/accountHistory';
import { Book } from '../helpers';

it('tracks debt through a refund and overpayment without counting pending purchases', () => {
  const b = new Book();
  const card = b.account('Card', 'credit_card', -1000);
  const cash = b.account('Cash', 'cash', 5000);
  const purchase = { accountId: card.id, categoryId: 'sys-shopping', amountMinor: 500, date: '2026-01-02' };
  const charge = b.entry({ ...purchase, type: 'expense' });
  b.entry({ ...purchase, type: 'expense', status: 'pending' });
  b.entry({ ...purchase, type: 'refund', date: '2026-01-03', refundOfId: charge.id });
  b.transfer({ fromAccountId: cash.id, toAccountId: card.id, amountMinor: 1200, date: '2026-01-04' });
  const points = accountHistory(b.state, card.id, '2026-01-02', '2026-01-04', true);
  expect(points.map(p => p.value)).toEqual([1500, 1000, -200]);
  expect(points.at(-1)?.change).toBe(-1700);
});

it('keeps exact endpoints for a single day and a multi-year history', () => {
  const b = new Book();
  const { id } = b.account('Cash', 'cash', 5000);
  b.entry({ accountId: id, type: 'expense', categoryId: 'sys-shopping', date: '2029-01-01', amountMinor: 123 });
  const history = (end: string) => accountHistory(b.state, id, '2026-01-01', end, false);
  expect(history('2026-01-01')).toEqual([{ date: '2026-01-01', value: 5000, change: 0 }]);
  const points = history('2029-01-01');
  expect(points).toHaveLength(366);
  expect(points.at(-1)).toEqual({ date: '2029-01-01', value: 4877, change: -123 });
});

it.each(['2026-01-01', '2026-01-02'])('rejects overflow in a bucket or rolling balance on %s', date => {
  const b = new Book();
  const { id } = b.account('Cash', 'cash', -Number.MAX_SAFE_INTEGER);
  b.entry({ type: 'expense', accountId: id, categoryId: 'sys-shopping', date, amountMinor: 1 });
  expect(() => accountHistory(b.state, id, '2026-01-01', '2026-01-02', false)).toThrow(/too large/);
});

it('rejects an unsafe change even when each individual balance fits', () => {
  const b = new Book();
  const { id } = b.account('Cash', 'cash', 1);
  for (const date of ['2026-01-02', '2026-01-03']) {
    b.entry({ type: 'expense', accountId: id, categoryId: 'sys-shopping', date, amountMinor: 2 ** 52 });
  }
  expect(() => accountHistory(b.state, id, '2026-01-01', '2026-01-03', false)).toThrow(/too large/);
});
