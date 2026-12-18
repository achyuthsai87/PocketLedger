import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { AccountDetail } from '@/features/accounts/AccountDetail';
import { CreditCards } from '@/features/accounts/Accounts';
import { Planner } from '@/features/debt/Planner';

let card = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
  card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -100_000, openingDate: '2020-01-01', debt: { aprBp: 2400, minimumPaymentMinor: 5_000, paymentDueDay: 20, creditLimits: [{ effectiveDate: '2020-01-01', limitMinor: 110_000 }] } } as never);
});
afterEach(() => localStorage.clear());

const wrap = (el: React.ReactNode, at = '/') => render(<MemoryRouter initialEntries={[at]}><UIProvider><LedgerProvider fallback={<p>loading</p>}>{el}</LedgerProvider></UIProvider></MemoryRouter>);

describe('card interest and utilization on screen', () => {
  it('labels the estimate as an estimate and compares monthly payments, never inventing an actual charge', async () => {
    wrap(<Routes><Route path="/accounts/:id" element={<AccountDetail />} /></Routes>, `/accounts/${card}`);
    const heading = await screen.findByRole('heading', { name: 'Interest' });
    const sec = heading.closest('section')!;
    expect(within(sec).getByText('Estimated per month')).toBeInTheDocument();
    expect(within(sec).getAllByText('$20.00').length).toBeGreaterThan(0); // 1,000 × 24% ÷ 12
    expect(within(sec).queryByText(/Actually charged on your last statement/)).toBeNull();
    expect(within(sec).getByRole('table', { name: /different monthly payments/ })).toBeInTheDocument();
    expect(within(sec).getByText(/not your issuer/i)).toBeInTheDocument();
  });

  it('warns clearly when a card is nearly at its limit', async () => {
    wrap(<CreditCards />);
    expect((await screen.findAllByText(/Very high/)).length).toBeGreaterThan(0); // 91% used, shown on the card and overall
    expect(screen.getByRole('status')).toHaveTextContent(/Very high utilization/);
  });
});

describe('payoff planner extras', () => {
  it('shows this month’s split, the extra-payment table and the strategy comparison once a plan exists', async () => {
    await repo.createAccount(getDb(), { name: 'Store card', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -40_000, openingDate: '2020-01-01', debt: { aprBp: 1299, minimumPaymentMinor: 2_500 } } as never);
    const user = userEvent.setup();
    wrap(<Planner />);
    await screen.findByLabelText(/Extra each month/);
    await user.type(screen.getByLabelText(/Extra each month/), '100');
    expect(await screen.findByRole('heading', { name: 'This month’s payments' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /extra monthly payments/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Avalanche or snowball?' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'If one card goes first' })).toBeInTheDocument();
  }, 20_000);
});

it('only uses a valid percentage and floor for the planner and never writes them to the card', async () => {
  const user = userEvent.setup();
  wrap(<Planner />);
  await user.click(await screen.findByText('Does the minimum depend on the balance?'));
  await user.type(screen.getByLabelText('Balance (%)'), '4');
  expect(screen.queryByText('Debt-free in')).toBeNull();
  await user.type(screen.getByLabelText('Payment floor'), '25');
  expect(await screen.findByText('Debt-free in')).toBeVisible();
  expect(screen.getByText('Monthly payment').parentElement).toHaveTextContent('$40.00');
  expect((await getDb().accounts.get(card))?.debt?.minimumPaymentMinor).toBe(5000);
}, 20000);
