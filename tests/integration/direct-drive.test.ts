import { afterEach, expect, it, vi } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import { directDrive, Reconnect, syncDrive, tips, unlockVersion, type Drive, type Version } from '@/data/directDrive';
import { restoreWithSafetyCopy, getSafetySnapshot } from '@/data/safety';
import { createAccount } from '@/data/repo';

const dbs: PocketLedgerDB[] = [];
async function fresh() {
  const db = new PocketLedgerDB(crypto.randomUUID());
  dbs.push(db);
  await db.open();
  await db.settings.update('app', { onboarded: true });
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

function fake() {
  const data = new Map<string, string>();
  const files: Version[] = [];
  const drive: Drive = {
    expires: Date.now() + 60000,
    async account() { return { email: 'example@example.org', id: 'account' }; },
    async download(id) { return data.get(id)!; },
    async list() { return files.slice(); },
    async append(text, previous) {
      const id = 'v' + (files.length + 1);
      data.set(id, text);
      files.unshift({ id, createdTime: new Date().toISOString(), appProperties: { previous } });
      return id;
    },
  };
  return { data, drive, files };
}
const pw = 'testing drive only';
it('verifies encrypted copies, restores safely and refuses to overwrite divergent changes', async () => {
  const { drive, data, files } = fake();
  const a = await fresh(), b = await fresh();
  await createAccount(a, { name: 'Private checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 5000, openingDate: '2026-01-01' });
  await syncDrive(a, drive, 'user', pw);
  expect(data.get('v1')).not.toContain('Private checking');
  await expect(unlockVersion(drive, 'v1', 'incorrect')).rejects.toThrow();
  const copy = await unlockVersion(drive, 'v1', pw);
  await restoreWithSafetyCopy(b, copy.backup, 'Test restore');
  expect(await getSafetySnapshot(b)).toBeTruthy();
  expect((await b.accounts.toArray())[0]?.name).toBe('Private checking');
  await expect(syncDrive(b, drive, 'user', pw, 'v1')).resolves.toContain('up to date');
  await a.settings.update('app', { ownerName: 'Alice' });
  await syncDrive(a, drive, 'user', pw, 'v1');
  const cancel = vi.fn(async () => false);
  await expect(syncDrive(b, drive, 'user', pw, 'v2', cancel)).resolves.toContain('No changes');
  expect(cancel).toHaveBeenCalledOnce();
  await b.settings.update('app', { ownerName: 'Bob' });
  await expect(syncDrive(b, drive, 'user', pw, 'v2')).rejects.toThrow('Both copies changed');
  expect((await b.settings.get('app'))?.ownerName).toBe('Bob');
  expect(files).toHaveLength(2);
  expect(tips(files).map(v => v.id)).toEqual(['v2']);
  expect((await unlockVersion(drive, 'v1', pw)).backup.data.settings?.ownerName).not.toBe('Alice');
}, 20000);

it('never logs success for an unverified upload, or writes to competing branches', async () => {
  const db = await fresh();
  const { drive, files } = fake();
  drive.download = async () => 'truncated';
  await expect(syncDrive(db, drive, 'user', pw)).rejects.toThrow('verified');
  expect(await db.backupLog.count()).toBe(0);
  files.push({ ...files[0]!, id: 'other' });
  await expect(syncDrive(db, drive, 'user', pw, 'v1')).rejects.toThrow('Multiple versions');
  expect(files).toHaveLength(2);
}, 10000);

it('limits requests to private app storage, follows pagination and expires tokens', async () => {
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'next page' }))
    .mockResolvedValueOnce(Response.json({ files: [{ id: 'v2', createdTime: new Date().toISOString() }] }))
    .mockResolvedValueOnce(Response.json({ id: 'v3' }))
    .mockResolvedValueOnce(new Response('', { status: 401 }));
  const client = directDrive('test-token', Date.now() + 60000, send);
  expect(await client.list()).toHaveLength(1);
  expect(String(send.mock.calls[1]?.[0])).toContain('pageToken=next+page');
  expect(String(send.mock.calls[0]?.[0])).toContain('spaces=appDataFolder');
  await client.append('encrypted', 'v2');
  expect(send.mock.calls[2]?.[1]?.body).toContain('"parents":["appDataFolder"]');
  expect(send.mock.calls[2]?.[1]?.body).not.toContain('test-token');
  await expect(client.download('v3')).rejects.toThrow(Reconnect);
  await expect(directDrive('expired', 0, send).list()).rejects.toThrow(Reconnect);
  expect(send).toHaveBeenCalledTimes(4);
});
