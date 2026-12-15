import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveRule } from '@/data/recurring';
import { addDays, todayIn } from '@/domain/dates';
import { Home } from '@/features/home/Home';

const today = todayIn();
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => localStorage.clear());

const renderHome = () => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Home /></LedgerProvider></UIProvider></MemoryRouter>);

describe('Home: safe to spend and priorities', () => {
  it('shows what is left after a planned bill, explains the working, and flags a bill that is overdue', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 900_000, openingDate: '2020-01-01' });
    await saveRule(db, { name: 'Phone', kind: 'expense', accountId: chk, amountMinor: 6_000, categoryId: 'sys-utilities', frequency: 'monthly', startDate: addDays(today, -1) }, { today });
    renderHome();
    const card = (await screen.findByRole('heading', { name: 'Safe to spend' })).closest('section')!;
    expect(within(card).getAllByText('$940.00')[0]).toHaveClass('text-[34px]'); // 1,000 checking − 60 bill; savings are not spendable
    expect(within(card).getByText(/How this was worked out/)).toBeInTheDocument();
    expect(await screen.findByText('Phone is overdue')).toBeInTheDocument();
  });

  it('shows a shortfall rather than a positive number when bills exceed the money', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 10_000, openingDate: '2020-01-01' });
    await saveRule(db, { name: 'Rent', kind: 'expense', accountId: chk, amountMinor: 50_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: addDays(today, -1) }, { today });
    renderHome();
    const card = (await screen.findByRole('heading', { name: 'Safe to spend' })).closest('section')!;
    expect(within(card).getAllByText('−$400.00')[0]).toHaveClass('text-bad');
    expect(within(card).getAllByText('Short').length).toBeGreaterThan(0);
  });

  it('shows no safe-to-spend card without a checking or cash account', async () => {
    await repo.createAccount(getDb(), { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 50_000, openingDate: '2020-01-01' });
    renderHome();
    await screen.findByText('Cash and bank');
    expect(screen.queryByRole('heading', { name: 'Safe to spend' })).toBeNull();
  });
});
