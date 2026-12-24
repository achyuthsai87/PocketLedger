import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { ConfirmHost, Toaster } from '@/components/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { todayIn } from '@/domain/dates';
import { nextPayday } from '@/domain/payday';
import { CushionCard, PaydayCard } from '@/features/settings/PaydayCard';
import { useSafeToSpend } from '@/app/useSafeToSpend';
import { SafeToSpendCard } from '@/features/home/SafeToSpendCard';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 300_000, openingDate: '2020-01-01' });
});
afterEach(() => localStorage.clear());

const line = (re: RegExp) => (_: string, el: Element | null) => el?.tagName === 'P' && re.test(el.textContent ?? '');

function Card() {
  return <SafeToSpendCard r={useSafeToSpend()} />;
}
const renderScreen = () => render(
  <MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Card /><PaydayCard /><CushionCard /><ConfirmHost /><Toaster /></LedgerProvider></UIProvider></MemoryRouter>,
);

describe('payday and cushion', () => {
  it('saving a once-a-month payday makes Safe to spend run to payday', async () => {
    const user = userEvent.setup();
    renderScreen();
    expect(await screen.findByText(line(/available cash after reserves.*a day until (?!payday)/))).toBeInTheDocument(); // the end of the month at first
    await user.click(screen.getByLabelText(/Once a month/));
    await user.selectOptions(screen.getByLabelText('Day of the month'), '25');
    await user.click(screen.getByRole('button', { name: 'Save payday' }));
    await waitFor(async () => expect((await getDb().settings.get('app'))?.payday).toEqual({ frequency: 'monthly', days: [25], weekend: 'same' }));
    expect(await screen.findByText(line(/available cash after reserves.*a day until payday$/))).toBeInTheDocument();
    const day = nextPayday({ frequency: 'monthly', days: [25] }, todayIn())!;
    expect(screen.getByText(/^Payday /)).toBeInTheDocument();
    expect(day).toMatch(/-25$/);
  });

  it('every 2 weeks needs one known payday before it can be saved', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByLabelText(/Every 2 weeks/));
    await user.click(screen.getByRole('button', { name: 'Save payday' }));
    expect(await screen.findByText('Enter the date of one payday, such as your last one.')).toBeInTheDocument();
    expect((await getDb().settings.get('app'))?.payday).toBeUndefined();
  });

  it('a cushion is held back last and shown in the working', async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.type(await screen.findByLabelText('Cushion in USD'), '500');
    await user.click(screen.getByRole('button', { name: 'Save cushion' }));
    await waitFor(async () => expect((await getDb().settings.get('app'))?.cushions).toEqual({ USD: 50_000 }));
    await user.click(screen.getByRole('button', { name: /How it’s calculated/ }));
    expect(await screen.findByText(/Your cushion/)).toBeInTheDocument();
    expect(screen.getAllByText('$2,500.00').length).toBeGreaterThan(0);
  });
});
