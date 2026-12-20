/**
 * Two phones editing the same books in a random order, with syncs that fail before reaching the sheet and
 * syncs whose reply is lost after the sheet saved. Whatever happens, once conflicts are answered both
 * phones must hold identical, balanced books and nothing may be waiting to send. Seeded, so every run is
 * the same sequence.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { readData } from '@/data/backup';
import { newConnection, setConnection, type Connection } from '@/data/google';
import { adoptSheet, keepLocalVersion, pendingCount, startSync, syncNow } from '@/data/sync';
import { checkBooks } from '@/domain/journal';
import { balancesByAccount } from '@/domain/ledger';
import { rng } from '../stress/generate';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
const URL = 'https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec';
const dbs: PocketLedgerDB[] = [];
let n = 0;
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

async function device(label: string, script: FakeScript) {
  const db = new PocketLedgerDB(`sync-random-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  const conn: Connection = await newConnection(URL, SECRET, label);
  await setConnection(db, conn);
  const f = { fetchImpl: script.fetch };
  return { db, conn, f, label };
}
type Device = Awaited<ReturnType<typeof device>>;

const dump = async (db: PocketLedgerDB) => {
  const d = await readData(db);
  const sort = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
  return { accounts: sort(d.accounts), entries: sort(d.entries), postings: sort(d.postings), categories: sort(d.categories), statements: sort(d.statements) };
};

describe.each([1, 2, 3])('two phones, random edits and broken syncs (seed %i)', (seed) => {
  it('end with identical, balanced books once conflicts are answered', { timeout: 60_000 }, async () => {
    const rand = rng(seed);
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const chk = await repo.createAccount(a.db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500_000, openingDate: '2026-01-01' });
    const card = await repo.createAccount(a.db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: '2026-01-01' });
    await startSync(a.db, a.conn, a.f);
    const b = await device('iPad', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    await adoptSheet(b.db, b.conn, b.f);

    const day = () => `2026-12-${String(1 + Math.floor(rand() * 20)).padStart(2, '0')}`;
    const amount = () => 100 + Math.floor(rand() * 20_000);
    const live = async (d: Device) => (await d.db.entries.toArray()).filter((e) => !e.deletedAt && e.kind === 'expense');
    const sync = async (d: Device) => {
      const r = rand();
      if (r < 0.15) script.failWhen((body) => body.action === 'push');
      else if (r < 0.3) script.loseReplyWhen((body) => body.action === 'push');
      try {
        const res = await syncNow(d.db, { ...d.f, confirmDeletes: true });
        stats.conflicts += res.conflicts;
      } catch { stats.broken++; /* the next sync catches up */ }
      script.failWhen(() => false);
      script.loseReplyWhen(() => false);
    };
    const stats = { broken: 0, conflicts: 0, answered: 0 };
    for (let step = 0; step < 150; step++) {
      const d = rand() < 0.5 ? a : b;
      const r = rand();
      const mine = await live(d);
      const target = mine[Math.floor(rand() * mine.length)];
      if (r < 0.35 || !target) {
        if (rand() < 0.7) await repo.addEntry(d.db, { type: 'expense', accountId: rand() < 0.5 ? chk : card, amountMinor: amount(), date: day(), categoryId: 'sys-dining' });
        else await repo.addTransfer(d.db, { fromAccountId: chk, toAccountId: card, amountMinor: amount(), date: day() });
      } else if (r < 0.55) {
        await repo.updateEntry(d.db, target.id, { type: 'expense', accountId: chk, amountMinor: amount(), date: day(), categoryId: 'sys-groceries', description: `edit ${step}` });
      } else if (r < 0.65) {
        await repo.deleteEntry(d.db, target.id);
      } else {
        await sync(d);
      }
    }

    // Answer every conflict by keeping the phone's own version, syncing both until nothing is left.
    for (let round = 0; round < 10; round++) {
      for (const d of [a, b]) {
        await syncNow(d.db, { ...d.f, confirmDeletes: true });
        for (const c of await d.db.syncConflicts.toArray()) { await keepLocalVersion(d.db, c.key, d.f); stats.answered++; }
      }
      if (!(await a.db.syncConflicts.count()) && !(await b.db.syncConflicts.count()) && !(await pendingCount(a.db)) && !(await pendingCount(b.db))) break;
    }
    await syncNow(a.db, a.f);
    await syncNow(b.db, b.f);

    expect(await a.db.syncConflicts.count()).toBe(0);
    expect(await b.db.syncConflicts.count()).toBe(0);
    expect(await pendingCount(a.db)).toBe(0);
    expect(await pendingCount(b.db)).toBe(0);
    expect(await dump(a.db)).toEqual(await dump(b.db));
    const sa = await repo.loadState(a.db);
    expect(checkBooks(sa).ok).toBe(true);
    expect(balancesByAccount(sa)).toEqual(balancesByAccount(await repo.loadState(b.db)));
    expect(sa.entries.length).toBeGreaterThan(20);
    // The run really did break syncs and create conflicts, not just the easy path.
    expect(stats.broken).toBeGreaterThan(2);
    expect(stats.answered).toBeGreaterThan(0);
  });
});
