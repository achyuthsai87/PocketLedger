import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { ConfirmHost, Toaster } from '@/components/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveHolding } from '@/data/holdings';
import { balancesByAccount } from '@/domain/ledger';
import { todayIn } from '@/domain/dates';
import { AccountDetail } from '@/features/accounts/AccountDetail';
import { HoldingSheet } from '@/features/accounts/HoldingSheet';

const today = todayIn();
let inv = '';
let chk = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  inv = await repo.createAccount(db, { name: 'Brokerage', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
  chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 50_000, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());

const holding = (o = {}) => ({ accountId: inv, name: 'Index fund', unitsMicro: 2_500_000, costMinor: 80_000, valueMinor: 95_000, valueDate: today, ...o });

describe('holding sheet', () => {
  it('adds a holding from typed text without changing the account balance', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<UIProvider><LedgerProvider fallback={<p>loading</p>}><HoldingSheet accountId={inv} onClose={onClose} /><Toaster /></LedgerProvider></UIProvider>);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus());
    await user.type(name, 'Index fund');
    await user.type(screen.getByLabelText('Units held'), '2.5');
    await user.type(screen.getByLabelText('Total paid (cost)', { selector: 'input' }), '800');
    await user.type(screen.getByLabelText('Worth now', { selector: 'input' }), '950');
    await user.click(screen.getByRole('button', { name: 'Add holding' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const h = await getDb().holdings.toArray();
    expect(h).toMatchObject([{ name: 'Index fund', unitsMicro: 2_500_000, costMinor: 80_000, valueMinor: 95_000 }]);
    expect(balancesByAccount(await repo.loadState(getDb())).get(inv)).toBe(100_000);
  }, 20_000);

  it('explains a bad units value and keeps what was typed', async () => {
    const user = userEvent.setup();
    render(<UIProvider><LedgerProvider fallback={<p>loading</p>}><HoldingSheet accountId={inv} onClose={vi.fn()} /></LedgerProvider></UIProvider>);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus());
    await user.type(name, 'Fund');
    await user.type(screen.getByLabelText('Units held'), '1.1234567');
    await user.type(screen.getByLabelText('Total paid (cost)', { selector: 'input' }), '10');
    await user.type(screen.getByLabelText('Worth now', { selector: 'input' }), '10');
    await user.click(screen.getByRole('button', { name: 'Add holding' }));
    expect(await screen.findByText('Units can have up to 6 decimal places.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Fund');
    expect(await getDb().holdings.count()).toBe(0);
  }, 20_000);
});

describe('account page holdings', () => {
  const page = (id: string) => render(
    <MemoryRouter initialEntries={[`/accounts/${id}`]}><UIProvider><LedgerProvider fallback={<p>loading</p>}>
      <Routes><Route path="/accounts/:id" element={<AccountDetail />} /></Routes><ConfirmHost /><Toaster />
    </LedgerProvider></UIProvider></MemoryRouter>,
  );

  it('shows gain or loss and offers to bring the recorded balance up to the holdings value', async () => {
    await saveHolding(getDb(), holding(), { today });
    await saveHolding(getDb(), holding({ name: 'Bond fund', unitsMicro: 10_000_000, costMinor: 20_000, valueMinor: 15_000 }), { today });
    const user = userEvent.setup();
    page(inv);
    const card = (await screen.findByText('Holdings')).closest('section, div')!.parentElement!;
    expect(await screen.findByLabelText('Edit Index fund')).toBeInTheDocument();
    expect(card).toHaveTextContent('$1,100.00');   // worth now 950 + 150
    expect(card).toHaveTextContent('$1,000.00');   // paid 800 + 200
    expect(card).toHaveTextContent('+$100.00');    // gain
    expect(card).toHaveTextContent('-$50.00');      // bond fund loss
    expect(screen.getByText(/recorded balance is \$1,000\.00/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Set balance to $1,100.00' }));
    await user.click(await screen.findByRole('button', { name: 'Adjust balance' }));
    await waitFor(async () => expect(balancesByAccount(await repo.loadState(getDb())).get(inv)).toBe(110_000));
    const entries = await getDb().entries.toArray();
    expect(entries.filter((e) => e.kind === 'adjustment')).toHaveLength(1);
    expect(await screen.findByText('Holdings match the account’s recorded balance.')).toBeInTheDocument();
  }, 20_000);

  it('only investment accounts have holdings', async () => {
    page(chk);
    await screen.findByText('How this balance is calculated');
    expect(screen.queryByText('Holdings')).toBeNull();
    expect(within(document.body).queryByText('Add holding')).toBeNull();
  }, 20_000);
});

describe('SIP and type on a holding', () => {
  it('saves a type and a regular investment plan, shows it on the account, and changes no balance', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<UIProvider><LedgerProvider fallback={<p>loading</p>}><HoldingSheet accountId={inv} onClose={onClose} /><Toaster /></LedgerProvider></UIProvider>);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus()); // the sheet moves focus here after opening; wait for it so later typing isn't pulled back
    await user.click(name);
    await user.paste('Index fund');
    await user.click(screen.getByLabelText('Units held'));
    await user.paste('2.5');
    await user.click(screen.getByLabelText('Total paid (cost)', { selector: 'input' }));
    await user.paste('800');
    await user.click(screen.getByLabelText('Worth now', { selector: 'input' }));
    await user.paste('950');
    await user.selectOptions(screen.getByLabelText('Type (optional)'), 'etf');
    await user.click(screen.getByRole('switch', { name: /Regular investment/ }));
    await user.click(screen.getByLabelText('Each instalment', { selector: 'input' }));
    await user.paste('250');
    await user.click(screen.getByRole('button', { name: 'Add holding' }));
    await waitFor(() => expect(onClose, `not saved: ${[...document.body.querySelectorAll('[role=alert]')].map((x) => x.textContent).join(' | ')} | values ${[...document.body.querySelectorAll('input,select')].map((x) => (x as HTMLInputElement).value).join(',')}`).toHaveBeenCalled(), { timeout: 10_000 });
    expect(await getDb().holdings.toArray()).toMatchObject([{ name: 'Index fund', assetClass: 'etf', sip: { amountMinor: 25_000, frequency: 'monthly', startDate: today, endDate: null } }]);
    expect(balancesByAccount(await repo.loadState(getDb())).get(inv)).toBe(100_000);
    expect(await getDb().entries.count()).toBe(2); // only the two opening balances
  }, 20_000);

  it('asks for the instalment amount when the plan is on', async () => {
    const user = userEvent.setup();
    render(<UIProvider><LedgerProvider fallback={<p>loading</p>}><HoldingSheet accountId={inv} onClose={vi.fn()} /><Toaster /></LedgerProvider></UIProvider>);
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(name).toHaveFocus()); // the sheet moves focus here after opening; wait for it so later typing isn't pulled back
    await user.click(name);
    await user.paste('Fund');
    await user.click(screen.getByLabelText('Units held'));
    await user.paste('1');
    await user.click(screen.getByLabelText('Total paid (cost)', { selector: 'input' }));
    await user.paste('10');
    await user.click(screen.getByLabelText('Worth now', { selector: 'input' }));
    await user.paste('10');
    await user.click(screen.getByRole('switch', { name: /Regular investment/ }));
    await user.click(screen.getByRole('button', { name: 'Add holding' }));
    expect(await screen.findAllByText('Enter an amount.')).not.toHaveLength(0);
    expect(await getDb().holdings.count()).toBe(0);
  }, 20_000);
});
