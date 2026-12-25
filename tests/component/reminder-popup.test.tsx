import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { ReminderPopup } from '@/app/ReminderPopup';
import { Notifications, NotificationBell } from '@/features/notifications/Notifications';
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
  it('shows what is due, closes with Close, and does not come back when the app is opened again the same day', async () => {
    await seed(0);
    const user = userEvent.setup();
    const first = shell();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Phone');
    expect(dialog).toHaveTextContent('Due today');
    expect(dialog).toHaveTextContent('$60.00');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();
    shell();
    await screen.findByText('app');
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 20_000);

  it('closes with Escape, and shows nothing when nothing is near', async () => {
    await seed(0);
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

it('shows a newly overdue bill on foreground and respects acknowledgement for that day', async () => {
  await seed(10);
  // Date keeps moving after the jump: a frozen clock can stall waits on a slow runner.
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  try {
    const user = userEvent.setup();
    shell();
    await screen.findByText('app');
    expect(screen.queryByRole('dialog')).toBeNull();
    vi.setSystemTime(new Date(Date.now() + 11 * 86_400_000));
    const foreground = () => act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    foreground();
    expect(await screen.findByRole('dialog')).toHaveTextContent('Overdue');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    foreground();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally { vi.useRealTimers(); }
});

it('notices the app coming back the instant it is on screen', async () => {
  await seed(10);
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  // Runs right after the first draw, before React starts work it put off until later.
  const drawn = new MutationObserver(() => {
    if (!screen.queryByText('app')) return;
    drawn.disconnect();
    vi.setSystemTime(new Date(Date.now() + 11 * 86_400_000));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  try {
    drawn.observe(document.body, { childList: true, subtree: true });
    shell();
    expect(await screen.findByRole('dialog', {}, { timeout: 3000 })).toHaveTextContent('Overdue');
  } finally { drawn.disconnect(); vi.useRealTimers(); }
}, 20_000);

it('defers the opening reminder until a restored draft closes', async () => {
  await seed(0);
  const screenWith = (blocked: boolean) => <MemoryRouter><UIProvider><LedgerProvider fallback={null}>
    <ReminderPopup blocked={blocked} /><p>ready</p>
  </LedgerProvider></UIProvider></MemoryRouter>;
  const { rerender } = render(screenWith(true));
  await screen.findByText('ready');
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(screenWith(false));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Phone');
});

describe('attention ladder', () => {
  it('floats only what must move today, one at a time, and keeps it in Notifications after closing', async () => {
    const db = getDb();
    const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2020-01-01' });
    for (const [name, dueIn, amountMinor] of [['Gym', 0, 4_500], ['Rent', -2, 50_000], ['Phone', 2, 6_000]] as const) {
      await saveRule(db, { name, kind: 'expense', accountId: chk, amountMinor, categoryId: 'sys-utilities', frequency: 'monthly', startDate: addDays(today, dueIn) }, { today });
    }
    const user = userEvent.setup();
    const view = render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><ReminderPopup /><NotificationBell /><p>app</p></LedgerProvider></UIProvider></MemoryRouter>);
    const dialog = await screen.findByRole('dialog', { name: 'Payment reminder' });
    expect(dialog).toHaveTextContent('Overdue · 1 of 2'); // late first
    expect(dialog).toHaveTextContent('Rent');
    expect(dialog).not.toHaveTextContent('Phone'); // due soon is a heads-up, never a floating alert
    await user.click(screen.getByRole('button', { name: 'Next reminder' }));
    expect(dialog).toHaveTextContent('Due today · 2 of 2');
    expect(dialog).toHaveTextContent('Gym');
    expect(screen.queryByRole('button', { name: 'Next reminder' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Red while money must move, whatever has been read.
    expect(screen.getByRole('link', { name: 'Notifications: 2 need action' })).toBeInTheDocument();
    view.unmount();

    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Notifications /></LedgerProvider></UIProvider></MemoryRouter>);
    await screen.findByText('Needs action');
    expect(screen.getAllByRole('button', { name: 'Review bill' })).toHaveLength(2);
    expect(screen.getByText('Reminders')).toBeInTheDocument();
    expect(screen.getByText('2 need action · 1 unread')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark reminders read' }));
    expect(await screen.findByText('2 need action')).toBeInTheDocument();
    expect(screen.getByText(/· read/)).toBeInTheDocument();
  }, 20_000);

  it('shows a violet count for unread heads-up reminders and none when all is clear', async () => {
    await seed(2);
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><ReminderPopup /><NotificationBell /><p>app</p></LedgerProvider></UIProvider></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Notifications: 1 unread' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 20_000);
});
