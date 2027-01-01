import { getDb } from '@/data/db';
import { createCheckedBackup, encryptBackup, readBackup, recordBackup } from '@/data/backup';
import { transactionsToCsv } from '@/data/csv';
import { saveFile, saveTextFile, type SaveResult } from '@/data/files';
import type { Period } from '@/domain/dates';
import { buildStatement } from '@/domain/statement';
import type { LedgerState } from '@/domain/types';
import type { StatementLabels } from './statementPdf';
import { loadState } from '@/data/repo';
import { readUpgradeSnapshot } from '@/data/upgradeSnapshot';

/**
 * Backup and export actions shared by Settings and the Backup screen.
 * A backup is only recorded as done after the file was actually handed
 * over (saved or shared); a cancelled save records nothing.
 */

export async function downloadBackup(today: string): Promise<SaveResult> {
  const db = getDb();
  const b = await createCheckedBackup(db, __APP_VERSION__);
  const r = await saveTextFile(`pocketledger-backup-${today}.json`, JSON.stringify(b), 'application/json');
  if (r === 'saved') await recordBackup(db, { destination: 'json', status: 'success', recordCounts: b.integrity.counts });
  return r;
}

export async function downloadEncryptedBackup(today: string, password: string): Promise<SaveResult> {
  const db = getDb();
  const b = await createCheckedBackup(db, __APP_VERSION__);
  const text = JSON.stringify(await encryptBackup(b, password));
  const check = await readBackup(text, password);
  if (!check.ok || !check.encrypted || check.backup.integrity.sha256 !== b.integrity.sha256) {
    throw new Error('Couldn’t verify the encrypted backup. No file was saved.');
  }
  const r = await saveTextFile(`pocketledger-backup-${today}.encrypted.json`, text, 'application/json');
  if (r === 'saved') await recordBackup(db, { destination: 'json-encrypted', status: 'success', recordCounts: b.integrity.counts });
  return r;
}

export async function downloadCsv(today: string): Promise<SaveResult> {
  const csv = transactionsToCsv(await loadState(getDb()));
  return saveTextFile(`pocketledger-transactions-${today}.csv`, csv, 'text/csv');
}

/** A PDF statement of one period in the currency on screen. Built on this device; nothing is sent. */
export async function downloadStatement(state: Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>, period: Period, currency: string, labels: StatementLabels): Promise<SaveResult> {
  const { statementPdf } = await import('./statementPdf');
  const bytes = await statementPdf(buildStatement(state, period, currency), labels);
  return saveFile(`pocketledger-statement-${period.start}-to-${period.end}.pdf`, bytes, 'application/pdf');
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
