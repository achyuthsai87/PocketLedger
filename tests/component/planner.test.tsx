import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { Planner } from '@/features/debt/Planner';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => localStorage.clear());

const renderPlanner = () => render(
  <MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Planner /></LedgerProvider></UIProvider></MemoryRouter>,
);

describe('Debt payoff planner', () => {
  it('says there is nothing to pay off with no debts', async () => {
    renderPlanner();
    expect(await screen.findByText('Nothing to pay off')).toBeInTheDocument();
  });

  it('uses the recorded rate and minimum, and shows how extra money changes the estimate', async () => {
    await repo.createAccount(getDb(), {
      name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -100_000, openingDate: '2026-01-01',
      debt: { aprBp: 0, minimumPaymentMinor: 10_000, interestMethod: 'unknown' },
    });
    const user = userEvent.setup();
    renderPlanner();
    expect(await screen.findByText('10 months')).toBeInTheDocument(); // $1,000 at 0% paying $100 a month
    await user.type(screen.getByLabelText(/Extra each month/, { selector: 'input' }), '100');
    expect(await screen.findByText('5 months')).toBeInTheDocument();
    expect(screen.getByText(/5 months sooner/)).toBeInTheDocument();
    expect(screen.getByText(/An estimate, not a promise/)).toBeInTheDocument();
  });

  it('asks for a missing rate instead of guessing, and never changes the account', async () => {
    const id = await repo.createAccount(getDb(), { name: 'Loan', accountType: 'personal_loan', currencyCode: 'USD', openingBalanceMinor: -50_000, openingDate: '2026-01-01', debt: { minimumPaymentMinor: 5_000, interestMethod: 'unknown' } });
    const user = userEvent.setup();
    renderPlanner();
    expect(await screen.findByText('Enter this debt’s interest rate (use 0 if none).')).toBeInTheDocument();
    expect(screen.queryByText(/Debt-free in/)).toBeNull();
    await user.type(screen.getByLabelText('Rate (APR %)'), '0');
    expect(await screen.findByText(/Debt-free in/)).toBeInTheDocument();
    expect((await getDb().accounts.get(id))?.debt?.aprBp ?? null).toBeNull();
  });

  it('warns when the payment can never cover the interest', async () => {
    await repo.createAccount(getDb(), { name: 'Card', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -1_000_000, openingDate: '2026-01-01', debt: { aprBp: 3000, minimumPaymentMinor: 10_000, interestMethod: 'unknown' } });
    renderPlanner();
    const alert = await screen.findByText(/would never be cleared/);
    expect(alert).toBeInTheDocument();
    expect(within(alert.closest('[role=alert]') as HTMLElement).getByText(/Card/)).toBeInTheDocument();
  });

  it('lets you set your own order', async () => {
    const mk = (name: string, bal: number) => repo.createAccount(getDb(), { name, accountType: 'personal_loan', currencyCode: 'USD', openingBalanceMinor: -bal, openingDate: '2026-01-01', debt: { aprBp: 0, minimumPaymentMinor: 1_000, interestMethod: 'unknown' } });
    await mk('Alpha', 20_000);
    await mk('Beta', 10_000);
    const user = userEvent.setup();
    renderPlanner();
    await user.click(await screen.findByRole('radio', { name: 'My order' }));
    const list = await screen.findByRole('list', { name: 'Payoff order' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    const first = () => within(list).getAllByRole('listitem')[0]!.textContent;
    const before = first();
    await user.click(within(list).getByRole('button', { name: `Move ${before?.includes('Alpha') ? 'Beta' : 'Alpha'} up` }));
    expect(first()).not.toBe(before);
  });
});
