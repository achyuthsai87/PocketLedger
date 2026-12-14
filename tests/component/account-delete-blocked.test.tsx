import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { ConfirmHost, Toaster } from '@/components/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { deleteRule, saveRule } from '@/data/recurring';
import { addDays, todayIn } from '@/domain/dates';
import { AccountDetail } from '@/features/accounts/AccountDetail';

const today = todayIn();
let spare = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  spare = await repo.createAccount(db, { name: 'Spare', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());

const renderScreen = () => render(
  <MemoryRouter initialEntries={[`/accounts/${spare}`]}><UIProvider><LedgerProvider fallback={<p>loading</p>}>
    <Routes><Route path="/accounts/:id" element={<AccountDetail />} /><Route path="/accounts" element={<p>Accounts list</p>} /></Routes>
    <ConfirmHost /><Toaster />
  </LedgerProvider></UIProvider></MemoryRouter>,
);

describe('deleting an account that a recurring rule uses', () => {
  it('explains why it can’t be deleted, and changes nothing', async () => {
    await saveRule(getDb(), { name: 'Gym', kind: 'expense', accountId: spare, amountMinor: 4_500, categoryId: 'sys-health', frequency: 'monthly', startDate: addDays(today, 3) }, { today });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Delete account/ }));
    expect(await screen.findByText(/Can’t delete: a recurring rule uses this account \(“Gym”\)\. Edit or delete it under Bills & recurring first\./)).toBeInTheDocument();
    expect(screen.queryByText('Accounts list')).toBeNull();
    expect(await getDb().accounts.get(spare)).toBeTruthy();
    expect(await getDb().recurring.count()).toBe(1);
  }, 20_000);

  it('deletes normally once no rule uses the account', async () => {
    const id = await saveRule(getDb(), { name: 'Gym', kind: 'expense', accountId: spare, amountMinor: 4_500, categoryId: 'sys-health', frequency: 'monthly', startDate: addDays(today, 3) }, { today });
    await deleteRule(getDb(), id);
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /Delete account/ }));
    const confirm = await screen.findAllByRole('button', { name: /^Delete/ });
    await user.click(confirm[confirm.length - 1]!);
    await waitFor(async () => expect(await getDb().accounts.get(spare)).toBeUndefined());
  }, 20_000);
});
