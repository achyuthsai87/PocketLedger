import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveRule } from '@/data/recurring';
import { addDays, addMonths, todayIn } from '@/domain/dates';
import { Recurring } from '@/features/recurring/Recurring';
import { Analytics } from '@/features/analytics/Analytics';

const today = todayIn();
let checking = '';
beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  checking = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());
const shell = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}</LedgerProvider></UIProvider></MemoryRouter>);

describe('Subscriptions', () => {
  it('lists flagged bills with their yearly cost, and the flag can be turned on in the rule sheet', async () => {
    const db = getDb();
    await saveRule(db, { name: 'Netflix', kind: 'expense', accountId: checking, amountMinor: 1_599, categoryId: 'sys-subscriptions', frequency: 'monthly', startDate: addDays(today, 5), isSubscription: true }, { today });
    await saveRule(db, { name: 'Rent', kind: 'expense', accountId: checking, amountMinor: 90_000, categoryId: 'sys-housing', frequency: 'monthly', startDate: addDays(today, 6) }, { today });
    const user = userEvent.setup();
    shell(<Recurring />);
    expect(await screen.findByText('Subscriptions')).toBeInTheDocument();
    expect(screen.getByText('$191.88/yr')).toBeInTheDocument();
    expect(screen.queryByLabelText('Edit subscription: Rent')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit subscription: Netflix' }));
    expect(await screen.findByRole('switch', { name: /This is a subscription/ })).toBeChecked();
  }, 20_000);
});

describe('Analytics insight cards', () => {
  it('shows the monthly report and what-if but omits empty alerts once there is a month of history, without writing anything', async () => {
    const db = getDb();
    const start = addMonths(today.slice(0, 7) + '-01', -2);
    await repo.addEntry(db, { type: 'income', accountId: checking, amountMinor: 300_000, date: start, categoryId: 'sys-salary' });
    await repo.addEntry(db, { type: 'expense', accountId: checking, amountMinor: 20_000, date: addDays(start, 1), categoryId: 'sys-dining', merchant: 'Cafe' });
    const before = (await db.entries.count()) + (await db.postings.count());
    shell(<Analytics />);
    const user = userEvent.setup();
    await userEvent.setup().click(await screen.findByText('More reports'));
    expect(await screen.findAllByText('Monthly report')).toHaveLength(1);
    await user.click(screen.getByRole('radio', { name: 'Insights' }));
    expect(screen.queryByText('Monthly report')).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Period length' })).toBeNull();
    expect(screen.queryByText('Charges to review')).toBeNull();
    await userEvent.setup().click(await screen.findByText('More reports'));
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Report' }), 'What if');
    expect(screen.getByText('What if…')).toBeInTheDocument();
    expect((await db.entries.count()) + (await db.postings.count())).toBe(before);
  }, 20_000);
});

describe('Investments card and SIP calculator', () => {
  it('shows the spread and the SIP plans on Analytics', async () => {
    const db = getDb();
    const inv = await repo.createAccount(db, { name: 'Brokerage', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    const { saveHolding } = await import('@/data/holdings');
    await saveHolding(db, { accountId: inv, name: 'World ETF', unitsMicro: 1_000_000, costMinor: 80_000, valueMinor: 90_000, valueDate: today, assetClass: 'etf', sip: { amountMinor: 10_000, frequency: 'monthly', startDate: addDays(today, -40) } }, { today });
    await repo.addEntry(db, { type: 'income', accountId: checking, amountMinor: 1_000, date: addDays(today, -35), categoryId: 'sys-salary' });
    shell(<Analytics />);
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'Net worth' }));
    await userEvent.setup().click(await screen.findByText('More reports'));
    await userEvent.setup().selectOptions(screen.getByRole('combobox', { name: 'Report' }), 'Investments');
    expect(await screen.findByText('Investments', {selector: ':not(option)'})).toBeInTheDocument();
    expect(screen.getByText('ETF')).toBeInTheDocument();
    expect(screen.getByText(/a month in SIPs/)).toBeInTheDocument();
    expect(screen.getByText(/scheduled so far/)).toBeInTheDocument();
  }, 20_000);
});
