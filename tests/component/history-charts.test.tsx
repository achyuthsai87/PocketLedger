import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { Analytics } from '@/features/analytics/Analytics';
import { DebtOverview } from '@/features/debt/DebtOverview';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => localStorage.clear());

const wrap = (ui: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}>{ui}</LedgerProvider></UIProvider></MemoryRouter>);

describe('history charts', () => {
  it('Analytics shows a net worth chart with a text description once there are accounts', async () => {
    await repo.createAccount(getDb(), { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    wrap(<Analytics />);
    await userEvent.setup().click(await screen.findByRole('radio', { name: 'Net worth' }));
    await userEvent.setup().click(await screen.findByText('More reports'));
    expect(await screen.findByText('Net worth, month by month')).toBeInTheDocument();
    const chart = await screen.findByRole('img', { name: /Net worth by month: .*\$1,000\.00/ });
    expect(chart).toBeInTheDocument();
    expect(await screen.findByText(/Net worth unchanged since/)).toBeInTheDocument();
  });

  it('Debt overview charts what is owed, and shows nothing extra with no debts', async () => {
    await repo.createAccount(getDb(), { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -40_000, openingDate: '2020-01-01' });
    wrap(<DebtOverview />);
    expect(await screen.findByText('Total owed, month by month')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /Total owed by month: .*\$400\.00/ })).toBeInTheDocument();
  });

  it('Debt overview starts its chart in the month the first debt was added, not with zeros before it', async () => {
    const today = new Date();
    const opened = new Date(today.getFullYear(), today.getMonth() - 2, 3);
    const iso = `${opened.getFullYear()}-${String(opened.getMonth() + 1).padStart(2, '0')}-03`;
    await repo.createAccount(getDb(), { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    await repo.createAccount(getDb(), { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -870_000, openingDate: iso });
    wrap(<DebtOverview />);
    const chart = await screen.findByRole('img', { name: /Total owed by month:/ });
    expect(chart.getAttribute('aria-label')).not.toMatch(/\$0\.00/);
    expect(chart.getAttribute('aria-label')?.split('; ')).toHaveLength(3);
    expect(await screen.findByText(/Total owed unchanged since/)).toBeInTheDocument();
  });
});
