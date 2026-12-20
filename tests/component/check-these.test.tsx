import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveRule } from '@/data/recurring';
import { addDays, addMonths, todayIn } from '@/domain/dates';
import { Home } from '@/features/home/Home';
import { Recurring } from '@/features/recurring/Recurring';

const today = todayIn();
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
const renderScreen = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}</LedgerProvider></UIProvider></MemoryRouter>);

describe('Bill questions', () => {
  it('asks whether a pending payment is a bill, and yes links them', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
    const id = await saveRule(db, { name: 'Rent', kind: 'expense', accountId: chk, amountMinor: 120_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: addDays(today, 3) }, { today });
    const paid = await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 118_000, date: addDays(today, 1), categoryId: 'sys-housing', merchant: 'Landlord', status: 'pending' });
    renderScreen(<Home />);
    expect(await screen.findByText('Is this pending $1,180.00 “Landlord” your Rent?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, it’s Rent' }));
    await waitFor(() => expect(screen.queryByText(/your Rent\?/)).not.toBeInTheDocument());
    expect((await db.recurring.get(id))!.handled).toEqual([{ date: addDays(today, 3), outcome: 'posted', entryId: paid }]);
  });

  it('suggests a payee paid by hand each month, and “Not a bill” stops it', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
    for (const back of [3, 2, 1]) await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 9_000, date: addMonths(today, -back), categoryId: 'sys-utilities', merchant: 'City Power' });
    renderScreen(<Recurring />);
    expect(await screen.findByText('City Power looks like a monthly bill. Add it to Bills?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Not a bill' }));
    await waitFor(() => expect(screen.queryByText(/City Power looks like/)).not.toBeInTheDocument());
    expect(await db.recurring.count()).toBe(0);
  });
});
