import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { matchName, nameSuggestions } from '@/domain/merchants';

describe('merchant and payer suggestions', () => {
  const setup = () => {
    const b = new Book();
    const a = b.account('Checking', 'checking', 100_000);
    const add = (merchant: string, date: string, categoryId: string, status: 'posted' | 'pending' = 'posted') =>
      b.entry({ type: 'expense', accountId: a.id, amountMinor: 1_000, date, categoryId, merchant, status });
    return { b, a, add };
  };

  it('ranks by use, then recency, merging case and spacing, with the usual category', () => {
    const { b, add } = setup();
    add('Trader Joes', '2026-03-01', 'sys-groceries');
    add('trader  joes', '2026-03-05', 'sys-groceries');
    add('Trader Joes', '2026-03-09', 'sys-dining');
    add('Cafe', '2026-04-01', 'sys-dining');
    add('Gas Co', '2026-02-01', 'sys-transport');
    const s = nameSuggestions(b.state, 'merchant');
    expect(s.map((x) => x.name)).toEqual(['Trader Joes', 'Cafe', 'Gas Co']);
    expect(s[0]).toMatchObject({ count: 3, categoryId: 'sys-groceries', lastDate: '2026-03-09' });
    expect(matchName(s, '  TRADER JOES ')?.name).toBe('Trader Joes');
    expect(matchName(s, 'Trader')).toBeUndefined();
    expect(matchName(s, '')).toBeUndefined();
  });

  it('ignores deleted and void entries, keeps payers separate, and skips split entries for the category', () => {
    const { b, a, add } = setup();
    const gone = add('Ghost', '2026-03-01', 'sys-dining');
    gone.deletedAt = '2026-03-02T00:00:00.000Z';
    const voided = add('Phantom', '2026-03-01', 'sys-dining');
    voided.status = 'void';
    b.entry({ type: 'income', accountId: a.id, amountMinor: 5_000, date: '2026-03-03', categoryId: 'sys-salary', payer: 'Acme' });
    b.entry({ type: 'expense', accountId: a.id, amountMinor: 3_000, date: '2026-03-04', merchant: 'Mart', splits: [{ categoryId: 'sys-groceries', amountMinor: 1_000 }, { categoryId: 'sys-shopping', amountMinor: 2_000 }] });
    expect(nameSuggestions(b.state, 'merchant').map((x) => x.name)).toEqual(['Mart']);
    expect(nameSuggestions(b.state, 'merchant')[0]?.categoryId).toBeNull();
    expect(nameSuggestions(b.state, 'payer')).toMatchObject([{ name: 'Acme', categoryId: 'sys-salary' }]);
  });
});
