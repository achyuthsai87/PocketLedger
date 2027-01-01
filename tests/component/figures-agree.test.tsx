import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { LedgerProvider } from '@/app/ledger';
import { UIProvider } from '@/app/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { addDays, addMonths, todayIn } from '@/domain/dates';
import { Activity } from '@/features/activity/Activity';
import { Home } from '@/features/home/Home';

const today = todayIn();
let bank = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  bank = await repo.createAccount(db, { name: 'Bank', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
});
afterEach(() => { localStorage.clear(); sessionStorage.clear(); });
const shell = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}</LedgerProvider></UIProvider></MemoryRouter>);

it('Activity totals leave out an upcoming entry and say so', async () => {
  const db = getDb();
  await repo.addEntry(db, { type: 'expense', accountId: bank, amountMinor: 2_000, date: today, categoryId: 'sys-dining' });
  await repo.addEntry(db, { type: 'expense', accountId: bank, amountMinor: 70_000, date: addDays(today, 3), categoryId: 'sys-dining' });
  shell(<Activity />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Filters' }));
  await user.click(screen.getByRole('button', { name: 'Any time' }));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(await screen.findByText('Upcoming')).toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Select'}));
  await user.click(await screen.findByRole('button',{name:'More options'}));
  await user.click(await screen.findByRole('button',{name:'Select all 2'}));
  expect(await screen.findByText(/Posted through today/)).toHaveTextContent('Spent after refunds $20.00');
});

it('changing the currency says where the other accounts went', async () => {
  await repo.updateSettings(getDb(), { tracking: { mode: 'single', active: 'INR', currencies: ['INR'] } });
  shell(<Home />);
  expect(await screen.findByText(/Your accounts in USD are still saved, just hidden/)).toBeInTheDocument();
});

it('Home sentences never show a computer-style date', async () => {
  const db = getDb();
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -90_000, openingDate: '2020-01-01' });
  const closed = addMonths(today, -2);
  await repo.saveStatement(db, { accountId: card, statementDate: closed, statementBalanceMinor: 90_000, minimumPaymentMinor: 3_000, dueDate: addDays(closed, 21) });
  shell(<Home />);
  await screen.findByText('Needs attention');
  expect(document.body.textContent).toMatch(/overdueDue [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  expect(document.body.textContent).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
}, 20_000);

it('filters totals by exact tag, ignoring case and counting each entry once', async () => {
  const user = userEvent.setup();
  for (const tags of [['Work', 'Trip'], ['work'], ['Workshop']]) {
    await repo.addEntry(getDb(), { type: 'expense', accountId: bank, amountMinor: 100, date: today, categoryId: 'sys-dining', tags });
  }
  const { container } = shell(<Activity />);
  await user.click(await screen.findByRole('button', { name: 'Filters' }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Tag' }), 'work');
  await user.click(screen.getByRole('button', { name: 'Show 2 transactions' }));
  expect(screen.getByText(/2 entries/)).toBeInTheDocument();
  expect(container.querySelector('.activity-total b')?.textContent).toBe('−$2.00');
  await user.click(screen.getByRole('button', { name: 'Remove tag filter work' }));
  expect(screen.getByText(/3 entries/)).toBeInTheDocument();
  expect(container.querySelector('.activity-total b')?.textContent).toBe('−$3.00');
});
