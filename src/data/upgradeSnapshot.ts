import Dexie from 'dexie';
import { backupFileFor, REQUIRED_LISTS, type BackupData, type BackupFile } from './backup';
import { nowISO } from '@/domain/dates';

/**
 * A safety copy taken just before the database is upgraded to a newer shape.
 * It is an ordinary backup file (restorable from Settings > Backup like any
 * other) kept in a second database, and only the latest one is kept. Nothing
 * secret is copied: Google connection details and sync bookkeeping stay out.
 * If anything goes wrong here the upgrade still goes ahead; it is a seatbelt,
 * not a gate.
 */

/** The database version this app opens. Keep equal to the last `version(n)` in db.ts. */
export const DB_VERSION = 7;
export const SNAPSHOT_DB = 'pocketledger-before-upgrade';

/** Which backup schema each earlier database version's data fits. */
const SCHEMA_FOR_DB: Record<number, number> = { 2: 2, 3: 3, 4: 3, 5: 3, 6: 4, 7: 5 };

export interface UpgradeSnapshot {
  fromDbVersion: number;
  savedAt: string;
  file: BackupFile;
}

function snapshotDb(): Dexie {
  const db = new Dexie(SNAPSHOT_DB);
  db.version(1).stores({ copies: 'key' });
  return db;
}

export type SnapshotResult = 'none' | 'saved' | 'skipped';

/** Call before the app opens its database. `name` is the app database's name. */
export async function snapshotBeforeUpgrade(appVersion: string, name = 'pocketledger'): Promise<SnapshotResult> {
  try {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return 'none';
    const info = (await indexedDB.databases()).find((d) => d.name === name);
    if (!info?.version) return 'none';
    const from = Math.round(info.version / 10); // Dexie stores version × 10
    if (from >= DB_VERSION) return 'none';
    const schema = SCHEMA_FOR_DB[from];
    if (!schema) return 'skipped'; // older than the journal: nothing in today's backup format fits it
    const old = new Dexie(name);
    await old.open(); // no schema given: opens what is there, without upgrading it
    try {
      const data: Record<string, unknown> = {};
      for (const list of REQUIRED_LISTS[schema] ?? []) data[list] = old.tables.some((t) => t.name === list) ? await old.table(list).toArray() : [];
      const settings = old.tables.some((t) => t.name === 'settings') ? await old.table('settings').get('app') : null;
      if (settings) { const { key: _key, ...rest } = settings as Record<string, unknown>; data.settings = rest; } else data.settings = null;
      const file = await backupFileFor(data as unknown as BackupData, appVersion, schema);
      const snap = snapshotDb();
      try {
        await snap.table('copies').put({ key: 'latest', fromDbVersion: from, savedAt: nowISO(), json: JSON.stringify(file) });
      } finally {
        snap.close();
      }
    } finally {
      old.close();
    }
    return 'saved';
  } catch {
    return 'skipped';
  }
}

export async function readUpgradeSnapshot(): Promise<UpgradeSnapshot | null> {
  try {
    if (typeof indexedDB === 'undefined' || typeof indexedDB.databases !== 'function') return null;
    if (!(await indexedDB.databases()).some((d) => d.name === SNAPSHOT_DB)) return null;
    const snap = snapshotDb();
    try {
      const row = (await snap.table('copies').get('latest')) as { fromDbVersion: number; savedAt: string; json: string } | undefined;
      return row ? { fromDbVersion: row.fromDbVersion, savedAt: row.savedAt, file: JSON.parse(row.json) as BackupFile } : null;
    } finally {
      snap.close();
    }
  } catch {
    return null;
  }
}

export async function clearUpgradeSnapshot(): Promise<void> {
  try { await Dexie.delete(SNAPSHOT_DB); } catch { /* nothing to clear */ }
}
