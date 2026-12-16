import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { ReminderPopup } from '@/app/ReminderPopup';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { saveRule } from '@/data/recurring';
import { addDays, todayIn } from '@/domain/dates';

const today = todayIn();
const shell = () => render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><ReminderPopup /><p>app</p></LedgerProvider></UIProvider></MemoryRouter>);

beforeEach(async () => { const db = getDb(); await db.open(); await repo.clearAllData(db); });
afterEach(() => localStorage.clear());

async function seed(dueIn: number) {
  const db = getDb();
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
  await saveRule(db, { name: 'Phone', kind: 'expense', accountId: chk, amountMinor: 6_000, categoryId: 'sys-utilities', frequency: 'monthly', startDate: addDays(today, dueIn) }, { today });
}

describe('reminder pop-up', () => {
  it('shows what is due, closes with Got it, and does not come back when the app is opened again the same day', async () => {
    await seed(0);
    const user = userEvent.setup();
    const first = shell();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Phone');
    expect(dialog).toHaveTextContent('Due today');
    expect(dialog).toHaveTextContent('$60.00');
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();
    shell();
    await screen.findByText('app');
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 20_000);

  it('closes with Escape, and shows nothing when nothing is near', async () => {
    await seed(1);
    localStorage.setItem('pl-reminders-seen', JSON.stringify({ day: today, ids: ['earlier'] }));
    const user = userEvent.setup();
    shell();
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(JSON.parse(localStorage.getItem('pl-reminders-seen')!).ids).toContain('earlier');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }, 20_000);

  it('does not appear when the next bill is further away than the warning', async () => {
    await seed(20);
    shell();
    await screen.findByText('app');
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 20_000);
});
