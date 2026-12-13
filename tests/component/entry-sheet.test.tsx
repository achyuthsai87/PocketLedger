import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { EntrySheet } from '@/features/transactions/EntrySheet';
import { readable } from '../helpers';

/** Transactions the person recorded (opening balances are bookkeeping). */
const recorded = async () => (await getDb().entries.toArray()).filter((e) => e.kind !== 'opening');
const linesOf = async (entryId: string) => readable(await getDb().postings.where('entryId').equals(entryId).toArray());

let checking = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  checking = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
});
afterEach(() => localStorage.clear());

function renderSheet(onClose = vi.fn()) {
  render(
    <UIProvider>
      <LedgerProvider fallback={<p>loading</p>}>
        <EntrySheet onClose={onClose} />
      </LedgerProvider>
    </UIProvider>,
  );
  return onClose;
}

describe('add entry sheet', () => {
  it('shows an inline error for too many decimals and keeps what was typed', async () => {
    const user = userEvent.setup();
    renderSheet();
    const amount = await screen.findByLabelText('Amount', { selector: 'input' });
    await user.type(amount, '12.345');
    await user.selectOptions(screen.getByLabelText('Paid from'), checking);
    await user.click(screen.getByRole('button', { name: 'Groceries' }));
    await user.click(screen.getByRole('button', { name: 'Add expense' }));
    expect(await screen.findByText('USD allows 2 decimal places.')).toBeInTheDocument();
    expect(amount).toHaveValue('12.345');
    expect(await recorded()).toHaveLength(0);
  });

  it('saves exactly once even when the button is tapped twice', async () => {
    const user = userEvent.setup();
    const onClose = renderSheet();
    await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '12.34');
    await user.selectOptions(screen.getByLabelText('Paid from'), checking);
    await user.click(screen.getByRole('button', { name: 'Groceries' }));
    const add = screen.getByRole('button', { name: 'Add expense' });
    await user.dblClick(add);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const entries = await recorded();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'expense', status: 'posted' });
    // Debit Groceries, credit Checking: the double-entry record of the purchase.
    expect(await linesOf(entries[0]!.id)).toEqual([['sys-groceries', 1234], [checking, -1234]]);
  });

  it('records a transfer as one balanced entry, not income plus expense', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(await screen.findByRole('radio', { name: 'Transfer' }));
    await user.type(screen.getByLabelText('Amount', { selector: 'input' }), '250');
    await user.selectOptions(screen.getByLabelText('From'), checking);
    const savings = (await getDb().accounts.toArray()).find((a) => a.name === 'Savings')!.id;
    await user.selectOptions(screen.getByLabelText('To'), savings);
    await user.click(screen.getByRole('button', { name: 'Add transfer' }));
    await waitFor(async () => expect(await recorded()).toHaveLength(1));
    const [t] = await recorded();
    expect(t!.kind).toBe('transfer');
    expect(await linesOf(t!.id)).toEqual([[savings, 25_000], [checking, -25_000]]);
  });

  it('blocks a split whose parts do not add up', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '60');
    await user.selectOptions(screen.getByLabelText('Paid from'), checking);
    await user.click(screen.getByRole('switch', { name: /Split across categories/ }));
    await user.selectOptions(screen.getByLabelText('Part 1 category'), 'sys-groceries');
    await user.selectOptions(screen.getByLabelText('Part 2 category'), 'sys-household');
    await user.type(screen.getByLabelText('Part 1 amount'), '40');
    await user.type(screen.getByLabelText('Part 2 amount'), '10');
    expect(screen.getByText(/left to assign/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add expense' }));
    expect(await screen.findByText('The parts must add up exactly to the total.')).toBeInTheDocument();
    expect(await recorded()).toHaveLength(0);
  });
});
