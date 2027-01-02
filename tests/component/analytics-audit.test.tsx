import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { saveRule } from '@/data/recurring';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { addDays, addMonths, todayIn } from '@/domain/dates';
import { Analytics } from '@/features/analytics/Analytics';
import { Home } from '@/features/home/Home';
import { BillSuggestionsCard } from '@/features/recurring/BillSuggestions';
import { NameCard } from '@/features/settings/Settings';
import { Toaster } from '@/components/ui';
import { CategoryBars } from '@/components/CategoryBars';
import { CashFlowChart } from '@/components/charts';

const today = todayIn();
const shell = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}</LedgerProvider></UIProvider></MemoryRouter>);

beforeEach(async () => { const db = getDb(); await db.open(); await repo.clearAllData(db); });
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it('shows Average day for payment interest without inventing a purchase', async () => {
  const db = getDb();
  const common = { currencyCode: 'USD', openingDate: '2020-01-01' };
  const bank = await repo.createAccount(db, { ...common, name: 'Bank', accountType: 'checking', openingBalanceMinor: 500_000 });
  const card = await repo.createAccount(db, { ...common, name: 'Card', accountType: 'credit_card', openingBalanceMinor: -50_000 });
  await repo.addTransfer(db, { fromAccountId: bank, toAccountId: card, date: today, amountMinor: 10_000, interestMinor: 500 });
  shell(<Analytics />);
  await userEvent.setup().click(await screen.findByText('More reports'));
  await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Report' }), 'Records');
  expect(await screen.findByText('Average day')).toBeInTheDocument();
  expect(screen.queryByText('Largest purchase')).not.toBeInTheDocument();
  expect(screen.queryByText('Biggest day')).not.toBeInTheDocument();
});

describe('refunds larger than purchases', () => {
  it('CategoryBars shows a net refund as a labelled, non-zero bar and keeps shares to positive amounts', async () => {
    shell(<CategoryBars currency="USD" emptyText="none" rows={[{ id: 'a', name: 'Groceries', amountMinor: 30_000 }, { id: 'b', name: 'Shopping', amountMinor: -15_000 }]} />);
    expect(await screen.findByText('Net refund')).toBeInTheDocument();
    expect(screen.getByText('−$150.00')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument(); // the only positive row is the whole of the positive total
    const bar = screen.getByText('Shopping').closest('li')!.querySelector('div[style]') as HTMLElement;
    expect(bar.style.width).toBe('50%');
    expect(screen.getByText(/more was refunded in that category/)).toBeInTheDocument();
  });

  it('CashFlowChart table and legend show negative net spending instead of zero', async () => {
    shell(<CashFlowChart currency="USD" data={[{ label: 'Nov', fullLabel: 'November 2026', income: 100_000, spending: 20_000 }, { label: 'Dec', fullLabel: 'December 2026', income: 0, spending: -8_000 }]} />);
    expect(await screen.findByText(/Net refund \(more refunded/)).toBeInTheDocument();
    const table = screen.getByRole('table', { hidden: true });
    expect(within(table).getByText('−$80.00')).toBeInTheDocument();
    expect(within(table).getByText('net refund')).toBeInTheDocument();
  });

  it('Analytics reports a category whose refunds exceeded purchases this period', async () => {
    const db = getDb();
    const acc = await repo.createAccount(db, { name: 'Card', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
    const buy = await repo.addEntry(db, { type: 'expense', accountId: acc, amountMinor: 10_000, date: addDays(today, -70), categoryId: 'sys-shopping' });
    await repo.addEntry(db, { type: 'refund', accountId: acc, amountMinor: 10_000, date: today, categoryId: 'sys-shopping', refundOfId: typeof buy === 'string' ? buy : (buy as { id: string }).id });
    await repo.addEntry(db, { type: 'expense', accountId: acc, amountMinor: 500, date: today, categoryId: 'sys-shopping' });
    shell(<Analytics />);
    await userEvent.setup().click(await screen.findByText('More reports'));
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Report' }), 'Records');
    expect(await screen.findByText('Biggest day')).toBeInTheDocument();
    expect(screen.getByText('Largest purchase')).toBeInTheDocument();
    expect(screen.getByText('Average day')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Spending' }));
    expect(await screen.findByText('Net credit')).toBeInTheDocument();
  }, 20_000);
});

describe('archived accounts in reports', () => {
  it('still offers a currency whose only account is archived', async () => {
    const db = getDb();
    await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    const eur = await repo.createAccount(db, { name: 'Euro', accountType: 'checking', currencyCode: 'EUR', openingBalanceMinor: 50_000, openingDate: '2020-01-01' });
    await repo.addEntry(db, { type: 'expense', accountId: eur, amountMinor: 4_000, date: today, categoryId: 'sys-dining' });
    await repo.addEntry(db, { type: 'income', accountId: eur, amountMinor: 10_000, date: today, categoryId: 'sys-salary' });
    await repo.setAccountArchived(db, eur, true);
    shell(<Analytics />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Filters and reports' }));
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'EUR' }));
    await userEvent.setup().click(await screen.findByText('More reports'));
    expect(await screen.findByRole('img', { name: /Income of €100.00 went to: Kept €60.00/ })).toBeInTheDocument();
  }, 20_000);
});

describe('What if: savings you already have', () => {
  it('lets you enter existing savings, labels them as typed in, and shortens the goal time', async () => {
    const db = getDb();
    const acc = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2020-01-01' });
    for (let i = 1; i <= 3; i += 1) {
      const d = addDays(today, -35 * i);
      await repo.addEntry(db, { type: 'income', accountId: acc, amountMinor: 200_000, date: d, categoryId: 'sys-salary' });
      await repo.addEntry(db, { type: 'expense', accountId: acc, amountMinor: 100_000, date: d, categoryId: 'sys-dining' });
    }
    const user = userEvent.setup();
    shell(<Analytics />);
    await user.click(await screen.findByRole('radio', { name: 'Insights' }));
    await userEvent.setup().click(await screen.findByText('More reports'));
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Report' }), 'What if');
    await user.click(await screen.findByText('What if…'));
    const change = screen.getByLabelText(/Change in monthly income/);
    await user.type(change, '-100');
    expect(screen.getByText(/less than at your current pace/)).toHaveTextContent('$1,200.00 less');
    await user.clear(change);
    const goal = await screen.findByLabelText('A savings goal to reach (optional)');
    await waitFor(() => expect(goal).toBeInTheDocument());
    await user.click(goal);
    await user.paste('2000');
    const before = screen.getByText(/Goal reached in/).textContent;
    await user.selectOptions(screen.getByLabelText('Savings you already have'), 'manual');
    const amt = await screen.findByLabelText('Amount already saved');
    await user.click(amt);
    await user.paste('1000');
    expect(await screen.findByText(/you entered \(not from your records\)/)).toBeInTheDocument();
    expect(screen.getByText(/Goal reached in/).textContent).not.toBe(before);
  }, 30_000);
});

describe('Settings name save', () => {
  it('lets you retry after a failed save, and saves only once for a Save tap that also blurs', async () => {
    const user = userEvent.setup();
    shell(<><NameCard /><Toaster /></>);
    const input = await screen.findByLabelText('Your name');
    const spy = vi.spyOn(repo, 'updateSettings').mockRejectedValue(new Error('disk full'));
    await user.click(input);
    await user.paste('Sai');
    await user.click(screen.getByRole('button', { name: 'Save' })); // blur + submit
    await waitFor(() => expect(spy.mock.calls.length).toBeGreaterThan(0));
    expect((await screen.findAllByText(/Couldn’t save your name: disk full\. Tap Save to try again/)).length).toBeGreaterThan(0);
    expect(spy).toHaveBeenCalled(); // the tap that failed does not mark the name as saved
    spy.mockRestore();
    const real = vi.spyOn(repo, 'updateSettings');
    await user.click(screen.getByRole('button', { name: 'Save' })); // same name, no edit needed
    expect((await screen.findAllByText(/Saved. Hi, Sai!/)).length).toBe(1);
    expect(real.mock.calls.map((c) => c[1])).toEqual([{ ownerName: 'Sai' }]);
    await user.click(screen.getByRole('button', { name: 'Save' })); // now saved: tapping again writes nothing
    await user.tab();
    expect(real).toHaveBeenCalledTimes(1);
  }, 30_000);
});

describe('possible double charge', () => {
  it('“Both are real” stops flagging the pair and keeps both charges', async () => {
    const db = getDb();
    const acc = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    for (let i = 0; i < 2; i += 1) await repo.addEntry(db, { type: 'expense', accountId: acc, amountMinor: 1_250, date: today, categoryId: 'sys-dining', merchant: 'Cafe' });
    const user = userEvent.setup();
    shell(<Analytics />);
    await user.click(await screen.findByRole('radio', { name: 'Insights' }));
    await userEvent.setup().click(await screen.findByText('More reports'));
    expect(await screen.findByText('Cafe: $12.50 twice.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Both are real' }));
    await waitFor(() => expect(screen.queryByText('Cafe: $12.50 twice.')).not.toBeInTheDocument());
    expect(await db.entries.filter((e) => e.merchant === 'Cafe' && !e.deletedAt).count()).toBe(2);
    expect((await db.settings.get('app'))!.notDuplicates).toHaveLength(1);
  });
});

it('keeps suggestions in Bills while preserving Home matches and genuine Insights', async () => {
  const db = getDb();
  const accountId = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
  for (const offset of [-2, -1, 0]) {
    await repo.addEntry(db, { type: 'expense', accountId, amountMinor: 1_250, date: addMonths(today, offset), categoryId: 'sys-shopping', merchant: 'Monthly Box' });
  }
  const bills = shell(<BillSuggestionsCard />);
  expect(await screen.findByText(/Monthly Box looks like a monthly bill/)).toBeInTheDocument();
  bills.unmount();

  await saveRule(db, { name: 'Phone', kind: 'expense', accountId, amountMinor: 400, categoryId: 'sys-utilities', frequency: 'monthly', startDate: today }, { today });
  await repo.addEntry(db, { type: 'expense', accountId, amountMinor: 400, date: today, categoryId: 'sys-utilities', merchant: 'Phone' });
  const home = shell(<Home />);
  expect(await screen.findByRole('button', { name: 'Yes, it’s Phone' })).toBeInTheDocument();
  expect(screen.queryByText(/Add it to Bills/)).toBeNull();
  home.unmount();

  shell(<Analytics />);
  const insights = await screen.findByRole('radio', { name: 'Insights' });
  expect(insights).toHaveTextContent(/^Insights$/);
  await userEvent.setup().click(insights);
  expect(screen.queryByText('Looks like a bill')).toBeNull();

  // A real duplicate still adds exactly one item while the bill suggestion is pending.
  for (let i = 0; i < 2; i++) {
    await repo.addEntry(db, { type: 'expense', accountId, amountMinor: 500, date: today, categoryId: 'sys-dining', merchant: 'Cafe' });
  }
  await userEvent.setup().click(await screen.findByText('More reports'));
  await screen.findByText('Cafe: $5.00 twice.');
  expect(screen.getByRole('radio', { name: 'Insights' })).toHaveTextContent(/^Insights1$/);
});

it('keeps the shorter cash flow summary specific to Month', async () => {
  const user = userEvent.setup();
  const db = getDb();
  const accountId = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2020-01-01' });
  await repo.addEntry(db, { type: 'income', accountId, amountMinor: 10_000, date: today, categoryId: 'sys-salary' });
  await repo.addEntry(db, { type: 'expense', accountId, amountMinor: 3_500, date: today, categoryId: 'sys-shopping' });
  shell(<Analytics />);
  const hero = () => screen.getByRole('region', { name: /you kept \$65/ });
  await userEvent.setup().click(await screen.findByText('More reports'));
  expect(hero()).not.toHaveTextContent(/Net cash flow|Savings rate|Income exceeded spending/);
  for (const name of ['Day', 'Week', 'Year', 'Custom']) {
    await user.click(screen.getByRole('button', { name: 'Filters and reports' }));
    await user.click(screen.getByRole('button', { name: 'Other date ranges' }));
    await user.click(screen.getByRole('button', { name: /Change period/ }));
    await user.click(screen.getByRole('radio', { name }));
    await user.click(screen.getByRole('button', { name: 'Done' }));
    if (screen.queryByText('More reports')) await user.click(screen.getByText('More reports'));
    expect(hero()).toHaveTextContent('Net cash flow');
    expect(hero()).toHaveTextContent('Savings rate');
    expect(hero()).toHaveTextContent('Income exceeded spending by $65.00');
  }
});

it('replaces Overview on every tab switch and uses a breakdown for one month', async () => {
  const user = userEvent.setup();
  await repo.createAccount(getDb(), { name: 'Wallet', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 2000, openingDate: today });
  const { container } = shell(<Analytics />);
  for (const name of ['Overview', 'Net worth', 'Spending', 'Overview', 'Net worth']) {
    await user.click(await screen.findByRole('radio', { name }));
    expect(container.querySelectorAll('.analysis-view')).toHaveLength(1);
    if (name === 'Net worth') {
      expect(screen.queryByRole('button', { name: 'Open net worth' })).toBeNull();
      const snapshot = container.querySelector('.worth-snapshot');
      expect(snapshot).toHaveTextContent('Assets$20.00');
      expect(snapshot).toHaveTextContent('Liabilities$0.00');
      expect(snapshot?.closest('section')?.querySelector('svg')).toBeNull();
    }
  }
});
