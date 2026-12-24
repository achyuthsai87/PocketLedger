import { backupFileFor, readData, encryptBackup, readBackup, recordBackup } from './backup';
import { getDatasetId } from './dataset';
import type { PocketLedgerDB } from './db';
import { getMeta, setMeta } from './repo';

const root = 'https://www.googleapis.com';
const api = '/drive/v3/files';
const name = 'PocketLedger-v1.enc.json';
const validId = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id);
export const scope = 'https://www.googleapis.com/auth/drive.appdata';

export type Version = { id: string; createdTime: string; appProperties?: { previous?: string } };
export class Reconnect extends Error {
  constructor() { super('Google access expired or was denied. Connect again to continue.'); }
}

// App-private storage only. No update, trash or delete operations.
export function directDrive(token: string, expires: number, send = fetch) {
  const request = async (path: string, init: RequestInit = {}) => {
    if (Date.now() >= expires) throw new Reconnect();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await send(root + path, { ...init, signal: controller.signal, credentials: 'omit',
        redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { ...init.headers, Authorization: 'Bearer ' + token } });
      if (res.status === 401) throw new Reconnect();
      if (res.status === 403) throw new Error('Drive refused access. Check permissions and available storage.');
      if (!res.ok) throw new Error('Drive could not confirm the request. Refresh the list before retrying.');
      return await res.text();
    } catch (e) {
      if (e instanceof TypeError || controller.signal.aborted) throw new Error('Drive didn’t respond. Check your connection and refresh before retrying.', { cause: e });
      throw e;
    } finally { clearTimeout(timer); }
  };
  return {
    expires,
    async account() {
      const { user } = JSON.parse(await request('/drive/v3/about?fields=user(emailAddress,permissionId)'));
      if (!validId(user?.permissionId) || !user.emailAddress) throw new Error('Couldn’t verify your Google account.');
      return { email: String(user.emailAddress), id: String(user.permissionId) };
    },
    async list() {
      const files: Version[] = [];
      const query = new URLSearchParams({ spaces: 'appDataFolder', q: "trashed = false and name = '" + name + "'",
        fields: 'nextPageToken,incompleteSearch,files(id,createdTime,appProperties)', pageSize: '100', orderBy: 'createdTime desc' });
      const seen = new Set<string>();
      for (;;) {
        const page = JSON.parse(await request(api + '?' + query));
        if (page.incompleteSearch || !Array.isArray(page.files) ||
          page.files.some((v: Version) => !validId(v?.id) || !Number.isFinite(Date.parse(v.createdTime)))) {
          throw new Error('Drive returned an incomplete list. Refresh before backing up.');
        }
        files.push(...page.files);
        if (!page.nextPageToken) return files;
        if (seen.has(page.nextPageToken)) throw new Error('Drive repeated a page. Refresh before backing up.');
        seen.add(page.nextPageToken);
        query.set('pageToken', page.nextPageToken);
      }
    },
    download(id: string) {
      if (!validId(id)) throw new Error('Invalid backup reference.');
      return request(api + '/' + id + '?alt=media');
    },
    async append(text: string, previous?: string) {
      if (text.length > 5_000_000) throw new Error('This backup exceeds 5 MB. Export an encrypted file instead.');
      const boundary = crypto.randomUUID();
      const meta = { name, parents: ['appDataFolder'], ...(previous ? { appProperties: { previous } } : {}) };
      const body = [JSON.stringify(meta), text].map(part =>
        '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + part + '\r\n').join('') + '--' + boundary + '--\r\n';
      const { id } = JSON.parse(await request('/upload' + api + '?uploadType=multipart&fields=id', {
        method: 'POST', body, headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
      }));
      if (!validId(id)) throw new Error('Drive did not confirm the upload. Refresh before retrying.');
      return id as string;
    },
  };
}
export type Drive = ReturnType<typeof directDrive>;
export async function unlockVersion(drive: Drive, id: string, password: string) {
  const checked = await readBackup(await drive.download(id), password);
  if (!checked.ok) throw new Error(checked.errors.join(' '));
  if (!checked.encrypted) throw new Error('Expected an encrypted backup.');
  return checked;
}

// A cloud version is a child of the last confirmed version. Sibling versions
// indicate concurrent writers even if their timestamps are identical.
export function tips(files: Version[]) {
  const parents = new Set(files.map(f => f.appProperties?.previous));
  return files.filter(f => !parents.has(f.id));
}
const marker = (account: string) => 'directDrive:base:' + account;
export async function markVersion(db: PocketLedgerDB, account: string, id: string, hash: string) {
  await setMeta(db, marker(account), { id, hash });
}

export async function syncDrive(db: PocketLedgerDB, drive: Drive, account: string, password: string, expected?: string,
  review?: (checked: Awaited<ReturnType<typeof unlockVersion>>) => Promise<boolean>) {
  const base = await getMeta<{ id: string; hash: string }>(db, marker(account));
  const files = await drive.list();
  const heads = tips(files);
  if (heads.length > 1 || (files.length && !heads.length)) throw new Error('Multiple versions need review. Keep a file copy and review Drive backups before continuing.');
  const head = heads[0]?.id;
  if (head !== expected || (base && !head)) throw new Error('The Drive list changed. Refresh before continuing.');
  // Restore materializes these empty settings. Persist the same representation
  // so restoring an untouched snapshot does not look like a concurrent edit.
  const datasetId = await getDatasetId(db);
  const data = await readData(db);
  if (data.settings) data.settings = { cushions: {}, notBills: [], notDuplicates: [], ...data.settings };
  const local = { ...await backupFileFor(data, __APP_VERSION__), datasetId };
  const hash = local.integrity.sha256;
  if (head) {
    const remote = await unlockVersion(drive, head, password);
    if (remote.backup.datasetId === local.datasetId && remote.backup.integrity.sha256 === hash) {
      await markVersion(db, account, head, hash);
      return 'Already up to date.';
    }
    if (review && (!base || (base.hash === hash && base.id !== head))) {
      if (!await review(remote)) return 'No changes made.';
      await markVersion(db, account, head, remote.backup.integrity.sha256);
      return 'Restored from Google Drive.';
    }
    if (!base || base.id !== head || remote.backup.datasetId !== local.datasetId || base.hash !== remote.backup.integrity.sha256) {
      throw new Error(base && base.hash !== hash ? 'Both copies changed. Export a file before reviewing the Drive copy. Neither was replaced.' :
        'Review the Drive copy to bring it onto this phone. Neither copy was replaced.');
    }
  }
  const text = JSON.stringify(await encryptBackup(local, password));
  const check = await readBackup(text, password);
  if (!check.ok || check.backup.integrity.sha256 !== hash) throw new Error('Backup validation failed before upload.');
  const id = await drive.append(text, head);
  if (await drive.download(id) !== text) throw new Error('Upload could not be verified. Older copies are intact.');
  const current = tips(await drive.list());
  if (current.length !== 1 || current[0]?.id !== id) throw new Error('Could not confirm a single current version. Refresh and review Drive copies.');
  await markVersion(db, account, id, hash);
  await recordBackup(db, { destination: 'google-drive', status: 'success', recordCounts: local.integrity.counts });
  return 'Encrypted backup verified in Google Drive.';
}
