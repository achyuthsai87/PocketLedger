import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useEntrySuggestions } from '@/features/transactions/useEntrySuggestions';
import { Book } from '../helpers';

it('keeps the first posted expense on a date tie and ignores newer deleted and pending entries', () => {
  const book = new Book();
  const first = book.account('First', 'checking');
  const second = book.account('Second', 'cash');
  const draft = { type: 'expense' as const, accountId: second.id, amountMinor: 250,
    merchant: 'Market', categoryId: 'sys-groceries', date: '2026-03-03' };
  book.entry({ ...draft, date: '2026-02-01' });
  book.entry({ ...draft, accountId: first.id });
  book.entry(draft);
  book.entry({ ...draft, status: 'pending', date: '2026-03-04' });
  book.entry({ ...draft, date: '2026-03-05' }).deletedAt = '2026-03-06T00:00:00.000Z';
  const { result, rerender } = renderHook((name: string) =>
    useEntrySuggestions(book.state, name, book.state.accounts, undefined), { initialProps: 'mar' });
  expect(result.current.preferred).toBeUndefined();
  rerender('  MARKET ');
  expect(result.current.preferred?.id).toBe(first.id);
});

it('prioritizes explicit merchant rules and never suggests an archived account', () => {
  const book = new Book();
  const usual = book.account('Usual', 'checking');
  const override = book.account('Override', 'cash');
  book.entry({ type: 'expense', accountId: usual.id, amountMinor: 100,
    merchant: 'Store', categoryId: 'sys-dining', date: '2026-03-01' });
  const rules = [{ merchant: 'STORE', account: override.id, category: 'sys-groceries' }];
  const { result, rerender } = renderHook((archived: boolean) =>
    useEntrySuggestions(book.state, 'Store', [usual, { ...override, isArchived: archived }], rules),
    { initialProps: false });
  expect(result.current.preferred?.id).toBe(override.id);
  expect(result.current.preferredCategory?.id).toBe('sys-groceries');
  rerender(true);
  expect(result.current.preferred).toBeUndefined();
});
