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

describe('deleting an account that has entries', () => {
  it('warns what goes and which other balances change, then removes the account and its entries for good', async () => {
    const db = getDb();
    const savings = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    await repo.addEntry(db, { type: 'expense', accountId: spare, amountMinor: 2_500, date: today, categoryId: 'sys-groceries' });
    await repo.addTransfer(db, { fromAccountId: savings, toAccountId: spare, amountMinor: 50_000, date: today });
    const user = userEvent.setup();
    renderScreen();
    expect(await screen.findByText(/Deleting also deletes this account’s entries for good/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /Delete account/ }));
    expect(await screen.findByText('Delete Spare and its entries?')).toBeInTheDocument();
    expect(screen.getByText(/2 entries in Spare will be deleted for good/)).toBeInTheDocument();
    expect(screen.getByText(/Savings: balance goes up by \$500\.00/)).toBeInTheDocument();
    const go = screen.getByRole('button', { name: 'Delete for good' });
    expect(go).toBeDisabled();
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(go);
    expect(await screen.findByText('Accounts list')).toBeInTheDocument();
    expect(await db.accounts.get(spare)).toBeUndefined();
    const left = await db.postings.toArray();
    expect(left.some((p) => p.ledgerId === spare)).toBe(false);
    // Savings keeps only its opening balance: the transfer went with Spare.
    expect(left.filter((p) => p.ledgerId === savings).reduce((s, p) => s + p.amountMinor, 0)).toBe(100_000);
    expect(await db.entries.count()).toBe(1);
  }, 20_000);
});
