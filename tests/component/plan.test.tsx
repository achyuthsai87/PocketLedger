import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider, useUI } from '@/app/ui';
import { saveRule } from '@/data/recurring';
import { addDays, todayIn } from '@/domain/dates';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { Budget } from '@/features/budget/Budget';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
});
afterEach(() => localStorage.clear());

const journalSize = async () => (await getDb().entries.count()) + (await getDb().postings.count());

describe('Plan tab', () => {
  it('identifies the history behind the forecast daily average', async () => {
    const db = getDb();
    const [checking] = await db.accounts.toArray();
    const date = addDays(todayIn().slice(0, 7) + '-01', -1);
    await repo.addEntry(db, { type: 'expense', accountId: checking!.id, categoryId: 'sys-groceries', amountMinor: Number(date.slice(-2)) * 1000 - 1000, date });
    await repo.addEntry(db, { type: 'expense', accountId: checking!.id, categoryId: 'sys-groceries', amountMinor: 1000, date: date.slice(0, 7) + '-01' });
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Budget /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Cash flow' }));
    expect(await screen.findByText(/The forecast uses your average everyday spending/)).toHaveTextContent('$10.00 a day over the last completed month');
  });


  it('shows the planning cards, answers “before you buy” without writing anything, and explains an empty emergency fund', async () => {
    await repo.createAccount(getDb(), { name: 'Wallet', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 1000, openingDate: '2026-01-01' });
    const card = await repo.createAccount(getDb(), { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Budget /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Cash flow' }));
    expect(await screen.findByText('Emergency fund')).toBeInTheDocument();
    expect(screen.getByText(/no completed month of essential spending/i)).toBeInTheDocument();
    expect(screen.getByText('Sinking funds')).toBeInTheDocument();
    expect(screen.getByText('Lowest point ahead')).toBeInTheDocument();
    expect(screen.getByText('Coming up')).toBeInTheDocument();
    const before = await journalSize();
    await user.click(screen.getByLabelText('Price'));
    await user.paste('400');
    await waitFor(() => expect(screen.getByText(/Safe to spend goes from/)).toBeInTheDocument());
    expect(screen.getByText(/Safe to spend goes from \$1,010\.00 to \$610\.00/)).toBeInTheDocument();
    expect(screen.getByText('Fits comfortably')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Price'));
    await user.click(screen.getByLabelText('Price'));
    await user.paste('950');
    expect(await screen.findByText('Fits, but it’s tight')).toBeInTheDocument();
    const picker = screen.getByLabelText('Pay with');
    await user.selectOptions(picker, 'Wallet · Cash');
    expect(screen.getByText('Wallet is $940.00 short.')).toBeInTheDocument();
    expect(screen.getByText('More than you can spare')).toBeInTheDocument();
    await user.selectOptions(picker, card);
    expect(await screen.findByText(/comes off safe to spend right away/)).toBeInTheDocument();
    expect(await journalSize()).toBe(before);
  }, 20_000);

  it('a bill that takes checking below zero shows the lowest point, and “use your savings” only opens a filled-in transfer', async () => {
    const db = getDb();
    const today = todayIn();
    const [checking] = await db.accounts.toArray();
    const savings = await repo.createAccount(db, { name: 'Ally Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2026-01-01' });
    await saveRule(db, { name: 'Rent', kind: 'expense', accountId: checking!.id, amountMinor: 200_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: addDays(today, 3), endDate: addDays(today, 10) }, { today });
    let opened: unknown = null;
    function Probe() { opened = useUI().sheet; return null; }
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Budget /><Probe /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Cash flow' }));
    expect(await screen.findByText(/^Tight in /)).toBeInTheDocument();
    expect(document.querySelector('.hero-amount')?.textContent).toBe('−$1,000.00');
    expect(screen.getByText(/Rent lands before then/)).toBeInTheDocument();
    const before = await journalSize();
    await user.click(screen.getByRole('button', { name: 'Move $1,000.00 to Checking' }));
    expect(opened).toEqual({ kind: 'entry', init: { mode: 'transfer', accountId: savings, toAccountId: checking!.id, amount: '1000.00' } });
    expect(await journalSize()).toBe(before);
  }, 20_000);

  it('the SIP calculator projects a monthly amount and a target, and records nothing', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Budget /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Cash flow' }));
    const before = await journalSize();
    expect(screen.queryByRole('combobox', { name: 'Pay with' })).toBeNull();
    await user.click(await screen.findByLabelText('Invest each month'));
    await user.paste('100');
    await user.clear(screen.getByLabelText('Yearly return, %'));
    await user.type(screen.getByLabelText('Yearly return, %'), '0');
    expect(await screen.findByText(/You’d put in \$12,000\.00 over 120 months/)).toBeInTheDocument();
    await user.click(screen.getByLabelText('A target to reach (optional)'));
    await user.paste('24000');
    expect(await screen.findByText(/about \$200\.00 a month/)).toBeInTheDocument();
    expect(await journalSize()).toBe(before);
  }, 20_000);
});
