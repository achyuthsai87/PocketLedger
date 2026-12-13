import { nowISO } from '@/domain/dates';
import { createBackup, readBackup, restoreBackup, type BackupFile } from './backup';
import type { PocketLedgerDB } from './db';
import { getMeta, setMeta } from './repo';

/**
 * A safety copy of this device's data, taken right before anything
 * replaces it (restoring a backup, or using the Google Sheet's data).
 * It stays on this device, so a restore can be undone even offline.
 */

export interface SafetySnapshot {
  at: string;
  reason: string;
  counts: Record<string, number>;
  text: string;
}

const KEY = 'safety:snapshot';

export async function saveSafetySnapshot(db: PocketLedgerDB, reason: string): Promise<SafetySnapshot> {
  const b = await createBackup(db, __APP_VERSION__);
  const snap: SafetySnapshot = { at: nowISO(), reason, counts: b.integrity.counts, text: JSON.stringify(b) };
  await setMeta(db, KEY, snap);
  return snap;
}

export async function getSafetySnapshot(db: PocketLedgerDB): Promise<Omit<SafetySnapshot, 'text'> | null> {
  const s = await getMeta<SafetySnapshot>(db, KEY);
  return s ? { at: s.at, reason: s.reason, counts: s.counts } : null;
}

/**
 * Replace this device's data with a validated backup, keeping a safety copy
 * of the current data first. Both steps must succeed for anything to change.
 */
export async function restoreWithSafetyCopy(db: PocketLedgerDB, backup: BackupFile, reason: string): Promise<void> {
  await saveSafetySnapshot(db, reason);
  await restoreBackup(db, backup);
}

/** Put the safety copy back (the data it replaces becomes the new safety copy). */
export async function undoFromSafetySnapshot(db: PocketLedgerDB): Promise<void> {
  const s = await getMeta<SafetySnapshot>(db, KEY);
  if (!s) throw new Error('There’s no safety copy on this device.');
  const check = await readBackup(s.text);
  if (!check.ok) throw new Error(`The safety copy didn’t pass the checks: ${check.errors.join(' ')}`);
  await restoreWithSafetyCopy(db, check.backup, `Before undoing “${s.reason}”`);
}
