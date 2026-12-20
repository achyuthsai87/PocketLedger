import { afterEach, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { newConnection, setConnection, type Connection } from '@/data/google';
import { adoptSheet, getSyncState, startSync, syncNow, takeRemoteVersion } from '@/data/sync';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
const URL = 'https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec';
const dbs: PocketLedgerDB[] = [];
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

async function device(label: string, fetchImpl: FakeScript['fetch']) {
  const db = new PocketLedgerDB(`edit-during-${label}-${Date.now()}`);
  dbs.push(db);
  await db.open();
  const conn: Connection = await newConnection(URL, SECRET, label);
  await setConnection(db, conn);
  return { db, conn, f: { fetchImpl } };
}

it('keeps an edit made here while a sync is downloading, and asks about it', async () => {
  const script = loadAppsScript(SECRET);
  // Runs once, after the next reply from the sheet arrives and before the app applies it.
  let duringReply: (() => Promise<void>) | null = null;
  const slow: FakeScript['fetch'] = async (input, init) => {
    const res = await script.fetch(input, init);
    const run = duringReply;
    duringReply = null;
    if (run) await run();
    return res;
  };
  const a = await device('A', slow);
  const b = await device('B', script.fetch);
  const id = await repo.createAccount(a.db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1000, openingDate: '2026-01-01' });
  await startSync(a.db, a.conn, a.f);
  await startSync(b.db, b.conn, b.f);
  if ((await getSyncState(b.db)).hold) await adoptSheet(b.db, b.conn, b.f);

  const onB = (await b.db.accounts.get(id))!;
  await b.db.accounts.put({ ...onB, name: 'Renamed on B' });
  await syncNow(b.db, b.f);

  duringReply = async () => {
    const cur = (await a.db.accounts.get(id))!;
    await a.db.accounts.put({ ...cur, name: 'Typed on A' });
  };
  const r = await syncNow(a.db, a.f);
  expect((await a.db.accounts.get(id))!.name).toBe('Typed on A');
  expect(r.pulled).toBe(0);
  const conflict = (await a.db.syncConflicts.toArray())[0]!;
  expect(conflict.localJson).toContain('Typed on A');
  expect(conflict.remote.json).toContain('Renamed on B');

  // Choosing the sheet's version still works afterwards.
  await takeRemoteVersion(a.db, conflict.key);
  expect((await a.db.accounts.get(id))!.name).toBe('Renamed on B');
});
