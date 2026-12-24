import { afterEach, expect, it, vi } from 'vitest';
import { PocketLedgerDB } from '@/data/db';
import { authorizationUrl, dropboxClient, DropboxExpired, finishDropbox } from '@/data/dropbox';
import { createAccount } from '@/data/repo';
import { getSafetySnapshot, restoreWithSafetyCopy } from '@/data/safety';

const dbs: PocketLedgerDB[] = [];
async function fresh() {
  const db = new PocketLedgerDB(crypto.randomUUID());
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); sessionStorage.clear(); });
const redirect = 'https://example.org/PocketLedger/';
const key = 'test-app';
const pw = 'testing backup only';

it('requires the original state and one-time verifier before connecting', async () => {
  const send = vi.fn<typeof fetch>();
  const params = new URLSearchParams({ code: 'temporary', state: 'incorrect' });
  await authorizationUrl(key, redirect);
  await expect(finishDropbox(key, params, send)).rejects.toThrow('verified');
  expect(send).not.toHaveBeenCalled();
  const url = new URL(await authorizationUrl(key, redirect));
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.has('code_verifier')).toBe(false);
  params.set('state', url.searchParams.get('state')!);
  send.mockResolvedValueOnce(Response.json({ access_token: 'temporary-token', account_id: 'a', scope: url.searchParams.get('scope'), expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({ account_id: 'a', email: 'test@example.org' }));
  expect((await finishDropbox(key, params, send)).email).toBe('test@example.org');
  const body = send.mock.calls[0]?.[1]?.body as URLSearchParams;
  expect(body.get('code_verifier')).toHaveLength(43);
  expect(body.has('client_secret')).toBe(false);
  expect(sessionStorage.length).toBe(0);
  await expect(finishDropbox(key, params, send)).rejects.toThrow('verified');
  expect(send).toHaveBeenCalledTimes(2);
});

it('stores separate encrypted versions, verifies downloads and restores with an undo copy', async () => {
  const db = await fresh(), other = await fresh();
  await createAccount(db, { name: 'Test checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 456, openingDate: '2026-01-01' });
  const versions = new Map<string, string>();
  let corrupt = false;
  const send = vi.fn<typeof fetch>(async (url, init) => {
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer test');
    const arg = JSON.parse(headers.get('Dropbox-API-Arg')!);
    if (String(url).endsWith('/upload')) {
      expect(arg).toMatchObject({ mode: 'add', autorename: false, strict_conflict: true });
      expect(versions.has(arg.path)).toBe(false);
      expect(String(init?.body)).not.toContain('Test checking');
      versions.set(arg.path, String(init?.body));
      return Response.json({ path_display: arg.path });
    }
    return new Response(corrupt ? 'damaged' : versions.get(arg.path));
  });
  const client = dropboxClient('test', Date.now() + 60000, send);
  await client.backup(db, pw);
  await client.backup(db, pw);
  expect(versions.size).toBe(2);
  const path = [...versions.keys()][0]!;
  await expect(client.unlock(path, 'wrong')).rejects.toThrow();
  const checked = await client.unlock(path, pw);
  await restoreWithSafetyCopy(other, checked.backup, 'Test restore');
  expect(await getSafetySnapshot(other)).toBeTruthy();
  expect((await other.accounts.toArray())[0]?.name).toBe('Test checking');
  corrupt = true;
  await expect(client.backup(db, pw)).rejects.toThrow('verified');
  expect(await db.backupLog.count()).toBe(2);
}, 20000);

it('paginates, ignores unrelated files, and rejects expired credentials', async () => {
  const path = '/PocketLedger-' + crypto.randomUUID() + '.enc.json';
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ entries: [{ '.tag': 'file', path_display: '/notes.txt' }], cursor: 'more', has_more: true }))
    .mockResolvedValueOnce(Response.json({ entries: [{ '.tag': 'file', path_display: path, server_modified: '2026-01-01T00:00:00Z' }], has_more: false }))
    .mockResolvedValueOnce(new Response('', { status: 401 }));
  const client = dropboxClient('test', Date.now() + 60000, send);
  expect(await client.list()).toEqual([{ path, at: '2026-01-01T00:00:00Z' }]);
  await expect(client.download('/notes.txt')).rejects.toThrow('Invalid');
  await expect(client.download(path)).rejects.toThrow(DropboxExpired);
  await expect(dropboxClient('test', 0, send).list()).rejects.toThrow(DropboxExpired);
  expect(send).toHaveBeenCalledTimes(3);
});
