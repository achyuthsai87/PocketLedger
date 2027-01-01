import { afterEach, describe, expect, it } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { readData } from '@/data/backup';
import { newConnection, setConnection, type Connection } from '@/data/google';
import {
  backupDue, downloadDriveBackup, driveBackupNow, getBackupKey, getDriveState, listDriveBackups, nextBackupAt, openDriveBackup, patchDriveState, setBackupPassword,
} from '@/data/driveBackup';
import { getSafetySnapshot, restoreWithSafetyCopy, undoFromSafetySnapshot } from '@/data/safety';
import { loadAppsScript, type FakeScript } from '../fakes/appsScript';

const SECRET = 'K7Q2-9XMB-4TRW-HZ8C-1NPV-6DGS-3JFE-0YAK-5WMT-8RQB-2CXZ-7HNP-4VGD';
const URL = 'https://script.google.com/macros/s/AKfycbx_TEST_deployment_id_123/exec';
const PASSWORD = 'a long backup password';
const FAST = 100_000; // PBKDF2 rounds in tests only: the smallest the app accepts (it uses 600,000)

let n = 0;
const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`drive-${Date.now()}-${++n}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

async function device(script: FakeScript, withPassword = true) {
  const db = await freshDb();
  const conn: Connection = await newConnection(URL, SECRET, 'iPhone');
  await setConnection(db, conn);
  if (withPassword) {
    await setBackupPassword(db, PASSWORD, FAST);
    await patchDriveState(db, { enabled: true });
  }
  const chk = await repo.createAccount(db, { name: 'Checking Ünïcode ✓', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 250_000, openingDate: '2026-01-01' });
  await repo.addEntry(db, { type: 'expense', accountId: chk, amountMinor: 4_500, date: '2026-12-02', categoryId: 'sys-groceries', merchant: 'Corner shop' });
  return { db, conn, chk, f: { fetchImpl: script.fetch } };
}

const dated = (s: FakeScript) => s.drive.live(/^PocketLedger_\d{4}/).map((f) => f.name).sort();
const latest = (s: FakeScript) => s.drive.live(/_latest\.json$/);

describe('daily Drive backups', () => {
  it('keeps the last confirmed copy through a dropped connection and clears retry state on recovery', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    const previous = await getDriveState(d.db);
    const today = '2026-12-14';
    await expect(driveBackupNow(d.db, d.conn, { today, fetchImpl: async () => { throw new TypeError('Connection lost'); } }))
      .rejects.toMatchObject({ code: 'network' });
    expect(await getDriveState(d.db)).toMatchObject({
      lastFile: previous.lastFile, lastSuccessAt: previous.lastSuccessAt, retryable: true, attempt: 1,
    });
    await driveBackupNow(d.db, d.conn, { today, fetchImpl: async () => Response.json({ ok: false, error: 'unauthorized' }) }).catch(() => undefined);
    expect(await getDriveState(d.db)).toMatchObject({ retryable: false, lastErrorCode: 'unauthorized' });
    await driveBackupNow(d.db, d.conn, { ...d.f, today });
    expect(await getDriveState(d.db)).toMatchObject({ lastErrorCode: null, lastError: null, attempt: 0 });
  });

  it('uploads an encrypted, verified backup with a dated name and a latest copy', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    const k = await getBackupKey(d.db);
    expect(k?.key.extractable).toBe(false); // the key can be used here, never read out
    const r = await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    expect(dated(script)).toEqual(['PocketLedger_2026-12-13.json']);
    expect(latest(script)).toHaveLength(1);
    const file = script.drive.live(/2026-12-13/)[0]!;
    expect(file.content).not.toMatch(/Corner shop|Checking/); // encrypted
    expect(JSON.parse(file.content)).toMatchObject({ format: 'pocketledger-backup-encrypted', keyId: k?.keyId, cipher: { name: 'AES-GCM' } });
    expect(file.appProperties).toMatchObject({ date: '2026-12-13', enc: '1', device: 'iPhone', tx: '1', acc: '1' });
    expect(r.file.sha256).toBe(file.sha256Checksum);
    expect(latest(script)[0]!.content).toBe(file.content);
    const st = await getDriveState(d.db);
    expect(st.lastSuccessAt).not.toBeNull();
    expect(st.lastError).toBeNull();
    expect(await d.db.backupLog.toArray()).toEqual([expect.objectContaining({ destination: 'google-drive', status: 'success' })]);
  });

  it('one file per day: unchanged data is not uploaded twice; new data replaces that day’s file', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    const again = await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    // The data didn't change, but each upload is freshly encrypted, so it is a new file that replaces the old one.
    expect(dated(script)).toEqual(['PocketLedger_2026-12-13.json']);
    expect(again.file.name).toBe('PocketLedger_2026-12-13.json');
    await repo.addEntry(d.db, { type: 'expense', accountId: d.chk, amountMinor: 100, date: '2026-12-13', categoryId: 'sys-dining' });
    await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    expect(dated(script)).toEqual(['PocketLedger_2026-12-13.json']);
    expect(script.drive.live(/2026-12-13/)[0]!.appProperties?.tx).toBe('2');
    // Replaced files went to Drive's trash, not deleted.
    expect([...script.drive.files.values()].filter((f) => f.trashed && /2026-12-13/.test(f.name)).length).toBeGreaterThanOrEqual(2);
  });

  it('reads back the encrypted file when Drive omits its checksum', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    const get = script.drive.Files.get;
    script.drive.Files.get = id => ({ ...get(id), sha256Checksum: undefined });
    const result = await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    expect(script.calls.some(call => call.action === 'fetchBackup' && call.id === result.file.id)).toBe(true);
    expect((await getDriveState(d.db)).lastSuccessAt).not.toBeNull();
  });

  it('does not log success when the read-back differs despite matching size', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    const get = script.drive.Files.get;
    script.drive.Files.get = id => ({ ...get(id), sha256Checksum: undefined });
    script.failWhen(call => {
      if (call.action === 'fetchBackup') {
        const file = script.drive.files.get(String(call.id))!;
        delete file.sha256Checksum;
        file.content = file.content.slice(0, -1) + 'x';
      }
      return false;
    });
    await expect(driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' })).rejects.toThrow(/didn’t confirm/);
    expect((await getDriveState(d.db)).lastSuccessAt).toBeNull();
    expect(script.calls.some(call => call.action === 'prune')).toBe(false);
    expect(await d.db.backupLog.toArray()).toEqual([expect.objectContaining({ status: 'failed' })]);
  });

  it.each([1, 2])('keeps both previous copies after same-size corruption of upload %i without checksums', async index => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    const opts = { ...d.f, today: '2026-12-13' };
    await driveBackupNow(d.db, d.conn, opts);
    const before = script.drive.live().map(f => f.id).sort();
    const create = script.drive.Files.create;
    let count = 0;
    script.drive.Files.create = (metadata, blob) => {
      if (++count === index) script.drive.corruptNextUpload = true;
      const result = create(metadata, blob);
      delete script.drive.files.get(result.id)!.sha256Checksum;
      return result;
    };
    await expect(driveBackupNow(d.db, d.conn, opts)).rejects.toThrow(/didn’t store/);
    expect(script.drive.live().map(f => f.id).sort()).toEqual(before);
    expect((await d.db.backupLog.toArray()).filter(row => row.status === 'success')).toHaveLength(1);
  });

  it('if Drive stores something different, the upload fails and the previous backup stays', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-12' });
    const before = script.drive.live().map((f) => f.id).sort();
    script.drive.corruptNextUpload = true;
    await expect(driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' })).rejects.toThrow(/didn’t store the backup correctly/);
    expect(script.drive.live().map((f) => f.id).sort()).toEqual(before);
    const st = await getDriveState(d.db);
    expect(st.lastError).toMatch(/correctly/);
    expect(st.attempt).toBe(1);
    expect(await d.db.backupLog.toArray()).toContainEqual(expect.objectContaining({ destination: 'google-drive', status: 'failed', errorMessage: expect.stringMatching(/correctly/) }));
    // Next attempt succeeds.
    await driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' });
    expect(dated(script)).toEqual(['PocketLedger_2026-12-12.json', 'PocketLedger_2026-12-13.json']);
  });

  it('cleans up old backups only after a verified upload, following the retention rules', async () => {
    const script = loadAppsScript(SECRET);
    const d = await device(script);
    const start = new Date('2026-01-01T00:00:00Z');
    let today = '';
    for (let i = 0; i < 100; i++) {
      const x = new Date(start);
      x.setUTCDate(x.getUTCDate() + i * 3); // every 3 days for ~10 months
      today = x.toISOString().slice(0, 10);
      await driveBackupNow(d.db, d.conn, { ...d.f, today });
    }
    const kept = dated(script);
    expect(kept.length).toBeLessThanOrEqual(30 + 12 + 12);
    expect(kept).toContain(`PocketLedger_${today}.json`);
    expect(kept.length).toBeGreaterThan(30);
    // January's newest backup is kept as the monthly one; older January days went to Drive's trash.
    expect(kept).toContain('PocketLedger_2026-01-31.json');
    expect(kept).not.toContain('PocketLedger_2026-01-04.json');
    expect([...script.drive.files.values()].some((f) => f.trashed && f.name === 'PocketLedger_2026-01-04.json')).toBe(true);
  });

  it('restores on a new device with the password, after full checks; the old data can be brought back', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device(script);
    await driveBackupNow(a.db, a.conn, { ...a.f, today: '2026-12-13' });

    const b = await freshDb();
    const conn = await newConnection(URL, SECRET, 'Mac');
    await setConnection(b, conn);
    await repo.createAccount(b, { name: 'Old wallet', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 1_000, openingDate: '2026-01-01' });
    const list = await listDriveBackups(conn, script.fetch);
    expect(list.files.map((f) => f.date)).toEqual(['2026-12-13']);
    expect(list.latest?.name).toBe('PocketLedger_latest.json');
    const { text } = await downloadDriveBackup(conn, list.files[0]!.id, script.fetch);
    expect(await openDriveBackup(b, text)).toMatchObject({ ok: false, reason: 'needs_password' });
    expect(await openDriveBackup(b, text, 'wrong password!!')).toMatchObject({ ok: false, reason: 'wrong_password' });
    const check = await openDriveBackup(b, text, PASSWORD);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    await restoreWithSafetyCopy(b, check.backup, 'Before restoring a Drive backup');
    const da = await readData(a.db), db2 = await readData(b);
    expect(db2.entries).toEqual(da.entries);
    expect(db2.accounts).toEqual(da.accounts);
    expect(await getSafetySnapshot(b)).toMatchObject({ reason: 'Before restoring a Drive backup', counts: { accounts: 1 } });
    await undoFromSafetySnapshot(b);
    expect((await readData(b)).accounts.map((x) => x.name)).toEqual(['Old wallet']);
  });

  it('a backup changed in Drive is refused when downloaded', async () => {
    const script = loadAppsScript(SECRET);
    const a = await device(script);
    await driveBackupNow(a.db, a.conn, { ...a.f, today: '2026-12-13' });
    const f = script.drive.live(/2026-12-13/)[0]!;
    f.content = f.content.replace(/"ciphertext":"(.)/, (_m, c: string) => `"ciphertext":"${c === 'A' ? 'B' : 'A'}`);
    await expect(downloadDriveBackup(a.conn, f.id, script.fetch)).rejects.toThrow(/checksum/);
  });

  it('works out when a backup is due', async () => {
    const now = Date.parse('2026-12-13T12:00:00Z');
    expect(backupDue({ enabled: true, lastSuccessAt: null, lastFile: null, lastAttemptAt: null, lastError: null, attempt: 0 }, now)).toBe(true);
    const st = { enabled: true, lastSuccessAt: '2026-12-12T13:00:00Z', lastFile: null, lastAttemptAt: null, lastError: null, attempt: 0 };
    expect(backupDue(st, now)).toBe(false);
    expect(nextBackupAt(st)).toBe('2026-12-13T13:00:00.000Z');
    expect(backupDue(st, Date.parse('2026-12-13T13:00:00Z'))).toBe(true);
    expect(backupDue({ ...st, enabled: false }, now + 9e9)).toBe(false);
  });

  it('explains when the script has no Drive service', async () => {
    const script = loadAppsScript(SECRET, { drive: null });
    const d = await device(script);
    await expect(driveBackupNow(d.db, d.conn, { ...d.f, today: '2026-12-13' })).rejects.toMatchObject({ code: 'no_drive' });
  });
});
