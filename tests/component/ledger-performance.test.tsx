import { expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { LedgerProvider, useLedger } from '@/app/ledger';
import { getDb } from '@/data/db';
import { saveBudget } from '@/data/plans';
import * as repo from '@/data/repo';
import { todayIn, DEFAULT_PERIOD_PREFS } from '@/domain/dates';
import { activityItems } from '@/features/transactions/items';

it('keeps the journal, balances and rows across budget edits and refreshes them together on posting', async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  const today = todayIn();
  const accountId = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD',
    openingBalanceMinor: 5000, openingDate: '2020-01-01' });
  const { result } = renderHook(useLedger, {
    wrapper: ({ children }) => <LedgerProvider fallback={null}>{children}</LedgerProvider>,
  });
  await waitFor(() => expect(result.current?.balances.get(accountId)).toBe(5000));
  const initial = result.current;
  const rows = activityItems(initial);
  await saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 2000 },
    { today, prefs: DEFAULT_PERIOD_PREFS });
  await waitFor(() => expect(result.current.plans.budgets).toHaveLength(1));
  expect(result.current.state).toBe(initial.state);
  expect(result.current.balances).toBe(initial.balances);
  expect(activityItems(result.current)).toBe(rows);
  await repo.addEntry(db, { type: 'expense', accountId, amountMinor: 350, date: today, categoryId: 'sys-dining' });
  await waitFor(() => expect(result.current.balances.get(accountId)).toBe(4650));
  expect(activityItems(result.current)).toHaveLength(1);
  expect(rows).toHaveLength(0);
});
