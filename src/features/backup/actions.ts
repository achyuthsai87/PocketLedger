import { getDb } from '@/data/db';
import { createBackup, encryptBackup, recordBackup } from '@/data/backup';
import { transactionsToCsv } from '@/data/csv';
import { saveTextFile, type SaveResult } from '@/data/files';
import { loadState } from '@/data/repo';
import { readUpgradeSnapshot } from '@/data/upgradeSnapshot';

/**
 * Backup and export actions shared by Settings and the Backup screen.
 * A backup is only recorded as done after the file was actually handed
 * over (saved or shared); a cancelled save records nothing.
 */

export async function downloadBackup(today: string): Promise<SaveResult> {
  const db = getDb();
  const b = await createBackup(db, __APP_VERSION__);
  const r = await saveTextFile(`pocketledger-backup-${today}.json`, JSON.stringify(b), 'application/json');
  if (r === 'saved') await recordBackup(db, { destination: 'json', status: 'success', recordCounts: b.integrity.counts });
  return r;
}

export async function downloadEncryptedBackup(today: string, password: string): Promise<SaveResult> {
  const db = getDb();
  const b = await createBackup(db, __APP_VERSION__);
  const enc = await encryptBackup(b, password);
  const r = await saveTextFile(`pocketledger-backup-${today}.encrypted.json`, JSON.stringify(enc), 'application/json');
  if (r === 'saved') await recordBackup(db, { destination: 'json-encrypted', status: 'success', recordCounts: b.integrity.counts });
  return r;
}

export async function downloadCsv(today: string): Promise<SaveResult> {
  const csv = transactionsToCsv(await loadState(getDb()));
  return saveTextFile(`pocketledger-transactions-${today}.csv`, csv, 'text/csv');
}

export const PLAIN_BACKUP_WARNING = {
  title: 'Save a backup without a password?',
  message: 'Anyone who gets this file can read your financial records. Use a password-protected backup if you’ll keep it in the cloud or on a shared computer.',
  confirmLabel: 'Save backup',
};

/** The copy kept just before the last database upgrade, as a normal backup file. */
export async function downloadUpgradeSnapshot(): Promise<SaveResult | 'none'> {
  const snap = await readUpgradeSnapshot();
  if (!snap) return 'none';
  const day = snap.savedAt.slice(0, 10);
  return saveTextFile(`pocketledger-before-update-${day}.json`, JSON.stringify(snap.file), 'application/json');
}
