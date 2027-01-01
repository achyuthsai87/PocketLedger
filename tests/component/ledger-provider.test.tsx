import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LedgerProvider, useLedger } from '@/app/ledger';
import { defaultSettings, getDb } from '@/data/db';
import { clearAllData, createAccount } from '@/data/repo';

it('updates preferences without reloading history and still refreshes after a ledger write', async () => {
  const db = getDb();
  await db.open();
  await clearAllData(db);
  await db.settings.put({ ...defaultSettings(), theme: 'light' });
  function Probe() {
    const { settings, fullState, totals } = useLedger();
    return <div>{settings.theme} {totals.get('USD')?.cash ?? 0} {fullState.entries.length}</div>;
  }
  render(<LedgerProvider fallback={null}><Probe /></LedgerProvider>);
  await screen.findByText('light 0 0');
  const entries = vi.spyOn(db.entries, 'toArray');
  await db.settings.update('app', { theme: 'dark' });
  await screen.findByText('dark 0 0');
  expect(entries).not.toHaveBeenCalled();
  entries.mockRestore();
  await createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 4500, openingDate: '2020-01-01' });
  await screen.findByText('dark 4500 1');
});
