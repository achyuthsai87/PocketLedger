import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { Toaster } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { balancesByAccount } from '@/domain/ledger';
import { addDays, todayIn } from '@/domain/dates';
import { AdjustSheet, StatementSheet } from '@/features/accounts/StatementSheet';

const today = todayIn();
let chk = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());

const wrap = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}<Toaster /></LedgerProvider></UIProvider></MemoryRouter>);
const bal = async (id: string) => balancesByAccount(await repo.loadState(getDb())).get(id);

describe('Reconcile sheet', () => {
  it('shows the difference before anything is saved', async () => {
    const user = userEvent.setup();
    wrap(<AdjustSheet accountId={chk} onClose={vi.fn()} />);
    await user.type(await screen.findByLabelText('Balance per your bank', { selector: 'input' }), '990');
    expect(await screen.findByText('$10.00 will be adjusted')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Record adjustment of $10.00' })).toBeEnabled();
    expect(await getDb().entries.filter((e) => e.kind === 'adjustment').count()).toBe(0);
  });

  it('a pending charge your bank already posted is cleared, not turned into an adjustment', async () => {
    await repo.addEntry(getDb(), { type: 'expense', accountId: chk, amountMinor: 5_000, date: addDays(today, -2), categoryId: 'sys-dining', status: 'pending', description: 'Cafe' });
    const user = userEvent.setup();
    const onClose = vi.fn();
    wrap(<AdjustSheet accountId={chk} onClose={onClose} />);
    await user.type(await screen.findByLabelText('Balance per your bank', { selector: 'input' }), '950');
    expect(await screen.findByText('$50.00 will be adjusted')).toBeInTheDocument(); // not yet ticked: it would be absorbed
    await user.click(screen.getByRole('checkbox', { name: /Cafe/ }));
    expect(await screen.findByText('None')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark cleared' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await getDb().entries.filter((e) => e.kind === 'adjustment').count()).toBe(0);
    expect(await bal(chk)).toBe(95_000);
  });

  it('does nothing when it already matches', async () => {
    const user = userEvent.setup();
    wrap(<AdjustSheet accountId={chk} onClose={vi.fn()} />);
    await user.type(await screen.findByLabelText('Balance per your bank', { selector: 'input' }), '1000');
    expect(await screen.findByRole('button', { name: 'Already matches' })).toBeDisabled();
  });
});

describe('Statement check', () => {
  it('compares the statement with the books and records the interest once', async () => {
    const db = getDb();
    const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -40_000, openingDate: '2020-01-01' });
    const id = await repo.saveStatement(db, { accountId: card, statementDate: addDays(today, -10), statementBalanceMinor: 41_000, minimumPaymentMinor: 2_500, dueDate: addDays(today, 15), interestChargedMinor: 1_000, feesChargedMinor: 0 });
    const user = userEvent.setup();
    wrap(<StatementSheet accountId={card} id={id} onClose={vi.fn()} />);
    const section = await screen.findByRole('region', { name: 'Check against your records' });
    expect(section).toHaveTextContent('$10.00 less than the statement');
    await user.click(screen.getByRole('button', { name: 'Record interest' }));
    await waitFor(async () => expect(await bal(card)).toBe(-41_000));
    // The database commit can finish before Dexie's live query updates React.
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Check against your records' })).toHaveTextContent('Matches');
      expect(screen.queryByRole('button', { name: 'Record interest' })).toBeNull();
    });
  });
});
