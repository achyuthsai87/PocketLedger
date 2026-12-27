import { recoverDraft } from '@/app/draft';
import { emptyForm } from '@/features/transactions/entryForm';
import { ConfirmHost } from '@/components/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { EntrySheet } from '@/features/transactions/EntrySheet';
import { readable } from '../helpers';

/** Transactions the person recorded (opening balances are bookkeeping). */
const recorded = async () => (await getDb().entries.toArray()).filter((e) => e.kind !== 'opening');
const linesOf = async (entryId: string) => readable(await getDb().postings.where('entryId').equals(entryId).toArray());

let checking = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  checking = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
  await repo.createAccount(db, { name: 'Savings', accountType: 'savings', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
});
afterEach(() => localStorage.clear());

function renderSheet(onClose = vi.fn()) {
  render(
    <UIProvider>
      <LedgerProvider fallback={<p>loading</p>}>
        <EntrySheet onClose={onClose} />
        <ConfirmHost />
      </LedgerProvider>
    </UIProvider>,
  );
  return onClose;
}

describe('add entry sheet', () => {
  it('shows an inline error for too many decimals and keeps what was typed', async () => {
    const user = userEvent.setup();
    renderSheet();
    const amount = await screen.findByLabelText('Amount', { selector: 'input' });
    await user.type(amount, '12.345');
    await user.click(screen.getByRole('button', { name: /^Paid from / }));
    await user.click(screen.getByRole('button', { name: /^Checking .*USD/ }));
    await user.click(screen.getByRole('button', { name: 'All categories' }));
    await user.click(screen.getByRole('button', { name: 'Groceries' }));
    await user.click(screen.getByRole('button', { name: /^Save expense/ }));
    expect(await screen.findByText('USD allows 2 decimal places.')).toBeInTheDocument();
    expect(amount).toHaveValue('12.345');
    expect(await recorded()).toHaveLength(0);
  });

  it('saves exactly once even when the button is tapped twice', async () => {
    const user = userEvent.setup();
    const onClose = renderSheet();
    await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '1234');
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '18:16' } });
    await user.click(screen.getByRole('button', { name: /^Paid from / }));
    await user.click(screen.getByRole('button', { name: /^Checking .*USD/ }));
    await user.click(screen.getByRole('button', { name: 'All categories' }));
    await user.click(screen.getByRole('button', { name: 'Groceries' }));
    const add = screen.getByRole('button', { name: /^Save expense/ });
    await user.dblClick(add);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const entries = await recorded();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'expense', status: 'posted', transactionTime: '18:16' });
    // Debit Groceries, credit Checking: the double-entry record of the purchase.
    expect(await linesOf(entries[0]!.id)).toEqual([['sys-groceries', 1234], [checking, -1234]]);
  });

  it('records a transfer as one balanced entry, not income plus expense', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.click(await screen.findByRole('radio', { name: 'Transfer' }));
    await user.type(screen.getByLabelText('Amount', { selector: 'input' }), '25000');
    await user.click(screen.getByRole('button', { name: /^From / }));
    await user.click(screen.getByRole('button', { name: /^Checking .*USD/ }));
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '00:00' } });
    const savings = (await getDb().accounts.toArray()).find((a) => a.name === 'Savings')!.id;
    await user.click(screen.getByRole('button', { name: /^To / }));
    await user.click(screen.getByRole('button', { name: /^Savings .*USD/ }));
    await user.click(screen.getByRole('button', { name: /^Save transfer/ }));
    await waitFor(async () => expect(await recorded()).toHaveLength(1));
    const [t] = await recorded();
    expect(t!.kind).toBe('transfer');
    expect(t!.transactionTime).toBe('00:00');
    expect(await linesOf(t!.id)).toEqual([[savings, 25_000], [checking, -25_000]]);
  });

  it('blocks a split whose parts do not add up', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '6000');
    await user.click(screen.getByRole('button', { name: /^Paid from / }));
    await user.click(screen.getByRole('button', { name: /^Checking .*USD/ }));
    await user.click(screen.getByRole('button', { name: /More options/ }));
    await user.click(screen.getByRole('switch', { name: /Split across categories/ }));
    await user.selectOptions(screen.getByLabelText('Part 1 category'), 'sys-groceries');
    await user.selectOptions(screen.getByLabelText('Part 2 category'), 'sys-household');
    await user.type(screen.getByLabelText('Part 1 amount'), '40');
    await user.type(screen.getByLabelText('Part 2 amount'), '10');
    expect(screen.getByText(/left to assign/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Save expense/ }));
    expect(await screen.findByText('The parts must add up exactly to the total.')).toBeInTheDocument();
    expect(await recorded()).toHaveLength(0);
  });

  it('offers merchants you have used and the category you usually file them under', async () => {
    const db = getDb();
    for (const d of ['2026-03-01', '2026-03-08']) {
      await repo.addEntry(db, { type: 'expense', accountId: checking, amountMinor: 1_500, date: d, categoryId: 'sys-groceries', merchant: 'Corner Market' });
    }
    const user = userEvent.setup();
    renderSheet();
    const merchant = await screen.findByLabelText('Merchant (optional)');
    expect(merchant).toHaveAttribute('list', 'merchant-list');
    await waitFor(() => expect(document.querySelectorAll('#merchant-list option')).toHaveLength(1));
    expect(document.querySelector('#merchant-list option')).toHaveAttribute('value', 'Corner Market');
    await user.click(screen.getByRole('button', { name: 'All categories' }));
    await user.click(screen.getByRole('button', { name: 'Dining out' }));
    await user.click(merchant);
    await user.paste('corner market');
    expect(await screen.findByText('Usually Groceries (2 times)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use Groceries' }));
    expect(screen.getByRole('button', { name: 'Groceries' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/^Usually /)).toBeNull();
  }, 20_000);
});

describe('entry pickers', () => {
  it('keeps the amount and a category outside the shortcuts when returning from a picker', async () => {
    const user = userEvent.setup();
    renderSheet();
    await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '1250');
    await user.click(screen.getByRole('button', { name: 'All categories' }));
    await user.type(screen.getByRole('searchbox'), 'health');
    await user.click(screen.getByRole('button', { name: 'Health' }));
    expect(screen.getByRole('button', { name: 'Health' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /^Paid from/ }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: /Save expense.*12.50/ })).toBeInTheDocument();
    expect(await recorded()).toHaveLength(0);
  });

  it('applies the paid bill’s minimum only to the card currency and saves which bill it paid', async () => {
    const db = getDb();
    const card = await repo.createAccount(db, { name: 'Blue', accountType: 'credit_card', currencyCode: 'INR', openingBalanceMinor: -50000, openingDate: '2020-01-01' });
    const statementId = await repo.saveStatement(db, { accountId: card, statementDate: '2026-01-02', statementBalanceMinor: 40000, minimumPaymentMinor: 2500, dueDate: '2026-01-24' });
    const user = userEvent.setup();
    render(<UIProvider><LedgerProvider fallback={null}><EntrySheet init={{ mode: 'transfer', accountId: checking, toAccountId: card, statementId }} onClose={vi.fn()} /></LedgerProvider></UIProvider>);
    const amount = await screen.findByLabelText('Amount', { selector: 'input' });
    await user.type(amount, '100');
    await user.click(screen.getByRole('button', { name: /^Minimum / }));
    expect(amount).toHaveValue('1.00');
    expect(screen.getByLabelText('Amount received in INR')).toHaveValue('25.00');
    expect(screen.getByText(/^Pays your .* bill/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Record payment/ }));
    await waitFor(async () => expect(await recorded()).toHaveLength(1));
    const [entry] = await recorded();
    expect(entry).toMatchObject({ kind: 'transfer', statementId });
    expect(await linesOf(entry!.id)).toEqual([[card, 2500], ['eq-fx', 100], [checking, -100], ['eq-fx', -2500]]);
  });
});

it('keeps the statement link when editing a recorded card charge', async () => {
  const db = getDb();
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2020-01-01' });
  const statementId = await repo.saveStatement(db, { accountId: card, statementDate: '2026-01-02', statementBalanceMinor: 40000, minimumPaymentMinor: 2500, dueDate: '2026-01-24', interestChargedMinor: 900 });
  const id = await repo.postStatementCharge(db, statementId, 'interest');
  const before = await db.entries.get(id);
  const user = userEvent.setup();
  const close = vi.fn();
  render(<UIProvider><LedgerProvider fallback={null}><EntrySheet editId={id} onClose={close} /></LedgerProvider></UIProvider>);
  await user.click(await screen.findByRole('button', { name: /More options/ }));
  expect(screen.getByLabelText('Time')).toHaveValue('');
  await user.type(screen.getByLabelText('Notes (optional)'), 'Checked');
  await user.click(screen.getByRole('button', { name: /Save changes/ }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(await db.entries.get(id)).toMatchObject({ statementId, description: before!.description, notes: 'Checked' });
});

it('keeps a draft after a scrim tap, cancels only the top dialog, then discards without writing', async () => {
  const user = userEvent.setup();
  const close = renderSheet();
  const amount = await screen.findByLabelText('Amount', { selector: 'input' });
  await user.type(amount, '1250');
  const sheet = screen.getByRole('dialog');
  await user.click(sheet.closest('[data-overlay]')!.querySelector('[data-entry-backdrop]')!);
  expect(screen.getByRole('alertdialog')).toHaveAccessibleName('Discard changes?');
  expect(sheet.closest('[data-overlay]')).toHaveAttribute('inert');
  await user.click(screen.getByText('Keep editing'));
  expect(amount).toHaveValue('12.50');
  expect(sheet.closest('[data-overlay]')).not.toHaveAttribute('inert');
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await user.click(screen.getByText('Discard'));
  expect(close).toHaveBeenCalledTimes(1);
  expect(await recorded()).toHaveLength(0);
});

it('rejects a changed edit on resume and checks again inside the save transaction', async () => {
  const db = getDb();
  const input = { type: 'expense' as const, accountId: checking, date: '2026-01-02', categoryId: 'sys-groceries', amountMinor: 1250 };
  const editId = await repo.addEntry(db, input);
  const entry = (await db.entries.get(editId))!;
  const draft = { form: emptyForm(input.date), editId, baseUpdatedAt: entry.updatedAt, dateTouched: false, savedAt: Date.now() };
  sessionStorage.setItem('pl-entry-draft', JSON.stringify(draft));
  expect(recoverDraft(await repo.loadState(db))).toEqual({ draft });
  await db.entries.update(editId, { updatedAt: '2026-02-20T10:00:00Z' });
  const postings = await linesOf(editId);
  expect(recoverDraft(await repo.loadState(db))).toHaveProperty('notice');
  await expect(repo.updateEntry(db, editId, { ...input, amountMinor: 9999 }, entry.updatedAt)).rejects.toThrow();
  expect(await linesOf(editId)).toEqual(postings);
  await repo.deleteEntry(db, editId);
  expect(recoverDraft(await repo.loadState(db))).toHaveProperty('notice');
});

it('flushes the latest amount on pagehide and clears it on a clean revert', async () => {
  const user = userEvent.setup();
  const close = renderSheet();
  const amount = await screen.findByLabelText('Amount', { selector: 'input' });
  await user.type(amount, '1250');
  window.dispatchEvent(new Event('pagehide'));
  expect(recoverDraft(await repo.loadState(getDb()))).toMatchObject({ draft: { form: { amount: '12.50' } } });
  await user.clear(amount);
  await user.keyboard('{Escape}');
  expect(close).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem('pl-entry-draft')).toBeNull();
});

it('saves multiple tags once and removes a selected chip without touching the notes', async () => {
  const user = userEvent.setup();
  const close = renderSheet();
  await user.type(await screen.findByLabelText('Amount', { selector: 'input' }), '1250');
  await user.click(screen.getByRole('button', { name: /^Paid from / }));
  await user.click(screen.getByRole('button', { name: /^Checking .*USD/ }));
  await user.click(screen.getByRole('button', { name: 'All categories' }));
  await user.click(screen.getByRole('button', { name: 'Groceries' }));
  expect(screen.getByRole('button', { name: /More options/ })).toHaveAttribute('aria-expanded', 'false');
  await user.click(await screen.findByRole('button',{name:/More options/}));
  const input = screen.getByLabelText('Add tags');
  await user.type(input, 'Trip{Enter}Work{Enter}trip{Enter}Personal');
  expect(close).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Create' }));
  expect(input).toHaveValue('');
  await user.click(screen.getByRole('button', { name: /Personal/, pressed: true }));
  await user.click(screen.getByRole('button', { name: /^Save expense/ }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect((await recorded())[0]).toMatchObject({ tags: ['Trip', 'Work'], notes: null });
});

it('finds existing emoji tags and toggles them without creating a tag from the search', async () => {
  await repo.addEntry(getDb(), { type: 'expense', accountId: checking, categoryId: 'sys-groceries',
    date: '2026-01-02', amountMinor: 100, tags: ['vacation🌴', 'in-hand_cash'] });
  const user = userEvent.setup();
  renderSheet();
  await user.click(await screen.findByRole('button',{name:/More options/}));
  const input = await screen.findByLabelText('Add tags');
  await user.type(input, 'VAC');
  expect(screen.queryByRole('button', { name: 'in-hand_cash' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'vacation🌴', pressed: false }));
  expect(input).toHaveValue('');
  await user.click(screen.getByRole('button', { name: 'vacation🌴', pressed: true }));
  expect(screen.getByRole('button', { name: 'vacation🌴', pressed: false })).toBeVisible();
});

it.each(['Lent','Borrowed'])('records %s as a balanced IOU transfer', async direction => {
  const user = userEvent.setup();
  const close = renderSheet();
  await user.click(await screen.findByRole('radio', {name:'Transfer'}));
  await user.click(screen.getByRole('radio', {name:direction}));
  await user.type(screen.getByLabelText('Person'), 'Alex');
  await user.type(screen.getByLabelText('Amount', {selector:'input'}), '2500');
  await user.click(screen.getByRole('button', {name:/^(From|To) /}));
  await user.click(screen.getByRole('button', {name:/^Checking .*USD/}));
  await user.click(screen.getByRole('button', {name:/^Save money/}));
  await waitFor(()=>expect(close).toHaveBeenCalled());
  const person = (await getDb().accounts.toArray()).find(a=>a.name==='Alex')!;
  const lent = direction === 'Lent';
  expect(person.iou).toBeDefined();
  expect(person.accountType).toBe(lent ? 'other_asset' : 'other_debt');
  const [entry] = await recorded();
  expect(entry!.kind).toBe('transfer');
  expect(await linesOf(entry!.id)).toEqual(lent ? [[person.id,2500],[checking,-2500]] : [[checking,2500],[person.id,-2500]]);
});

it('keeps suggestions in their pickers and separates subscriptions from recurring entries', async () => {
  const user = userEvent.setup();
  renderSheet();
  const schedule = await screen.findByLabelText('Schedule');
  expect(screen.queryByText('Groceries')).toBeNull();
  expect(screen.queryByText('Savings')).toBeNull();
  expect(screen.queryByRole('button',{name:'Add account'})).toBeNull();
  for (const choice of ['upcoming','recurring','subscription','pending','default']) {
    await user.selectOptions(schedule, choice);
    expect(schedule).toHaveValue(choice);
  }
});
