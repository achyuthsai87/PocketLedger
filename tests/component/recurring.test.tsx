import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { ConfirmHost, Toaster } from '@/components/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import * as recurring from '@/data/recurring';
import { saveRule } from '@/data/recurring';
import { addDays, todayIn } from '@/domain/dates';
import { Recurring } from '@/features/recurring/Recurring';

let checking = '';
const today = todayIn();
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  checking = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());

const renderScreen = () => render(
  <MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Recurring /><ConfirmHost /><Toaster /></LedgerProvider></UIProvider></MemoryRouter>,
);
const rule = (o = {}) => ({ name: 'Rent', kind: 'expense' as const, accountId: checking, amountMinor: 120_000, categoryId: 'sys-housing', frequency: 'monthly' as const, startDate: addDays(today, -3), ...o });

describe('Bills & recurring', () => {
  it('starts empty and explains that nothing is recorded on its own', async () => {
    renderScreen();
    expect(await screen.findByText('Nothing recurring yet')).toBeInTheDocument();
    expect(screen.getByText(/Nothing is recorded on its own/)).toBeInTheDocument();
  });

  it('creates a rule from the sheet, and it shows as due without recording anything', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click((await screen.findAllByRole('button', { name: 'New recurring' }))[0]!);
    const name = screen.getByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus());
    await user.type(name, 'Rent');
    await user.type(screen.getByLabelText('Amount', { selector: 'input' }), '1200');
    await user.selectOptions(screen.getByLabelText('Category'), 'sys-housing');
    const start = screen.getByLabelText('First due');
    await user.clear(start);
    await user.type(start, addDays(today, -3));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Due now (1)')).toBeInTheDocument();
    expect(await getDb().entries.filter((e) => e.kind === 'expense').count()).toBe(0);
  });

  it('recording a due bill makes one real transaction and clears it from Due now', async () => {
    await saveRule(getDb(), rule(), { today });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /^Record Rent for/ }));
    await waitFor(async () => expect(await getDb().entries.filter((e) => e.kind === 'expense').count()).toBe(1));
    await waitFor(() => expect(screen.queryByText(/Due now/)).toBeNull());
    const e = (await getDb().entries.filter((x) => x.kind === 'expense').toArray())[0]!;
    expect(e.date).toBe(addDays(today, -3));
  });

  it('records a different amount when asked', async () => {
    await saveRule(getDb(), rule(), { today });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: 'Change amount' }));
    const amount = screen.getByLabelText('Amount for Rent', { selector: 'input' });
    await user.clear(amount);
    await user.type(amount, '1255.50');
    await user.click(screen.getByRole('button', { name: /^Record Rent for/ }));
    await waitFor(async () => expect(await getDb().entries.filter((x) => x.kind === 'expense').count()).toBe(1));
    const lines = await getDb().postings.toArray();
    expect(lines.some((l) => l.amountMinor === 125_550)).toBe(true);
  });

  it('skipping records nothing, and Undo brings it back', async () => {
    await saveRule(getDb(), rule(), { today });
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole('button', { name: /^Skip Rent for/ }));
    await waitFor(() => expect(screen.queryByText(/Due now/)).toBeNull());
    expect(await getDb().entries.filter((e) => e.kind === 'expense').count()).toBe(0);
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Due now (1)')).toBeInTheDocument();
  });

  it('a paused rule shows nothing due', async () => {
    const id = await saveRule(getDb(), rule(), { today });
    await getDb().recurring.update(id, { isPaused: true });
    renderScreen();
    expect(await screen.findByText(/paused/)).toBeInTheDocument();
    expect(screen.queryByText(/Due now/)).toBeNull();
    expect(within(screen.getByRole('button', { name: 'Edit recurring: Rent' })).getByText(/paused/)).toBeInTheDocument();
  });
});

it('blocks a second record or skip on the same occurrence during a write', async () => {
  await saveRule(getDb(), rule(), { today });
  const record = vi.spyOn(recurring, 'confirmOccurrence');
  const skip = vi.spyOn(recurring, 'skipOccurrence');
  try {
    renderScreen();
    const pay = await screen.findByRole('button', { name: /^Record Rent for/ });
    const pass = screen.getByRole('button', { name: /^Skip Rent for/ });
    act(() => { pay.click(); pay.click(); pass.click(); });
    await screen.findByText('Rent recorded');
    expect(record).toHaveBeenCalledTimes(1);
    expect(skip).not.toHaveBeenCalled();
    expect(await getDb().entries.filter(e => e.kind === 'expense').count()).toBe(1);
  } finally {
    record.mockRestore();
    skip.mockRestore();
  }
});
