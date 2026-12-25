import { createCheckedBackup, encryptBackup, readBackup, recordBackup } from './backup';
import type { PocketLedgerDB } from './db';

const api = 'https://api.dropboxapi.com';
const content = 'https://content.dropboxapi.com/2/files/';
const scopes = 'account_info.read files.metadata.read files.content.read files.content.write';
const pendingKey = 'pl:dropbox:pkce';
const filename = /^\/PocketLedger-[a-f0-9-]{36}\.enc\.json$/i;
export type DropboxVersion = { path: string; at: string };
export class DropboxExpired extends Error {
  constructor() { super('Dropbox access expired. Connect again to continue.'); }
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function authorizationUrl(appKey: string, redirect: string) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  sessionStorage.setItem(pendingKey, JSON.stringify({ verifier, state, redirect, at: Date.now() }));
  return 'https://www.dropbox.com/oauth2/authorize?' + new URLSearchParams({
    client_id: appKey, response_type: 'code', redirect_uri: redirect, state, scope: scopes,
    code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: 'S256', token_access_type: 'online',
  });
}

async function post(url: string, init: RequestInit, send: typeof fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await send(url, { ...init, method: 'POST', signal: controller.signal, redirect: 'error',
      credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (res.status === 401) throw new DropboxExpired();
    if (res.status === 507) throw new Error('Your Dropbox is full. Free up space and try again.');
    if (res.status === 429) throw new Error('Dropbox is busy. Try again later.');
    if (!res.ok) throw new Error('Dropbox could not complete the request. Check permissions and refresh before retrying.');
    return await res.text();
  } catch (e) {
    if (controller.signal.aborted || e instanceof TypeError) throw new Error('Dropbox didn’t respond. Check your connection and refresh before retrying.', { cause: e });
    throw e;
  } finally { clearTimeout(timer); }
}

export async function finishDropbox(appKey: string, params: URLSearchParams, send = fetch) {
  const pending = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
  sessionStorage.removeItem(pendingKey);
  if (!pending || params.get('state') !== pending.state || Date.now() - pending.at > 600000) {
    throw new Error('Dropbox sign-in could not be verified. Connect again from the same browser.');
  }
  const code = params.get('code');
  if (!code || params.has('error')) throw new Error('Dropbox sign-in was cancelled.');
  const response = JSON.parse(await post(api + '/oauth2/token', { body: new URLSearchParams({
    code, client_id: appKey, code_verifier: pending.verifier, redirect_uri: pending.redirect, grant_type: 'authorization_code',
  }) }, send));
  if (!response.access_token || !(response.expires_in > 30) ||
    !scopes.split(' ').every(s => response.scope?.split(' ').includes(s))) throw new DropboxExpired();
  const client = dropboxClient(response.access_token, Date.now() + (response.expires_in - 30) * 1000, send);
  const account = await client.account();
  if (!account.email || !account.account_id || account.account_id !== response.account_id) throw new Error('Couldn’t confirm your Dropbox account.');
  return { client, email: String(account.email) };
}

export function dropboxClient(token: string, expires: number, send = fetch) {
  function call(url: string, headers: Record<string, string>, body?: string) {
    if (Date.now() >= expires) throw new DropboxExpired();
    return post(url, { headers: { ...headers, Authorization: 'Bearer ' + token }, body }, send);
  }
  const rpc = async (path: string, arg: unknown) => JSON.parse(await call(api + '/2/' + path,
    { 'Content-Type': 'application/json' }, JSON.stringify(arg)));
  const download = async (path: string) => {
    if (!filename.test(path)) throw new Error('Invalid backup name.');
    return call(content + 'download', { 'Dropbox-API-Arg': JSON.stringify({ path }) });
  };
  return {
    expires, download,
    account: () => rpc('users/get_current_account', null),
    async list() {
      const versions: DropboxVersion[] = [];
      const cursors = new Set<string>();
      let page = await rpc('files/list_folder', { path: '' });
      for (;;) {
        if (!Array.isArray(page.entries) || typeof page.has_more !== 'boolean') throw new Error('Incomplete Dropbox list. Refresh to retry.');
        for (const entry of page.entries) {
          if (entry['.tag'] === 'file' && filename.test(entry.path_display) && Number.isFinite(Date.parse(entry.server_modified))) {
            versions.push({ path: entry.path_display, at: entry.server_modified });
          }
        }
        if (!page.has_more) return versions.sort((a, b) => b.at.localeCompare(a.at));
        if (!page.cursor || cursors.has(page.cursor)) throw new Error('Incomplete Dropbox list. Refresh to retry.');
        cursors.add(page.cursor);
        page = await rpc('files/list_folder/continue', { cursor: page.cursor });
      }
    },
    async backup(db: PocketLedgerDB, password: string) {
      const copy = await createCheckedBackup(db, __APP_VERSION__);
      const text = JSON.stringify(await encryptBackup(copy, password));
      const checked = await readBackup(text, password);
      if (!checked.ok || checked.backup.integrity.sha256 !== copy.integrity.sha256) throw new Error('Backup validation failed before upload.');
      const path = '/PocketLedger-' + crypto.randomUUID() + '.enc.json';
      const result = JSON.parse(await call(content + 'upload', {
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({ path, mode: 'add', autorename: false, strict_conflict: true }),
      }, text));
      if (result.path_display !== path || await download(path) !== text) throw new Error('Dropbox upload could not be verified. Earlier versions are unchanged.');
      await recordBackup(db, { destination: 'dropbox', status: 'success', recordCounts: copy.integrity.counts });
    },
    async unlock(path: string, password: string) {
      const checked = await readBackup(await download(path), password);
      if (!checked.ok) throw new Error(checked.errors.join(' '));
      if (!checked.encrypted) throw new Error('Expected an encrypted backup.');
      return checked;
    },
  };
}
