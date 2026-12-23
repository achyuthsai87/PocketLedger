import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { ConfirmHost } from '@/components/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { Budget } from '@/features/budget/Budget';
import { saveBudget } from '@/data/plans';
import { addDays, DEFAULT_PERIOD_PREFS, todayIn } from '@/domain/dates';

let checking = '';
let savings = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  checking = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  savings = await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
});
afterEach(() => localStorage.clear());

function renderScreen() {
  render(
    <MemoryRouter>
      <UIProvider>
        <LedgerProvider fallback={<p>loading</p>}>
          <Budget />
          <ConfirmHost />
        </LedgerProvider>
      </UIProvider>
    </MemoryRouter>,
  );
}

const journalSize = async () => (await getDb().entries.count()) + (await getDb().postings.count());

describe('Budget screen', () => {
  it('creates a monthly budget, shows progress against real spending, and never writes to the journal', async () => {
    const db = getDb();
    await repo.addEntry(db, { type: 'expense', accountId: checking, categoryId: 'sys-groceries', amountMinor: 8_000, date: todayIn() });
    const before = await journalSize();
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: 'New budget' }));
    await user.selectOptions(screen.getByLabelText('Applies to'), 'sys-groceries');
    await user.type(screen.getByLabelText('Monthly limit', { selector: 'input' }), '100');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const row = await screen.findByRole('button', { name: 'Edit budget: Groceries' });
    expect(row).toHaveTextContent('$80.00 of $100.00');
    expect(row).toHaveTextContent('$20.00 left');
    expect(row).toHaveAccessibleDescription(/80.00 of .*100.00.*20.00 left/);
    expect(screen.getByText(/To stay within your combined category budgets/)).toHaveTextContent(/a day for the/);
    expect(row).toHaveTextContent('Near the limit');
    expect(await journalSize()).toBe(before);
  });

  it('refuses a second monthly budget for the same category', async () => {
    const user = userEvent.setup();
    renderScreen();
    for (let i = 0; i < 2; i++) {
      await user.click(await screen.findByRole('button', { name: 'New budget' }));
      await user.selectOptions(screen.getByLabelText('Applies to'), 'sys-groceries');
      await user.type(screen.getByLabelText('Monthly limit', { selector: 'input' }), '50');
      await user.click(screen.getByRole('button', { name: 'Save' }));
      if (i === 0) await screen.findByRole('button', { name: 'Edit budget: Groceries' });
    }
    expect(await screen.findByText(/already has a monthly budget/)).toBeInTheDocument();
    expect(await getDb().budgets.count()).toBe(1);
  });

  it('creates a goal, sets money aside (label only), and can also move real money as a balanced transfer', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('radio', { name: 'Goals' }));
    await user.click(await screen.findByRole('button', { name: 'New goal' }));
    const name = screen.getByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus()); // the sheet focuses its first field a moment after opening
    await user.type(name, 'Trip');
    await user.type(screen.getByLabelText('Target', { selector: 'input' }), '500');
    await user.selectOptions(screen.getByLabelText('Kept in (optional)'), savings);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(await screen.findByRole('button', { name: 'Open goal: Trip' }));
    const aside = await screen.findByRole('region', { name: 'Set money aside' });
    const entriesBefore = await getDb().entries.count();
    await user.type(within(aside).getByLabelText('Amount', { selector: 'input' }), '100');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByText('Keep editing'));
    expect(await getDb().goalContributions.count()).toBe(0);
    await user.click(within(aside).getByRole('button', { name: 'Add to goal' }));
    await waitFor(async () => expect(await getDb().goalContributions.count()).toBe(1));
    expect(await getDb().entries.count()).toBe(entriesBefore); // a label, not a transaction
    await user.type(within(aside).getByLabelText('Amount', { selector: 'input' }), '50');
    await user.selectOptions(within(aside).getByLabelText('Also move money from (optional)'), checking);
    await user.click(within(aside).getByRole('button', { name: 'Add to goal' }));
    await waitFor(async () => expect(await getDb().entries.count()).toBe(entriesBefore + 1));
    const t = (await getDb().entries.toArray()).find((e) => e.kind === 'transfer')!;
    const lines = await getDb().postings.where('entryId').equals(t.id).toArray();
    expect(lines.reduce((s, l) => s + l.amountMinor, 0)).toBe(0);
    expect((await screen.findAllByText(/\$150\.00/)).length).toBeGreaterThan(0);
  });

  it('won’t take out more than is set aside', async () => {
    const db = getDb();
    const { saveGoal } = await import('@/data/plans');
    await saveGoal(db, { name: 'Laptop', targetMinor: 100_000, currencyCode: 'USD' });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('radio', { name: 'Goals' }));
    await user.click(await screen.findByRole('button', { name: 'Open goal: Laptop' }));
    const aside = await screen.findByRole('region', { name: 'Set money aside' });
    await user.click(within(aside).getByRole('button', { name: 'Take out' }));
    await user.type(within(aside).getByLabelText('Amount', { selector: 'input' }), '10');
    await user.click(within(aside).getByRole('button', { name: 'Remove from goal' }));
    expect(await screen.findByText(/can’t take out more/)).toBeInTheDocument();
  });
});

it('separates inactive custom periods and flags unpaid bills without counting them as spending', async () => {
  const db = getDb();
  const today = todayIn();
  const options = { today, prefs: DEFAULT_PERIOD_PREFS };
  const input = { currencyCode: 'USD', amountMinor: 10_000, categoryId: 'sys-groceries' };
  for (const day of [addDays(today, -1), addDays(today, 1)]) {
    await saveBudget(db, { ...input, period: 'custom', startDate: day, endDate: day }, options);
  }
  await saveBudget(db, { ...input, period: 'monthly' }, options);
  await db.recurring.add({
    id: 'bill', name: 'Groceries', accountId: checking, categoryId: input.categoryId,
    kind: 'expense', amountMinor: 12_000, startDate: today, frequency: 'monthly',
    handled: [], isPaused: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  const before = await journalSize();
  renderScreen();
  expect(await screen.findByText('Likely to exceed')).toBeInTheDocument();
  expect(screen.getByText('Ended')).toBeInTheDocument();
  expect(screen.getByText('Upcoming')).toBeInTheDocument();
  expect(screen.getByText(/Unpaid bills exceed the remaining budget/)).toHaveTextContent('20.00');
  expect(screen.queryByText('On track')).not.toBeInTheDocument();
  expect(await journalSize()).toBe(before);
});
