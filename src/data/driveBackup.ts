import { nowISO, type ISODate } from '@/domain/dates';
import { planRetention } from '@/domain/retention';
import { BackupDataError, createCheckedBackup, deriveKey, encryptWithKey, PBKDF2_ITERATIONS, readBackup, recordBackup, sha256Hex, toB64, type BackupCheck } from './backup';
import type { PocketLedgerDB } from './db';
import { scriptCall, ScriptError, type Connection } from './google';
import { getMeta, setMeta } from './repo';

/**
 * Daily full backups to Google Drive, through your Apps Script.
 *
 * Each backup is the complete data set, checked here (schema, links,
 * double-entry books) and encrypted with AES-256-GCM before it leaves the
 * device. The key comes from your backup password (PBKDF2-SHA-256,
 * 600,000 rounds, random salt). The password itself is never stored: this
 * device keeps only the derived key, as a key the browser will not export,
 * so daily backups can run without asking you. On another device you type
 * the password. Without the password the backups cannot be opened.
 */

export interface BackupKey {
  key: CryptoKey;
  salt: string;
  iterations: number;
  /** Identifies which password made a file (reveals nothing about it). */
  keyId: string;
  createdAt: string;
}

export interface DriveFileInfo {
  id: string;
  name: string;
  date: string | null;
  size: number;
  sha256: string | null;
  createdTime: string | null;
  device: string;
  appVersion: string;
  schema: number;
  keyId: string;
  encrypted: boolean;
  transactions: number;
  accounts: number;
}

export interface DriveState {
  enabled: boolean;
  lastSuccessAt: string | null;
  lastFile: DriveFileInfo | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  lastErrorCode?: string | null;
  retryable?: boolean;
  attempt: number;
}

const KEY_KEY = 'drive:key';
const STATE_KEY = 'drive:state';
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 10;

const emptyState = (): DriveState => ({ enabled: false, lastSuccessAt: null, lastFile: null, lastAttemptAt: null, lastError: null, attempt: 0 });

export async function getDriveState(db: PocketLedgerDB): Promise<DriveState> {
  return { ...emptyState(), ...((await getMeta<DriveState>(db, STATE_KEY)) ?? {}) };
}
export async function patchDriveState(db: PocketLedgerDB, patch: Partial<DriveState>): Promise<DriveState> {
  const next = { ...(await getDriveState(db)), ...patch };
  await setMeta(db, STATE_KEY, next);
  return next;
}

export async function getBackupKey(db: PocketLedgerDB): Promise<BackupKey | null> {
  return (await getMeta<BackupKey>(db, KEY_KEY)) ?? null;
}

export function validateBackupPassword(pw: string, repeat: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (pw.length < MIN_PASSWORD) e.password = `Use at least ${MIN_PASSWORD} characters.`;
  else if (pw !== repeat) e.repeat = 'The passwords don’t match.';
  return e;
}

async function keyIdFor(salt: string): Promise<string> {
  return (await sha256Hex(`pocketledger-backup-key:${salt}`)).slice(0, 16);
}

/** Derive and keep the key for automatic backups. Older backups still need the password that made them. */
export async function setBackupPassword(db: PocketLedgerDB, password: string, iterations = PBKDF2_ITERATIONS): Promise<BackupKey> {
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`);
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(password, Uint8Array.from(atob(salt), (c) => c.charCodeAt(0)), iterations);
  const k: BackupKey = { key, salt, iterations, keyId: await keyIdFor(salt), createdAt: nowISO() };
  await setMeta(db, KEY_KEY, k);
  return k;
}

export async function turnOffDriveBackups(db: PocketLedgerDB): Promise<void> {
  await db.meta.delete(KEY_KEY);
  await patchDriveState(db, { enabled: false });
}

export function backupDue(st: DriveState, now = Date.now()): boolean {
  if (!st.enabled) return false;
  return !st.lastSuccessAt || now - Date.parse(st.lastSuccessAt) >= BACKUP_INTERVAL_MS;
}

export function nextBackupAt(st: DriveState): string | null {
  if (!st.enabled) return null;
  if (!st.lastSuccessAt) return nowISO();
  return new Date(Date.parse(st.lastSuccessAt) + BACKUP_INTERVAL_MS).toISOString();
}

const byteLength = (s: string) => new TextEncoder().encode(s).length;

export interface DriveBackupResult {
  file: DriveFileInfo;
  unchanged: boolean;
  pruned: string[];
}

/**
 * Make one verified backup. Success means Drive confirmed it holds exactly
 * the encrypted file that was checked here; only then are old backups
 * cleaned up (moved to Drive's trash).
 */
export async function driveBackupNow(db: PocketLedgerDB, conn: Connection, opts: { today: ISODate; fetchImpl?: typeof fetch; appVersion?: string }): Promise<DriveBackupResult> {
  await patchDriveState(db, { lastAttemptAt: nowISO() });
  try {
    const k = await getBackupKey(db);
    if (!k) throw new Error('Set a backup password first.');
    const backup = await createCheckedBackup(db, opts.appVersion ?? __APP_VERSION__);
    const text = JSON.stringify(await encryptWithKey(backup, k.key, { salt: k.salt, iterations: k.iterations, keyId: k.keyId }));
    const reopened = await readBackup(text, undefined, { key: k.key, keyId: k.keyId });
    if (!reopened.ok || reopened.backup.integrity.sha256 !== backup.integrity.sha256) throw new Error('The encrypted backup couldn’t be opened again, so it wasn’t uploaded.');
    const sha = await sha256Hex(text);
    const c = backup.integrity.counts;
    const res = await scriptCall<{ file: DriveFileInfo; files: DriveFileInfo[]; unchanged: boolean }>(conn, {
      action: 'backup', date: opts.today, content: text, sha256: sha,
      meta: { device: conn.deviceLabel, appVersion: backup.appVersion, schemaVersion: backup.schemaVersion, keyId: k.keyId, encrypted: true, transactions: c.transactions ?? 0, accounts: c.accounts ?? 0 },
    }, opts.fetchImpl);
    const f = res.file;
    // Older deployments can return only a byte count. Confirm the actual encrypted bytes.
    const confirmed = !!f?.id && (f.sha256 ? f.sha256 === sha :
      f.size === byteLength(text) && (await downloadDriveBackup(conn, f.id, opts.fetchImpl)).text === text);
    if (!confirmed) throw new ScriptError('script', 'Google Drive didn’t confirm the backup. Nothing old was removed; it will try again.');
    await recordBackup(db, { destination: 'google-drive', status: 'success', recordCounts: c });
    await patchDriveState(db, { lastSuccessAt: nowISO(), lastFile: f, lastError: null, lastErrorCode: null, retryable: undefined, attempt: 0 });
    // Clean up only now, after the new backup is confirmed.
    let pruned: string[] = [];
    const plan = planRetention((res.files ?? []).map((x) => x.date ?? '').filter(Boolean), opts.today);
    if (plan.remove.length) {
      try {
        const p = await scriptCall<{ trashed: string[] }>(conn, { action: 'prune', names: plan.remove.map((d) => `PocketLedger_${d}.json`) }, opts.fetchImpl);
        pruned = p.trashed ?? [];
      } catch {
        /* cleanup is retried after the next backup; the new backup is already safe */
      }
    }
    return { file: f, unchanged: !!res.unchanged, pruned };
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Backup failed.';
    const st = await getDriveState(db);
    const offline = e instanceof ScriptError && e.code === 'offline';
    await patchDriveState(db, {
      lastErrorCode: e instanceof ScriptError ? e.code : null,
      // Once the data is fixed the daily backup must carry on by itself.
      retryable: e instanceof BackupDataError || (e instanceof ScriptError && e.transient),
      lastError: offline ? null : msg, attempt: offline ? st.attempt : st.attempt + 1 });
    if (!offline) await recordBackup(db, { destination: 'google-drive', status: 'failed', errorMessage: msg });
    throw e;
  }
}

export async function listDriveBackups(conn: Connection, fetchImpl?: typeof fetch): Promise<{ files: DriveFileInfo[]; latest: DriveFileInfo | null }> {
  const r = await scriptCall<{ files: DriveFileInfo[]; latest: DriveFileInfo | null }>(conn, { action: 'backups' }, fetchImpl);
  return { files: [...(r.files ?? [])].sort((a, b) => String(b.date).localeCompare(String(a.date))), latest: r.latest ?? null };
}

/** Download one backup and confirm it matches Drive's own checksum. */
export async function downloadDriveBackup(conn: Connection, id: string, fetchImpl?: typeof fetch): Promise<{ text: string; file: DriveFileInfo }> {
  const r = await scriptCall<{ content: string; file: DriveFileInfo; sha256: string }>(conn, { action: 'fetchBackup', id }, fetchImpl);
  if (r.file?.id !== id || typeof r.content !== 'string' || !r.content) throw new ScriptError('script', 'Drive didn’t return the requested backup.');
  const sha = await sha256Hex(r.content);
  if ((r.sha256 && r.sha256 !== sha) || (r.file.sha256 && r.file.sha256 !== sha)) throw new ScriptError('script', 'The downloaded backup doesn’t match Drive’s checksum. Try again.');
  return { text: r.content, file: r.file };
}

/** Check (and decrypt) a downloaded backup with the saved key, or with the password if it was made with another one. */
export async function openDriveBackup(db: PocketLedgerDB, text: string, password?: string): Promise<BackupCheck> {
  const k = await getBackupKey(db);
  return readBackup(text, password, k ? { key: k.key, keyId: k.keyId } : undefined);
}
