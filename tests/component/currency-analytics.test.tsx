import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { todayIn } from '@/domain/dates';
import { Analytics } from '@/features/analytics/Analytics';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => localStorage.clear());

describe('Analytics in other currencies', () => {
  it('has no picker with one currency; with two, reports each on its own without converting', async () => {
    const db = getDb();
    const usd = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    await repo.addEntry(db, { type: 'expense', accountId: usd, amountMinor: 2_500, date: todayIn(), categoryId: 'sys-groceries' });
    const { unmount } = render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Analytics /></LedgerProvider></UIProvider></MemoryRouter>);
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'Spending' }));
    expect(await screen.findByText(/Groceries · 100%/)).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'EUR' })).toBeNull();
    unmount();

    const eur = await repo.createAccount(db, { name: 'Euro', accountType: 'checking', currencyCode: 'EUR', openingBalanceMinor: 50_000, openingDate: '2020-01-01' });
    await repo.addEntry(db, { type: 'expense', accountId: eur, amountMinor: 4_000, date: todayIn(), categoryId: 'sys-dining' });
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Analytics /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Spending' }));
    expect((await screen.findAllByText('$25.00')).length).toBeGreaterThan(0);
    await user.click(await screen.findByRole('button', { name: 'Filters and reports' }));
    await user.click(await screen.findByRole('radio', { name: 'EUR' }));
    expect((await screen.findAllByText('€40.00')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('$25.00')).toHaveLength(0);
  }, 20_000);
});
