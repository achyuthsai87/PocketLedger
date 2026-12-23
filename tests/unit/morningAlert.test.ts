import { expect, it, vi } from 'vitest';
import { Book } from '../helpers';
import { PocketLedgerDB } from '@/data/db';
import { currentMorningAlert } from '@/morningWorker';

it('reads fresh balances, reserves and ledger dates without an open app', async () => {
  const db = new PocketLedgerDB();
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-12-30T19:30:00Z'));
    await db.open();
    await db.settings.update('app', { onboarded: true, locale: 'en-US', timeZone: 'Pacific/Kiritimati' });
    expect(await currentMorningAlert()).toContain('checking or cash');
    const b = new Book();
    b.account('Checking', 'checking', 12000);
    await db.accounts.bulkPut(b.state.accounts);
    await db.entries.bulkPut(b.state.entries);
    await db.postings.bulkPut(b.state.postings);
    expect(await currentMorningAlert()).toBe('Safe to Spend · $120.00 through Dec 31 · About $120.00 a day');
    await db.settings.update('app', { timeZone: 'UTC', cushions: { USD: 2000 } });
    expect(await currentMorningAlert()).toBe('Safe to Spend · $100.00 through Dec 31 · About $50.00 a day');
    await db.settings.update('app', { cushions: { USD: 13000 } });
    expect(await currentMorningAlert()).toContain('Using $10.00 of your cushion');
  } finally {
    vi.useRealTimers();
    await db.delete();
  }
});
