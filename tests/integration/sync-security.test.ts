import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { PocketLedgerDB, SCHEMA_V1, SCHEMA_V2, SCHEMA_V3, SCHEMA_V4 } from '@/data/db';
import * as repo from '@/data/repo';
import { createBackup, readData, restoreBackup } from '@/data/backup';
import { getDatasetId, newDatasetId, setDatasetId } from '@/data/dataset';
import { generateSecret, getConnection, keyFromSecret, newConnection, normalizeSecret, scriptCall, ScriptError, setConnection, validSecret, type Connection } from '@/data/google';
import {
  adoptSheet, changeSecret, getSyncState, keepLocalVersion, patchSyncState, pendingCount, previewSheet, reauthorize, recentHistory, recordSyncFailure, recoverDiscarded, replaceSheet, setPaused, startSync, syncNow, verifySheet,
} from '@/data/sync';
import { checkBooks } from '@/domain/journal';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const SECRET = generateSecret();
const URL = 'https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec';
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))].map((x) => x.toString(16).padStart(2, '0')).join('');

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`sec-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

async function device(label: string, script: FakeScript, secret = SECRET) {
  const db = await freshDb();
  const conn: Connection = await newConnection(URL, secret, label);
  await setConnection(db, conn);
  const f = { fetchImpl: script.fetch };
  return { db, conn, f, sync: (o: Parameters<typeof syncNow>[1] = {}) => syncNow(db, { ...f, ...o }) };
}

async function withData(db: PocketLedgerDB) {
  const chk = await repo.createAccount(db, { name: 'Everyday Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 250_000, openingDate: '2026-01-01' });
  const card = await repo.createAccount(db, { name: 'Visa', accountType: 'credit_card', currencyCode: 'USD', openingBalanceMinor: -12_000, openingDate: '2026-01-01', debt: { last4: '4242', creditLimits: [{ effectiveDate: '2026-01-01', limitMinor: 500_000 }] } });
  await repo.createAccount(db, { name: 'Car loan', accountType: 'auto_loan', currencyCode: 'USD', openingBalanceMinor: -900_000, openingDate: '2026-01-01' });
  const lunch = await repo.addEntry(db, { type: 'expense', accountId: card, amountMinor: 6_000, date: '2026-12-02', merchant: 'Trader Joes', categoryId: 'sys-groceries' });
  await repo.addEntry(db, { type: 'income', accountId: chk, amountMinor: 300_000, date: '2026-12-01', categoryId: 'sys-salary' });
  return { chk, card, lunch };
}

/** A request signed by hand, so tests can tamper with any part of it. */
async function signed(secret: string, body: Record<string, unknown>, o: { ts?: number; nonce?: string; payload?: string } = {}) {
  const key = await keyFromSecret(secret);
  const payload = o.payload ?? JSON.stringify(body);
  const ts = o.ts ?? Date.now();
  const nonce = o.nonce ?? hex(crypto.getRandomValues(new Uint8Array(16)));
  const ph = hex(await crypto.subtle.digest('SHA-256', enc.encode(payload)));
  const sig = hex(await crypto.subtle.sign('HMAC', key, enc.encode(`PL1\n${ts}\n${nonce}\n${ph}`)));
  return { v: 1, ts, nonce, sig, payload };
}
async function raw(script: FakeScript, body: unknown) {
  const r = await script.fetch(URL, { method: 'POST', body: JSON.stringify(body) });
  return (await r.json()) as Record<string, unknown>;
}
const seqOf = (s: FakeScript) => Number(s.props.get('seq') ?? 0);
const metaOf = (s: FakeScript) => Object.fromEntries((s.ss.tab('Sync Metadata')?.rows ?? []).map((r) => [String(r[0]), String(r[1] ?? '')]));

describe('the secret', () => {
  it('is long and random, and survives how people paste it', () => {
    const a = generateSecret(), b = generateSecret();
    expect(a).not.toBe(b);
    expect(normalizeSecret(a)).toMatch(/^[0-9A-Z]{52}$/); // 52 × 5 bits = 260 bits
    expect(a).toMatch(/^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
    expect(normalizeSecret(` ${a.toLowerCase().replace(/-/g, ' ')}\n`)).toBe(normalizeSecret(a));
    expect(validSecret('too-short')).toBe(false);
    expect(validSecret(a)).toBe(true);
  });

  it('is kept on the device only as a signing key that can’t be read back', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const stored = await a.db.meta.get('google:connection');
    expect(JSON.stringify(stored)).not.toContain(normalizeSecret(SECRET));
    const conn = await getConnection(a.db);
    expect(conn?.key?.extractable).toBe(false);
    expect(conn?.key?.usages).toEqual(['sign']);
    await expect(crypto.subtle.exportKey('raw', conn!.key!)).rejects.toThrow();
  });

  it('is never sent: not when connecting, syncing, checking or changing it', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    await verifySheet(a.db, a.conn, a.f);
    const next = generateSecret();
    await changeSecret(a.db, next, a.f);
    await a.sync({ manual: true });
    const sent = JSON.stringify(script.calls);
    for (const s of [SECRET, next]) {
      expect(sent).not.toContain(normalizeSecret(s));
      expect(sent).not.toContain(s.slice(0, 14)); // nor a recognisable piece of it
    }
    expect(script.calls.every((c) => typeof (c._signed as { sig?: string })?.sig === 'string')).toBe(true);
  });

  it('an old app that sends the secret itself gets no data, only “update the app”', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const res = await raw(script, { action: 'changes', since: 0, secret: SECRET });
    expect(res.ok).toBe(false);
    expect(String(res.error)).toMatch(/updated PocketLedger app/);
    expect(JSON.stringify(res)).not.toMatch(/records|Trader|Checking/);
  });
});

describe('signed requests', () => {
  async function connected() {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    return { script, a };
  }

  it('unsigned requests can’t read or change anything', async () => {
    const { script } = await connected();
    const seq = seqOf(script);
    for (const body of [{ action: 'changes', since: 0 }, { action: 'ping' }, { action: 'push', records: [] }, { action: 'backups' }]) {
      const res = await raw(script, body);
      expect(res).toEqual({ ok: false, error: 'unauthorized' });
    }
    expect(seqOf(script)).toBe(seq);
    // The only unsigned answer: which app this is and whether it is set up.
    const get = await (await script.fetch(URL, { method: 'GET' })).json();
    expect(get).toEqual({ ok: true, app: 'PocketLedger', version: 3, setup: 'ready' });
  });

  it('a correctly signed request is answered', async () => {
    const { script } = await connected();
    const res = await raw(script, await signed(SECRET, { action: 'ping' }));
    expect(res).toMatchObject({ ok: true, version: 3 });
  });

  it('a tampered request is refused, and nothing changes', async () => {
    const { script } = await connected();
    const seq = seqOf(script);
    const good = await signed(SECRET, { action: 'changes', since: 0 });
    // Same signature, different request.
    expect(await raw(script, { ...good, payload: JSON.stringify({ action: 'changes', since: 1 }) })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await raw(script, { ...good, ts: good.ts + 1 })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await raw(script, { ...good, nonce: good.nonce.replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) })).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(await raw(script, { ...good, sig: good.sig.replace(/.$/, (c) => (c === '0' ? '1' : '0')) })).toMatchObject({ ok: false, error: 'unauthorized' });
    // Signed with another secret.
    expect(await raw(script, await signed(generateSecret(), { action: 'changes', since: 0 }))).toMatchObject({ ok: false, error: 'unauthorized' });
    expect(seqOf(script)).toBe(seq);
  });

  it('requests older or newer than 5 minutes are refused (clock)', async () => {
    const { script } = await connected();
    const now = Date.now();
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: now - 6 * 60_000 }))).toMatchObject({ ok: false, error: 'clock' });
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: now + 6 * 60_000 }))).toMatchObject({ ok: false, error: 'clock' });
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: now - 4 * 60_000 }))).toMatchObject({ ok: true });
  });

  it('a replayed request is refused, so a captured push can’t be applied twice', async () => {
    const { script, a } = await connected();
    await repo.addEntry(a.db, { type: 'expense', accountId: (await a.db.accounts.toArray())[0]!.id, amountMinor: 999, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();
    const lastPush = [...script.calls].reverse().find((c) => c.action === 'push')!;
    const seq = seqOf(script);
    const rows = script.ss.tab('Transactions')!.rows.length;
    expect(await raw(script, lastPush._signed)).toMatchObject({ ok: false, error: 'replay' });
    expect(seqOf(script)).toBe(seq);
    expect(script.ss.tab('Transactions')!.rows.length).toBe(rows);
  });

  it('the same request sent many times at once is accepted exactly once', async () => {
    const { script } = await connected();
    const req = await signed(SECRET, { action: 'ping' });
    const results = await Promise.all(Array.from({ length: 12 }, () => raw(script, req)));
    expect(results.filter((r) => r.ok === true)).toHaveLength(1);
    expect(results.filter((r) => r.error === 'replay')).toHaveLength(11);
  });

  it('different requests at once are all accepted, and each nonce can be used only once afterwards', async () => {
    const { script } = await connected();
    const reqs = await Promise.all(Array.from({ length: 20 }, () => signed(SECRET, { action: 'ping' })));
    expect((await Promise.all(reqs.map((r) => raw(script, r)))).every((r) => r.ok === true)).toBe(true);
    expect((await Promise.all(reqs.map((r) => raw(script, r)))).every((r) => r.error === 'replay')).toBe(true);
  });

  it('the replay memory is durable: a fresh script run (empty cache) still refuses a used request', async () => {
    const props = new Map<string, string>();
    const t = Date.now();
    const first = loadAppsScript(SECRET, { props, now: () => t });
    const req = await signed(SECRET, { action: 'ping' }, { ts: t });
    expect(await raw(first, req)).toMatchObject({ ok: true });
    const second = loadAppsScript(SECRET, { props, now: () => t }); // another execution: nothing cached, same stored properties
    expect(await raw(second, req)).toMatchObject({ ok: false, error: 'replay' });
    expect([...props.keys()].some((k) => k.startsWith('nonce.'))).toBe(true);
    expect([...props].filter(([k]) => k.startsWith('nonce.')).map(([, v]) => v).join('|')).not.toContain(SECRET); // replay records never hold the secret
  });

  it('a request that fails its signature or its clock check is never recorded as used', async () => {
    const props = new Map<string, string>();
    const script = loadAppsScript(SECRET, { props });
    const good = await signed(SECRET, { action: 'ping' });
    expect(await raw(script, { ...good, sig: '0'.repeat(64) })).toMatchObject({ ok: false, error: 'unauthorized' });
    const old = await signed(SECRET, { action: 'ping' }, { ts: Date.now() - 6 * 60_000 });
    expect(await raw(script, old)).toMatchObject({ ok: false, error: 'clock' });
    expect([...props.keys()].filter((k) => k.startsWith('nonce.'))).toEqual([]);
    expect(await raw(script, good)).toMatchObject({ ok: true }); // the real request is still welcome
  });

  it('old nonces are forgotten after 11 minutes so storage stays small, while recent ones are kept', async () => {
    const props = new Map<string, string>();
    let t = Date.now();
    const script = loadAppsScript(SECRET, { props, now: () => t });
    const nonceA = 'aa' + '0'.repeat(30), nonceB = 'aa' + '1'.repeat(30); // same bucket
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: t, nonce: nonceA }))).toMatchObject({ ok: true });
    t += 4 * 60_000;
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: t, nonce: nonceB }))).toMatchObject({ ok: true });
    expect(Object.keys(JSON.parse(props.get('nonce.aa')!))).toHaveLength(2);
    t += 8 * 60_000; // A is now 12 minutes old, B is 8
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: t, nonce: 'aa' + '2'.repeat(30) }))).toMatchObject({ ok: true });
    expect(Object.keys(JSON.parse(props.get('nonce.aa')!)).sort()).toEqual([nonceB, 'aa' + '2'.repeat(30)].sort());
  });

  it('a full bucket refuses new requests (busy) instead of forgetting nonces that are still valid', async () => {
    const props = new Map<string, string>();
    const t = Date.now();
    const full = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`bb${String(i).padStart(30, '0')}`, t]));
    props.set('nonce.bb', JSON.stringify(full));
    const script = loadAppsScript(SECRET, { props, now: () => t });
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: t, nonce: 'bb' + 'f'.repeat(30) }))).toMatchObject({ ok: false, error: 'busy' });
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { ts: t, nonce: 'cc' + 'f'.repeat(30) }))).toMatchObject({ ok: true }); // other buckets unaffected
    expect(Object.keys(JSON.parse(props.get('nonce.bb')!))).toHaveLength(120);
  });

  it('a damaged nonce record is treated as empty rather than breaking sync', async () => {
    const props = new Map<string, string>([['nonce.dd', 'not json']]);
    const script = loadAppsScript(SECRET, { props });
    expect(await raw(script, await signed(SECRET, { action: 'ping' }, { nonce: 'dd' + '3'.repeat(30) }))).toMatchObject({ ok: true });
  });

  it('after the 15-minute replay memory, an old request has long expired anyway', async () => {
    let t = Date.now();
    const script = loadAppsScript(SECRET, { now: () => t });
    const req = await signed(SECRET, { action: 'ping' }, { ts: t });
    expect(await raw(script, req)).toMatchObject({ ok: true });
    t += 16 * 60_000;
    expect(await raw(script, req)).toMatchObject({ ok: false, error: 'clock' });
  });

  it('a script without PL_SECRET (or with a short one) refuses everything and says how to fix it', async () => {
    const none = loadAppsScript(null);
    expect(await raw(none, await signed(SECRET, { action: 'ping' }))).toMatchObject({ ok: false, error: 'not_set_up' });
    expect(await (await none.fetch(URL, { method: 'GET' })).json()).toMatchObject({ setup: 'needed' });
    const short = loadAppsScript(null, { props: new Map([['PL_SECRET', 'password123']]) });
    expect(await raw(short, await signed('password123', { action: 'ping' }))).toMatchObject({ ok: false, error: 'not_set_up' });
  });

  it('the app reports a wrong secret as such, and nothing is read', async () => {
    const { script } = await connected();
    const b = await device('Mac', script, generateSecret());
    await expect(startSync(b.db, b.conn, b.f)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await b.db.accounts.count()).toBe(0);
    expect((await getSyncState(b.db)).sheetId).toBeNull();
  });

  it('the script rejects malformed data even when signed', async () => {
    const { script, a } = await connected();
    const seq = seqOf(script);
    const bad = [
      { action: 'push', device: a.conn.deviceId, records: [{ tab: 'Transactions', id: '../../x', rev: 'r1', json: '{}' }], headers: {} },
      { action: 'push', device: 'not a device', records: [], headers: {} },
      { action: 'push', device: a.conn.deviceId, records: [{ tab: 'Sync Metadata', id: 'e1', rev: 'r'.padEnd(25, '0'), json: '{}' }], headers: {} },
      { action: 'changes', since: 'everything' },
    ];
    for (const body of bad) {
      const res = await raw(script, await signed(SECRET, body));
      expect(res.ok).toBe(false);
    }
    expect(seqOf(script)).toBe(seq);
  });
});

describe('changing the secret (a lost device, a leaked secret)', () => {
  it('the script switches; other devices are asked for the new secret; nothing is lost', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);

    const next = generateSecret();
    await changeSecret(a.db, next, a.f);
    expect(script.props.get('PL_SECRET')).toBe(normalizeSecret(next));
    const x = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_234, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();

    // The Mac still has the old key: refused, and its data stays as it was.
    const before = await readData(b.db);
    const err = await b.sync().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ScriptError);
    expect((err as ScriptError).code).toBe('unauthorized');
    await recordSyncFailure(b.db, err);
    expect((await getSyncState(b.db)).lastErrorCode).toBe('unauthorized');
    expect(await readData(b.db)).toEqual(before);

    // The old secret is no longer accepted anywhere; the new one is.
    await expect(reauthorize(b.db, SECRET, b.f)).rejects.toMatchObject({ code: 'unauthorized' });
    await reauthorize(b.db, next, b.f);
    expect((await getSyncState(b.db)).lastErrorCode).toBeNull();
    await b.sync();
    expect(await b.db.entries.get(x)).toBeDefined();
    expect(checkBooks(await repo.loadState(b.db)).ok).toBe(true);
    expect((await recentHistory(b.db)).some((h) => h.kind === 'secret' && h.result === 'ok')).toBe(true);
  });

  it('a rotation that doesn’t prove the new secret is refused, and the secret stays', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const before = script.props.get('PL_SECRET');
    await expect(scriptCall(a.conn, { action: 'rotate', len: 52, wrapped: 'ab'.repeat(52), check: '0'.repeat(64) }, script.fetch)).rejects.toBeInstanceOf(ScriptError);
    await expect(scriptCall(a.conn, { action: 'rotate', len: 3, wrapped: 'abcdef', check: '0'.repeat(64) }, script.fetch)).rejects.toBeInstanceOf(ScriptError);
    expect(script.props.get('PL_SECRET')).toBe(before);
  });
});

describe('which data set a sheet holds', () => {
  it('a new device is shown the sheet’s data and downloads only after confirming; it then shares the data set', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    expect(script.props.get('datasetId')).toBe(await getDatasetId(a.db));

    const b = await device('Mac', script);
    expect(await startSync(b.db, b.conn, b.f)).toBe('confirm-download');
    const p = await previewSheet(b.db, b.conn, b.f);
    expect(p.counts).toMatchObject({ transactions: 2, accounts: 3, cards: 1, loans: 1, budgets: 0, goals: 0 });
    expect(await b.db.accounts.count()).toBe(0); // still nothing here
    expect((await b.sync()).held).toMatchObject({ reason: 'download' });
    await adoptSheet(b.db, b.conn, { ...b.f, preview: p });
    expect(await getDatasetId(b.db)).toBe(await getDatasetId(a.db));
    expect((await b.sync()).held).toBeNull();
  });

  it('a device with a different data set is never merged into the sheet', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const sheetBefore = JSON.stringify(script.ss.sheets.map((s) => s.rows));

    const c = await device('Old laptop', script);
    await repo.createAccount(c.db, { name: 'Other books', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1_000, openingDate: '2026-01-01' });
    expect(await startSync(c.db, c.conn, c.f)).toBe('choose');
    expect((await getSyncState(c.db)).hold).toMatchObject({ reason: 'choose', otherDataset: true });
    expect((await c.sync()).held).toMatchObject({ reason: 'choose' });
    expect(JSON.stringify(script.ss.sheets.map((s) => s.rows))).toBe(sheetBefore);

    // Even a hand-made push from that device is refused by the script.
    const res = await raw(script, await signed(SECRET, { action: 'push', device: c.conn.deviceId, label: 'x', dataset: await getDatasetId(c.db), schema: 3, records: [{ tab: 'Accounts', id: 'acc1', rev: 'r'.padEnd(25, 'a'), base: null, del: false, cells: ['x'], json: '{}' }], headers: { Accounts: ['Name'] } }));
    expect(res).toMatchObject({ ok: false, error: 'other_dataset' });
    expect(JSON.stringify(script.ss.sheets.map((s) => s.rows))).toBe(sheetBefore);
  });

  it('replacing the sheet makes it that device’s data set; the other device is then asked, not overwritten', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const c = await device('Old laptop', script);
    await repo.createAccount(c.db, { name: 'Other books', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 1_000, openingDate: '2026-01-01' });
    await startSync(c.db, c.conn, c.f);
    await replaceSheet(c.db, c.conn, c.f);
    expect(script.props.get('datasetId')).toBe(await getDatasetId(c.db));

    const aBefore = await readData(a.db);
    expect((await a.sync()).held).toMatchObject({ reason: 'choose', otherDataset: true });
    expect(await readData(a.db)).toEqual(aBefore);
  });

  it('a backup carries its data set id, and restoring it brings that id back', async () => {
    const db = await freshDb();
    await withData(db);
    const id = await getDatasetId(db);
    const backup = await createBackup(db, 'test');
    expect(backup.datasetId).toBe(id);
    const other = await freshDb();
    expect(await getDatasetId(other)).not.toBe(id);
    await restoreBackup(other, backup);
    expect(await getDatasetId(other)).toBe(id);
  });
});

describe('pause, history, recovery copies and checking the sheet', () => {
  it('pausing stops syncing, never saving; resuming sends what was saved meanwhile', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    await setPaused(a.db, true);
    const calls = script.calls.length;
    const x = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 500, date: '2026-12-14', categoryId: 'sys-dining' });
    expect(await a.db.entries.get(x)).toBeDefined();
    expect(await a.sync()).toMatchObject({ paused: true, pushed: 0 });
    expect(script.calls.length).toBe(calls); // nothing was sent or read
    expect(await pendingCount(a.db)).toBe(1);
    await setPaused(a.db, false);
    expect((await a.sync()).pushed).toBe(1);
    expect(await pendingCount(a.db)).toBe(0);
  });

  it('sync history records what happened, never what your transactions say', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 4_321, date: '2026-12-14', merchant: 'Secret Bakery', categoryId: 'sys-dining' });
    await a.sync();
    script.failWhen(() => true);
    const e1 = await a.sync({ manual: true }).catch((e: unknown) => e);
    await recordSyncFailure(a.db, e1);
    script.failWhen(() => true);
    await recordSyncFailure(a.db, await a.sync({ manual: true }).catch((e: unknown) => e));
    const h = await recentHistory(a.db, 50);
    expect(h.find((r) => r.kind === 'sync' && r.result === 'ok' && r.uploaded?.added === 1)).toBeDefined();
    expect(h.filter((r) => r.result === 'failed')).toHaveLength(1); // the same failure is logged once an hour
    expect(h.some((r) => r.kind === 'connect')).toBe(true);
    // Without the random id and the clock time, whose digits can happen to spell the amount (12:34:43.217).
    const text = JSON.stringify(h.map((r) => ({ ...r, id: '', at: '' })));
    expect(text).not.toMatch(/Secret Bakery|Trader Joes|Everyday Checking|4321|43\.21/);
  });

  it('the version you didn’t choose in a conflict is kept and can be brought back', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);
    const id = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 1_000, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch' });
    await a.sync();
    await b.sync();
    await repo.updateEntry(a.db, id, { type: 'expense', accountId: chk, amountMinor: 1_200, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch (A)' });
    await repo.updateEntry(b.db, id, { type: 'expense', accountId: chk, amountMinor: 1_500, date: '2026-12-14', categoryId: 'sys-dining', description: 'Lunch (B)' });
    await a.sync();
    expect((await b.sync()).conflicts).toBe(1);
    const c = (await b.db.syncConflicts.toArray())[0]!;
    await keepLocalVersion(b.db, c.key, b.f);
    expect((await b.db.entries.get(id))?.description).toBe('Lunch (B)');

    const rec = (await recentHistory(b.db, 50)).find((h) => h.kind === 'resolution')!;
    expect(rec.recovery).toMatchObject({ kept: 'device', tab: 'Transactions', id });
    expect(JSON.parse(rec.recovery!.discardedJson!).entry.description).toBe('Lunch (A)');

    await recoverDiscarded(b.db, rec.id);
    expect((await b.db.entries.get(id))?.description).toBe('Lunch (A)');
    expect(checkBooks(await repo.loadState(b.db)).ok).toBe(true);
    await expect(recoverDiscarded(b.db, rec.id)).rejects.toThrow(/already/);
    await b.sync();
    await a.sync();
    expect((await a.db.entries.get(id))?.description).toBe('Lunch (A)');
  });

  it('checking the sheet: a match after syncing, a clear difference before, and a Sync Metadata tab with no financial data', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);

    expect(await verifySheet(a.db, a.conn, a.f)).toMatchObject({ match: true, pending: 0 });
    await repo.addEntry(b.db, { type: 'expense', accountId: chk, amountMinor: 700, date: '2026-12-14', categoryId: 'sys-dining' });
    await b.sync();
    const before = await verifySheet(a.db, a.conn, a.f); // the iPhone hasn't received the Mac's change yet
    expect(before.match).toBe(false);
    expect(before.sheetRecords).toBe(before.deviceRecords + 1);
    await a.sync();
    expect(await verifySheet(a.db, a.conn, a.f)).toMatchObject({ match: true });
    expect((await getSyncState(a.db)).lastVerify?.match).toBe(true);

    const meta = metaOf(script);
    expect(meta['Database ID']).toBe(await getDatasetId(a.db));
    expect(meta['Cloud revision']).toBe(String(seqOf(script)));
    expect(meta['Last verified']).not.toBe('');
    expect(meta['Verified checksum']).toMatch(/^[0-9a-f]{64}$/);
    expect(meta['Script version']).toBe('3');
    expect(meta['Record counts']).toContain(`Transactions: ${await b.db.entries.count()}`);
    expect(JSON.stringify(meta)).not.toMatch(/Trader Joes|Everyday Checking|Visa/);
  });
});

describe('upgrading from the app that sent the secret itself', () => {
  /**
   * A device synced by 0.3.x: a version-4 database whose stored connection
   * holds the secret as text, opened by this version.
   */
  async function oldDevice() {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const rows = { meta: await a.db.meta.toArray(), tables: {} as Record<string, unknown[]> };
    for (const t of ['accounts', 'entries', 'postings', 'categories', 'settings', 'syncRecords']) rows.tables[t] = await a.db.table(t).toArray();
    const { key: _k, ...plain } = (await getConnection(a.db))!;
    const name = `${a.db.name}-v4`;
    const old = new Dexie(name);
    old.version(1).stores(SCHEMA_V1);
    old.version(2).stores(SCHEMA_V2);
    old.version(3).stores(SCHEMA_V3);
    old.version(4).stores(SCHEMA_V4);
    await old.open();
    for (const [t, list] of Object.entries(rows.tables)) await old.table(t).bulkPut(list);
    await old.table('meta').bulkPut(rows.meta.filter((m) => m.key !== 'google:connection'));
    await old.table('meta').put({ key: 'google:connection', value: { ...plain, secret: 'the-old-secret-from-code-gs', autoSync: true } });
    old.close();
    const db = new PocketLedgerDB(name);
    dbs.push(db);
    await db.open(); // the v5 upgrade runs here
    const f = { fetchImpl: script.fetch };
    return { script, a: { db, f, sync: (o: Parameters<typeof syncNow>[1] = {}) => syncNow(db, { ...f, ...o }) } };
  }

  it('drops the stored secret, asks for one, and carries on with the same sheet', async () => {
    const { script, a } = await oldDevice();
    expect(a.db.verno).toBe(7);
    // The text secret is gone from storage the moment the new version opens the database.
    expect(JSON.stringify(await a.db.meta.toArray())).not.toContain('the-old-secret');
    const conn = await getConnection(a.db);
    expect(conn).toMatchObject({ legacy: true });
    expect(conn?.key).toBeUndefined();
    await expect(a.sync()).rejects.toMatchObject({ code: 'needs_secret' });

    const seq = seqOf(script);
    await reauthorize(a.db, SECRET, a.f);
    const after = await getConnection(a.db);
    expect(after?.legacy).toBeUndefined();
    expect(after?.key?.extractable).toBe(false);
    expect(await a.sync()).toMatchObject({ held: null, pushed: 0 }); // same sheet, nothing re-sent
    expect(seqOf(script)).toBe(seq);
  });

  it('two devices that synced before data set IDs existed keep syncing: the second adopts the sheet’s ID', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device('iPhone', script);
    const { chk } = await withData(a.db);
    await startSync(a.db, a.conn, a.f);
    const b = await device('Mac', script);
    await startSync(b.db, b.conn, b.f);
    await adoptSheet(b.db, b.conn, b.f);
    // As after updating from 0.3.x: the sheet has no data set yet and each device made its own.
    script.props.delete('datasetId');
    for (const d of [a, b]) {
      await setDatasetId(d.db, newDatasetId());
      await patchSyncState(d.db, { sheetDatasetId: null });
    }
    expect(await getDatasetId(a.db)).not.toBe(await getDatasetId(b.db));

    const x = await repo.addEntry(a.db, { type: 'expense', accountId: chk, amountMinor: 800, date: '2026-12-14', categoryId: 'sys-dining' });
    await a.sync();
    expect(script.props.get('datasetId')).toBe(await getDatasetId(a.db));
    const r = await b.sync();
    expect(r.held).toBeNull();
    expect(await getDatasetId(b.db)).toBe(await getDatasetId(a.db));
    expect(await b.db.entries.get(x)).toBeDefined();
    // From now on a mismatch is real: the Mac is not adopted again.
    expect((await getSyncState(b.db)).sheetDatasetId).toBe(await getDatasetId(a.db));
  });

  it('if the sheet still runs the old script, says so instead of “wrong secret”', async () => {
    const { a } = await oldDevice();
    const oldScript = (async (_u: string, init?: RequestInit) => ({
      json: async () => ((init?.method ?? 'GET') === 'GET' ? { ok: true, app: 'PocketLedger', version: 2 } : { ok: false, error: 'Wrong secret' }),
    }) as Response) as typeof fetch;
    await expect(reauthorize(a.db, SECRET, { fetchImpl: oldScript })).rejects.toMatchObject({ code: 'outdated' });
    expect((await getConnection(a.db))?.legacy).toBe(true); // nothing saved
  });
});
