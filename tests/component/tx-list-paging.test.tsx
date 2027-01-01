import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { addDays, todayIn } from '@/domain/dates';
import { AccountDetail } from '@/features/accounts/AccountDetail';

const today = todayIn();
let acc = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  acc = await repo.createAccount(db, { name: 'Busy', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2020-01-01' });
  for (let i = 0; i < 135; i++) {
    await repo.addEntry(db, { type: 'expense', accountId: acc, amountMinor: 100 + i, date: addDays(today, -i), categoryId: 'sys-groceries' });
  }
});
afterEach(() => localStorage.clear());

describe('a long list of entries', () => {
  it('draws the first page, then every entry on request', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/accounts/${acc}`]}><UIProvider><LedgerProvider fallback={<p>loading</p>}>
        <Routes><Route path="/accounts/:id" element={<AccountDetail />} /></Routes>
      </LedgerProvider></UIProvider></MemoryRouter>,
    );
    await user.click(await screen.findByRole('button', { name: /Change period,/ }, { timeout: 5000 }));
    await user.click(screen.getByRole('radio', { name: 'Month' }));
    const allDates = await screen.findByRole('button', { name: 'All dates' }, { timeout: 5000 });
    const activity = within(allDates.closest('section')!);
    expect(activity.queryByRole('button', { name: /Show all/ })).toBeNull();
    await user.click(allDates);
    const next = await activity.findByRole('button', { name: 'Show next 60 entries' });
    expect(activity.getAllByText('Groceries')).toHaveLength(60);
    await user.click(next);
    expect(activity.getAllByText('Groceries')).toHaveLength(120);
    await user.click(activity.getByRole('button', { name: 'Show all 135 entries' }));
    expect(activity.getAllByText('Groceries')).toHaveLength(135);
    expect(activity.queryByRole('button', { name: /Show all/ })).toBeNull();
  }, 30_000);
});
