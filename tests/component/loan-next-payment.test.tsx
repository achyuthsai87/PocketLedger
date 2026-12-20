import { beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { AccountDetail } from '@/features/accounts/AccountDetail';
import { addMonths, todayIn } from '@/domain/dates';

// The screen runs on the real clock, so the schedule is set up relative to today.
const today = todayIn();
const setup = addMonths(today, -3);
const paid = [setup, addMonths(setup, 1), addMonths(setup, 2)];
const next = addMonths(setup, 3);
let loan = '';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
  loan = await repo.createAccount(db, { name: 'Car loan', accountType: 'auto_loan', currencyCode: 'USD', openingBalanceMinor: -600_000, openingDate: '2020-01-01', debt: { nextPaymentDate: setup, paymentFrequency: 'monthly', minimumPaymentMinor: 30_000 } } as never);
  for (const date of paid) await repo.addTransfer(db, { fromAccountId: chk, toAccountId: loan, amountMinor: 30_000, date });
});

it('shows only the next payment worked out from the schedule, not the date the loan was set up with', async () => {
  render(<MemoryRouter initialEntries={[`/accounts/${loan}`]}><UIProvider><LedgerProvider fallback={<p>loading</p>}><Routes><Route path="/accounts/:id" element={<AccountDetail />} /></Routes></LedgerProvider></UIProvider></MemoryRouter>);
  const label = await screen.findByText('Next payment due');
  const stat = label.parentElement!;
  const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  expect(stat).toHaveTextContent(fmt(next));
  expect(stat).toHaveTextContent('monthly');
  expect(screen.queryByText('Next payment')).toBeNull();
  expect(screen.queryByText(fmt(setup))).toBeNull();
});
