import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveRule } from '@/data/recurring';
import { saveBudget } from '@/data/plans';
import { addDays, DEFAULT_PERIOD_PREFS, todayIn } from '@/domain/dates';
import { Home } from '@/features/home/Home';

const today = todayIn();
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => localStorage.clear());

const amount = (card: HTMLElement) => card.querySelector('.hero-amount')?.textContent;
const working = (card: HTMLElement) => fireEvent.click(within(card).getByRole('button', { name: /How it’s calculated/ }));
const renderHome = () => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Home /></LedgerProvider></UIProvider></MemoryRouter>);

describe('Home: safe to spend and priorities', () => {
  it('shows what is left after a planned bill, explains the working, and flags a bill that is overdue', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 900_000, openingDate: '2020-01-01' });
    await saveRule(db, { name: 'Phone', kind: 'expense', accountId: chk, amountMinor: 6_000, categoryId: 'sys-utilities', frequency: 'monthly', startDate: addDays(today, -1), endDate: today }, { today });
    renderHome();
    const card = (await screen.findByRole('heading', { name: 'Safe to spend' })).closest('section')!;
    expect(amount(card)).toBe('$940.00'); // 1,000 checking − 60 bill; savings are not spendable
    working(card);
    expect(within(card).getByText('= Safe to spend')).toBeInTheDocument();
    expect(await screen.findByText('Phone is overdue')).toBeInTheDocument();
  });

  it('holds back an essentials budget but only mentions an extras budget, so it does not make the figure needlessly low', async () => {
    const db = getDb();
    await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    const opts = { today, prefs: DEFAULT_PERIOD_PREFS };
    await saveBudget(db, { categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly', amountMinor: 30_000 }, opts);
    await saveBudget(db, { categoryId: 'sys-dining', currencyCode: 'USD', period: 'monthly', amountMinor: 20_000 }, opts);
    renderHome();
    const card = (await screen.findByRole('heading', { name: 'Safe to spend' })).closest('section')!;
    expect(amount(card)).toBe('$700.00'); // 1,000 − 300 groceries; the 200 dining budget is not held back
    working(card);
    expect(within(card).getByText(/budgets for extras have \$200\.00 left/)).toBeInTheDocument();
    expect(within(card).getByText(/plan on \$500\.00/)).toBeInTheDocument();
  }, 20_000);

  it('shows a shortfall rather than a positive number when bills exceed the money', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 10_000, openingDate: '2020-01-01' });
    await saveRule(db, { name: 'Rent', kind: 'expense', accountId: chk, amountMinor: 50_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: addDays(today, -1), endDate: today }, { today });
    renderHome();
    const card = (await screen.findByRole('heading', { name: 'Safe to spend' })).closest('section')!;
    expect(amount(card)).toBe('−$400.00');
    expect(card).toHaveClass('short');
    expect(within(card).getAllByText('Short').length).toBeGreaterThan(0);
  });

  it('explains missing spendable accounts without treating savings as cash', async () => {
    await repo.createAccount(getDb(), { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 50_000, openingDate: '2020-01-01' });
    renderHome();
    await screen.findByText('Available cash');
    const card = screen.getByRole('region', { name: 'Safe to spend' });
    expect(card).toHaveTextContent('checking or cash account in USD');
    expect(card).not.toHaveTextContent('$');
    expect(within(card).getByRole('link', { name: 'Manage accounts' })).toHaveAttribute('href', '/accounts');
  });
});
