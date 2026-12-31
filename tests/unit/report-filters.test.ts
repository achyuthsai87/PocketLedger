import { expect, it } from 'vitest';
import { Book } from '../helpers';
import { buildItems } from '@/features/transactions/items';
import { matchReport, summarize, type Filters } from '@/features/analytics/reportFilters';
import { customPeriod } from '@/domain/dates';

const date = '2026-12-05';
function fixture() {
  const b = new Book();
  const a = b.account('Checking', 'checking', 50000);
  const c = b.account('Visa', 'credit_card');
  const buy = b.entry({
    type: 'expense',
    accountId: a.id,
    date,
    amountMinor: 6000,
    merchant: 'Market',
    splits: [
      { categoryId: 'sys-groceries', amountMinor: 4000 },
      { categoryId: 'sys-dining', amountMinor: 2000 },
    ],
  });
  buy.tags = ['Trip'];
  buy.recurringOccurrenceId = 'test';
  b.entry({
    type: 'refund',
    accountId: a.id,
    date,
    amountMinor: 1000,
    categoryId: 'sys-dining',
    refundOfId: buy.id,
  });
  b.transfer({ fromAccountId: a.id, toAccountId: c.id, amountMinor: 2000, feeMinor: 100, date });
  b.entry({
    type: 'expense',
    accountId: c.id,
    date,
    amountMinor: 900,
    categoryId: 'sys-groceries',
    status: 'pending',
  });
  const state = b.state;
  const items = buildItems({
    state,
    accountsById: new Map(state.accounts.map((x) => [x.id, x])),
    categoriesById: new Map(state.categories.map((x) => [x.id, x])),
  });
  const report = (f: Filters) =>
    summarize(matchReport(state, items, f, 'USD', 'en-US', date), customPeriod(date, date));
  return { report, a, c };
}
it('counts only matching splits and nets refunds in the selected category', () => {
  const { report } = fixture();
  expect(report({ categories: ['sys-dining'] })).toMatchObject({ expense: 1000, net: -1000 });
  expect(report({ categories: ['sys-dining', 'sys-groceries'], exclude: ['sys-dining'] })).toMatchObject({
    expense: 4000,
    moved: 0,
  });
  expect(report({ categories: ['sys-dining'], kinds: ['expense'] })).toMatchObject({ expense: 2000 });
});
it('combines groups, uses whole purchase amounts, and respects pending status', () => {
  const { report } = fixture();
  const f = {
    types: ['checking'],
    categories: ['sys-groceries'],
    tags: ['trip'],
    merchants: ['Market'],
    frequency: 'recurring',
    days: ['0', '6'],
    min: '60',
    max: '60',
  };
  expect(report(f).expense).toBe(4000);
  expect(report({ ...f, days: ['1'] }).list).toHaveLength(0);
  expect(report({ status: 'pending' }).expense).toBe(900);
  expect(report({ status: 'both' }).expense).toBe(6000);
  expect(report({ min: '100', max: '10' }).list).toHaveLength(0);
});
it('counts transfers once and only allocates fees to the source', () => {
  const { report, a, c } = fixture();
  expect(report({ accounts: [c.id] })).toMatchObject({ expense: 0, moved: 2000 });
  expect(report({ accounts: [a.id, c.id] })).toMatchObject({ expense: 5100, moved: 2000 });
});

it('keeps one purchase and counts only matching items even with identical amounts and categories', () => {
  const b = new Book();
  const accountId = b.account('Wallet', 'cash', 5000).id;
  b.entry({ type: 'expense', accountId, date, amountMinor: 600, merchant: 'Cafe',
    splits: [
      { categoryId: 'sys-dining', amountMinor: 300, note: 'Item 2: Tea' },
      { categoryId: 'sys-dining', amountMinor: 300, note: 'Item 1: Coffee\nTags: Work\nNote: Meeting' },
    ],
  });
  const state = b.state;
  const items = buildItems({
    state,
    accountsById: new Map(state.accounts.map(x => [x.id, x])),
    categoriesById: new Map(state.categories.map(x => [x.id, x])),
  });
  expect(items).toHaveLength(1);
  expect(items[0]?.lines?.map(l => l.name)).toEqual(['Coffee','Tea']);
  expect(items[0]?.search).toContain('meeting');
  const report = (f: Filters) =>
    summarize(matchReport(state, items, f, 'USD', 'en-US', date), customPeriod(date, date));
  expect(report({}).expense).toBe(600);
  expect(report({ tags: ['work'] }).expense).toBe(300);
  expect(report({ categories:['sys-groceries'],tags:['work'] }).expense).toBe(0);
});
