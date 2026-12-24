import Dexie, { type Table, type Transaction as DexieTransaction } from 'dexie';
import { defaultCategories } from '@/domain/categories';
import { deviceTimeZone, nowISO } from '@/domain/dates';
import { migrateV1 } from '@/domain/legacy/migrate';
import type { V1Data } from '@/domain/legacy/v1';
import type { Account, Budget, CardStatement, Category, Goal, GoalContribution, Holding, JournalEntry, Posting, RecurringRule, SavedFilter, Settings } from '@/domain/types';

export interface SettingsRow extends Settings {
  key: 'app';
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** Log of backup attempts. */
export interface BackupLogRow {
  id: string;
  destination: 'json' | 'json-encrypted' | 'google-sheets' | 'google-drive' | 'dropbox';
  status: 'success' | 'failed';
  createdAt: string;
  recordCounts?: Record<string, number>;
  errorMessage?: string | null;
}

/**
 * What this device last confirmed in the Google Sheet for one record:
 * the sheet's revision and fingerprints of the content it was based on.
 * Device-only bookkeeping: never part of a backup.
 */
export interface SyncRecordRow {
  /** "<tab>|<record id>" */
  key: string;
  tab: string;
  id: string;
  rev: string;
  jsonHash: string;
  cellsHash: string;
}

/**
 * One line of sync history (device-only, never synced or backed up). Holds
 * counts and outcomes, never transaction descriptions; a "resolution" entry
 * keeps the version you didn't choose, so it can be brought back.
 */
export interface SyncHistoryRow {
  id: string;
  at: string;
  kind: 'sync' | 'connect' | 'download' | 'replace' | 'resolution' | 'secret' | 'verify';
  result: 'ok' | 'held' | 'failed';
  uploaded?: { added: number; changed: number; removed: number };
  downloaded?: { added: number; changed: number; removed: number };
  conflicts?: number;
  note?: string;
  error?: string;
  recovery?: { tab: string; id: string; kept: 'device' | 'sheet'; discardedJson: string | null; recoveredAt?: string };
}

/** A record changed both here and in the sheet: both versions are kept until you choose. */
export interface SyncConflictRow {
  key: string;
  tab: string;
  id: string;
  detectedAt: string;
  /** This device's version (canonical JSON), or null if it was deleted here. */
  localJson: string | null;
  remote: { rev: string; del: boolean; device: string; updated: string; json: string | null; damaged?: boolean };
}

export function defaultSettings(): SettingsRow {
  let locale = 'en-US';
  try {
    locale = Intl.NumberFormat().resolvedOptions().locale || 'en-US';
  } catch {
    /* keep en-US */
  }
  return {
    key: 'app',
    baseCurrency: 'USD',
    locale,
    timeZone: deviceTimeZone(),
    weekStartsOn: 0,
    monthStartDay: 1,
    theme: 'system',
    reducedMotion: 'system',
    reminderLeadDays: 5,
    notificationsEnabled: false,
    onboarded: false,
    ownerName: '',
  };
}

/** v1 stores, kept so existing databases can be opened and upgraded. Never edit. */
export const SCHEMA_V1 = {
  accounts: 'id, accountType, isArchived',
  transactions: 'id, accountId, transactionDate, transactionType, transferGroupId, refundOfId, statementId, categoryId',
  splits: 'id, transactionId, categoryId',
  categories: 'id, type, systemKey',
  statements: 'id, accountId, statementDate',
  settings: 'key',
  meta: 'key',
  backupLog: 'id, createdAt, destination',
} as const;

/** v2: the double-entry journal replaces transactions and splits. Never edit. */
export const SCHEMA_V2 = {
  transactions: null,
  splits: null,
  entries: 'id, kind, date, refundOfId, statementId',
  postings: 'id, entryId, ledgerId',
} as const;

/** v3: plans and preferences. Purely additive: no existing table or record changes. */
export const SCHEMA_V3 = {
  budgets: 'id, categoryId',
  goals: 'id',
  goalContributions: 'id, goalId',
  savedFilters: 'id',
} as const;

/** v6: recurring rules. Purely additive. */
export const SCHEMA_V6 = {
  recurring: 'id, accountId',
} as const;

/** v7: holdings inside investment accounts. Purely additive. */
const SCHEMA_V7 = {
  holdings: 'id, accountId',
} as const;

/** v4: device-only sync bookkeeping. Purely additive. */
export const SCHEMA_V4 = {
  syncRecords: 'key, tab',
  syncConflicts: 'key',
} as const;

/** v5: device-only sync history. Purely additive. */
export const SCHEMA_V5 = {
  syncHistory: 'id, at',
} as const;

/**
 * Convert a v1 database in place, inside the upgrade transaction: if any
 * step fails the upgrade is rolled back and the v1 data stays untouched.
 */
async function upgradeToV2(tx: DexieTransaction): Promise<void> {
  const v1: V1Data = {
    accounts: await tx.table('accounts').toArray(),
    transactions: await tx.table('transactions').toArray(),
    splits: await tx.table('splits').toArray(),
    categories: await tx.table('categories').toArray(),
    statements: await tx.table('statements').toArray(),
  };
  const v2 = migrateV1(v1, { newId: () => crypto.randomUUID() });
  await tx.table('accounts').bulkPut(v2.accounts);
  await tx.table('entries').bulkAdd(v2.entries);
  await tx.table('postings').bulkAdd(v2.postings);
  await tx.table('meta').put({ key: 'migratedToV2', value: { at: nowISO(), entries: v2.entries.length, lines: v2.postings.length } });
}

/**
 * Schema history. Never edit a released version: add a new
 * `this.version(n).stores(...).upgrade(...)` block and bump SCHEMA_VERSION.
 * Backups carry their schema version and are migrated on import
 * (see data/backup.ts), so old files keep restoring.
 */
/**
 * v5: sync history, and requests are now signed. Versions before this kept
 * the sync secret as text in the stored connection: remove it here, once,
 * before anything reads it. The device then asks for the secret again.
 */
async function upgradeToV5(tx: DexieTransaction): Promise<void> {
  const meta = tx.table('meta');
  const row = (await meta.get('google:connection')) as { key: string; value?: Record<string, unknown> } | undefined;
  if (!row?.value || !('secret' in row.value || 'autoSync' in row.value)) return;
  const { secret: _secret, autoSync: _autoSync, key: _key, ...rest } = row.value;
  await meta.put({ key: 'google:connection', value: { ...rest, legacy: true } });
}

export class PocketLedgerDB extends Dexie {
  accounts!: Table<Account, string>;
  entries!: Table<JournalEntry, string>;
  postings!: Table<Posting, string>;
  categories!: Table<Category, string>;
  statements!: Table<CardStatement, string>;
  budgets!: Table<Budget, string>;
  goals!: Table<Goal, string>;
  goalContributions!: Table<GoalContribution, string>;
  savedFilters!: Table<SavedFilter, string>;
  recurring!: Table<RecurringRule, string>;
  holdings!: Table<Holding, string>;
  settings!: Table<SettingsRow, string>;
  meta!: Table<MetaRow, string>;
  backupLog!: Table<BackupLogRow, string>;
  syncRecords!: Table<SyncRecordRow, string>;
  syncConflicts!: Table<SyncConflictRow, string>;
  syncHistory!: Table<SyncHistoryRow, string>;

  constructor(name = 'pocketledger') {
    super(name);
    this.version(1).stores(SCHEMA_V1);
    this.version(2).stores(SCHEMA_V2).upgrade(upgradeToV2);
    this.version(3).stores(SCHEMA_V3);
    this.version(4).stores(SCHEMA_V4);
    this.version(5).stores(SCHEMA_V5).upgrade(upgradeToV5);
    this.version(6).stores(SCHEMA_V6);
    this.version(7).stores(SCHEMA_V7);
    this.on('populate', (tx) => {
      const now = nowISO();
      void tx.table('categories').bulkAdd(defaultCategories(now));
      void tx.table('settings').add(defaultSettings());
    });
  }
}

let instance: PocketLedgerDB | null = null;

export function getDb(): PocketLedgerDB {
  if (!instance) instance = new PocketLedgerDB();
  return instance;
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistentStorage(): Promise<'granted' | 'denied' | 'unsupported'> {
  try {
    if (!navigator.storage?.persist) return 'unsupported';
    if (await navigator.storage.persisted()) return 'granted';
    return (await navigator.storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'unsupported';
  }
}
