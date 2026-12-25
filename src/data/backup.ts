import { expiredHistory } from '@/domain/historyRetention';
import { nowISO } from '@/domain/dates';
import { migrateV1 } from '@/domain/legacy/migrate';
import type { V1Data } from '@/domain/legacy/v1';
import { checkPlanIntegrity, clearDanglingContributionLinks } from '@/domain/plans';
import { checkHoldingsIntegrity } from '@/domain/holdings';
import { checkRecurringIntegrity } from '@/domain/recurring';
import { SCHEMA_VERSION, type Account, type Budget, type CardStatement, type Category, type Goal, type GoalContribution, type Holding, type JournalEntry, type LedgerState, type Posting, type RecurringRule, type SavedFilter, type Settings } from '@/domain/types';
import { checkLedgerIntegrity } from '@/domain/validation';
import { DATASET_KEY, DATASET_RE, getDatasetId } from './dataset';
import { pickSynced } from './syncModel';
import { readPaySchedule } from '@/domain/payday';
import { validTracking } from '@/domain/tracking';
import { isSupportedCurrency } from '@/domain/money';
import { defaultSettings, type BackupLogRow, type PocketLedgerDB, type SyncRecordRow } from './db';

/**
 * Backup file format. A plain backup is JSON with a SHA-256 checksum of its
 * data; an encrypted backup wraps that same JSON with AES-256-GCM using a
 * key derived from a password (PBKDF2-SHA-256). Every file states its
 * format and schema version; older versions are migrated on import and
 * newer ones are refused rather than guessed at. Schema v2 stores the
 * double-entry journal: entries plus their balanced lines (postings).
 * Schema v3 adds budgets, savings goals with their contributions, and
 * saved filters. Schema v4 adds recurring rules. Schema v5 adds holdings.
 */
const BACKUP_FORMAT = 'pocketledger-backup';
const ENCRYPTED_FORMAT = 'pocketledger-backup-encrypted';
const BACKUP_FORMAT_VERSION = 1;
const PBKDF2_ITERATIONS = 600_000;
/**
 * What an encrypted backup may ask of this device before any key derivation runs.
 * Every released version wrote exactly 600,000 PBKDF2-SHA-256 rounds, a 16-byte salt and a
 * 12-byte AES-GCM IV. The accepted range is wider than that on purpose (so a different
 * count chosen later still opens) but bounded, so a crafted file can't make the browser
 * spin for minutes: 100,000 to 2,000,000 rounds is under about three seconds on a phone.
 */
export const KDF_MIN_ITERATIONS = 100_000;
export const KDF_MAX_ITERATIONS = 2_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
/** AES-GCM adds a 16-byte tag, so anything shorter can't hold even an empty message. */
const MIN_CIPHERTEXT_BYTES = 16;

const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
function decodeB64(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !B64_RE.test(value)) return null;
  try {
    return fromB64(value);
  } catch {
    return null;
  }
}

/** Checks an encrypted file's key-derivation and cipher settings. Returns a plain-language problem, or the decoded parts. */
function checkEncryptedParams(file: Record<string, unknown>): { ok: true; salt: Uint8Array; iv: Uint8Array; ciphertext: Uint8Array; iterations: number } | { ok: false; error: string } {
  const kdf = file.kdf, cipher = file.cipher;
  if (!isObj(kdf) || !isObj(cipher) || typeof file.ciphertext !== 'string') return { ok: false, error: 'The encrypted backup is incomplete.' };
  if (kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256') return { ok: false, error: 'This encrypted backup uses a key method this app doesn’t support.' };
  if (cipher.name !== 'AES-GCM') return { ok: false, error: 'This encrypted backup uses a cipher this app doesn’t support.' };
  const iterations = kdf.iterations;
  if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < KDF_MIN_ITERATIONS || iterations > KDF_MAX_ITERATIONS) {
    return { ok: false, error: `The encrypted backup’s key settings are outside the safe range (${KDF_MIN_ITERATIONS.toLocaleString('en-US')} to ${KDF_MAX_ITERATIONS.toLocaleString('en-US')} rounds), so it was not opened.` };
  }
  const salt = decodeB64(kdf.salt);
  if (!salt || salt.length !== SALT_BYTES) return { ok: false, error: 'The encrypted backup’s salt is damaged.' };
  const iv = decodeB64(cipher.iv);
  if (!iv || iv.length !== IV_BYTES) return { ok: false, error: 'The encrypted backup’s IV is damaged.' };
  const ciphertext = decodeB64(file.ciphertext);
  if (!ciphertext || ciphertext.length < MIN_CIPHERTEXT_BYTES) return { ok: false, error: 'The encrypted backup’s data is damaged or too short.' };
  return { ok: true, salt, iv, ciphertext, iterations };
}
const MAX_BYTES = 100 * 1024 * 1024;

export interface BackupData {
  accounts: Account[];
  entries: JournalEntry[];
  postings: Posting[];
  categories: Category[];
  statements: CardStatement[];
  budgets: Budget[];
  goals: Goal[];
  goalContributions: GoalContribution[];
  savedFilters: SavedFilter[];
  recurring: RecurringRule[];
  holdings: Holding[];
  settings: Settings | null;
}

const PLAN_LISTS = ['budgets', 'goals', 'goalContributions', 'savedFilters'] as const;
type BackupDataV4 = Omit<BackupData, 'holdings'>;
type BackupDataV3 = Omit<BackupDataV4, 'recurring'>;
type BackupDataV2 = Omit<BackupDataV3, (typeof PLAN_LISTS)[number]>;

/** Data section of a schema v1 file (single-entry records). */
type BackupDataV1 = V1Data & { settings: Settings | null };

/** Lists each schema version's data section must contain. */
export const REQUIRED_LISTS: Record<number, string[]> = {
  1: ['accounts', 'transactions', 'splits', 'categories', 'statements'],
  2: ['accounts', 'entries', 'postings', 'categories', 'statements'],
  3: ['accounts', 'entries', 'postings', 'categories', 'statements', ...PLAN_LISTS],
  4: ['accounts', 'entries', 'postings', 'categories', 'statements', ...PLAN_LISTS, 'recurring'],
  5: ['accounts', 'entries', 'postings', 'categories', 'statements', ...PLAN_LISTS, 'recurring', 'holdings'],
};

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  /** Which PocketLedger data set this is (absent in backups from before 0.4). */
  datasetId?: string;
  data: BackupData;
  integrity: { counts: Record<string, number>; sha256: string };
}

export interface EncryptedBackupFile {
  format: typeof ENCRYPTED_FORMAT;
  formatVersion: number;
  exportedAt: string;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ciphertext: string;
  /** Which saved backup password made this file (for automatic Drive backups). */
  keyId?: string;
}

export type BackupCheck =
  | { ok: true; backup: BackupFile; counts: Record<string, number>; encrypted: boolean }
  | { ok: false; reason: 'needs_password' | 'wrong_password' | 'invalid'; errors: string[] };

/* ---------------- helpers ---------------- */

/** JSON with object keys sorted, so the checksum does not depend on key order. */
export function canonicalJSON(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJSON(obj[k])}`).join(',')}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Record counts; "transactions" are journal entries other than opening balances. */
function countsOf(d: BackupData): Record<string, number> {
  return {
    accounts: d.accounts.length,
    transactions: d.entries.filter((e) => e.kind !== 'opening').length,
    entries: d.entries.length,
    lines: d.postings.length,
    categories: d.categories.length,
    statements: d.statements.length,
    budgets: d.budgets?.length ?? 0,
    goals: d.goals?.length ?? 0,
    recurring: d.recurring?.length ?? 0,
    holdings: d.holdings?.length ?? 0,
  };
}

function stripKey<T extends { key?: string }>(row: T | undefined | null): Omit<T, 'key'> | null {
  if (!row) return null;
  const { key: _key, ...rest } = row;
  return rest;
}

/* ---------------- export ---------------- */

/** Every record, read in one transaction so the copy is consistent. */
export async function readData(db: PocketLedgerDB): Promise<BackupData> {
  return db.transaction('r', [db.accounts, db.entries, db.postings, db.categories, db.statements, db.budgets, db.goals, db.goalContributions, db.savedFilters, db.recurring, db.holdings, db.settings], async () => ({
    accounts: await db.accounts.toArray(),
    entries: await db.entries.toArray(),
    postings: await db.postings.toArray(),
    categories: await db.categories.toArray(),
    statements: await db.statements.toArray(),
    budgets: await db.budgets.toArray(),
    goals: await db.goals.toArray(),
    goalContributions: await db.goalContributions.toArray(),
    savedFilters: await db.savedFilters.toArray(),
    recurring: await db.recurring.toArray(),
    holdings: await db.holdings.toArray(),
    settings: stripKey(await db.settings.get('app')) as Settings | null,
  }));
}

export async function createBackup(db: PocketLedgerDB, appVersion: string): Promise<BackupFile> {
  const [data, datasetId] = await Promise.all([readData(db), getDatasetId(db)]);
  return { ...(await backupFileFor(data, appVersion)), datasetId };
}

/** Wrap a data set as a backup file (with its record counts and checksum). */
export async function backupFileFor(source: BackupData, appVersion: string, schemaVersion: number = SCHEMA_VERSION): Promise<BackupFile> {
  // Deleting an account deletes its holdings; older syncs could leave some behind, where no screen shows them.
  const accounts = new Set(source.accounts.map((a) => a.id));
  const data = source.holdings?.some((h) => !accounts.has(h.accountId)) ? { ...source, holdings: source.holdings.filter((h) => accounts.has(h.accountId)) } : source;
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion,
    appVersion,
    exportedAt: nowISO(),
    data,
    integrity: { counts: countsOf(data), sha256: await sha256Hex(canonicalJSON(data)) },
  };
}

export async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptBackup(backup: BackupFile, password: string, iterations = PBKDF2_ITERATIONS): Promise<EncryptedBackupFile> {
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return encryptWithKey(backup, await deriveKey(password, salt, iterations), { salt: toB64(salt), iterations });
}

/**
 * Encrypt with an already derived key. The file records the salt and
 * iteration count, so the same password opens it on any device.
 */
export async function encryptWithKey(backup: BackupFile, key: CryptoKey, kdf: { salt: string; iterations: number; keyId?: string }): Promise<EncryptedBackupFile> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(backup));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plain as BufferSource));
  return {
    format: ENCRYPTED_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: backup.exportedAt,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: kdf.iterations, salt: kdf.salt },
    cipher: { name: 'AES-GCM', iv: toB64(iv) },
    ciphertext: toB64(ct),
    ...(kdf.keyId ? { keyId: kdf.keyId } : {}),
  };
}

export { PBKDF2_ITERATIONS, sha256Hex, toB64 };

/* ---------------- import: validate everything before touching the database ---------------- */

/** schemaVersion -> function upgrading backup data to schemaVersion + 1. */
const MIGRATIONS: Record<number, (d: unknown) => unknown> = {
  1: (d) => {
    const v1 = d as BackupDataV1;
    const v2 = migrateV1(v1, { newId: () => crypto.randomUUID() });
    return { ...v2, settings: v1.settings ?? null } satisfies BackupDataV2;
  },
  // v2 -> v3: no budgets, goals or saved filters existed yet.
  2: (d) => ({ ...(d as BackupDataV2), budgets: [], goals: [], goalContributions: [], savedFilters: [] }) satisfies BackupDataV3,
  // v3 -> v4: no recurring rules existed yet.
  3: (d) => ({ ...(d as BackupDataV3), recurring: [] }) satisfies BackupDataV4,
  // v4 -> v5: no holdings existed yet.
  4: (d) => ({ ...(d as BackupDataV4), holdings: [] }) satisfies BackupData,
};

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validate a backup file completely before anything is changed: JSON,
 * format, schema version, checksum, every record list, links between
 * records and the double-entry books. Encrypted files need the password,
 * or the saved key that made them (`key`, matched by its keyId).
 */
/** Everything wrong with a whole data set. Restoring and syncing use the same checks, so neither can accept what the other refuses. */
export function problemsOf(data: BackupData): string[] {
  const state: LedgerState = { accounts: data.accounts, entries: data.entries, postings: data.postings, categories: data.categories, statements: data.statements };
  return [...checkLedgerIntegrity(state), ...checkPlanIntegrity(data, state), ...checkRecurringIntegrity(data.recurring, state), ...checkHoldingsIntegrity(data.holdings, state)];
}

/** A backup that has been read back the way a restore would, so a file that can't be restored is never handed over as one that can. */
export async function createCheckedBackup(db: PocketLedgerDB, appVersion: string): Promise<BackupFile> {
  const backup = await createBackup(db, appVersion);
  const check = await readBackup(JSON.stringify(backup));
  if (!check.ok) throw new BackupDataError(check.errors);
  return backup;
}

/** This device's own data has a problem to fix before it can be backed up. */
export class BackupDataError extends Error {
  constructor(problems: string[]) {
    super(`No backup was made, because it couldn’t be restored: ${problems.join(' ')}`);
    this.name = 'BackupDataError';
  }
}

export async function readBackup(text: string, password?: string, saved?: { key: CryptoKey; keyId: string }): Promise<BackupCheck> {
  const bad = (...errors: string[]): BackupCheck => ({ ok: false, reason: 'invalid', errors });
  if (text.length > MAX_BYTES) return bad('This file is too large to be a PocketLedger backup.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return bad('This file isn’t valid JSON.');
  }
  if (!isObj(parsed)) return bad('This file isn’t a PocketLedger backup.');

  let encrypted = false;
  if (parsed.format === ENCRYPTED_FORMAT) {
    encrypted = true;
    if (Number(parsed.formatVersion) > BACKUP_FORMAT_VERSION) return bad('This backup was made by a newer version of PocketLedger. Update the app first.');
    const useSaved = !!saved && parsed.keyId === saved.keyId;
    if (!password && !useSaved) return { ok: false, reason: 'needs_password', errors: ['This backup is password-protected.'] };
    // Everything the file tells us is checked before any key is derived or anything is decrypted.
    const params = checkEncryptedParams(parsed);
    if (!params.ok) return bad(params.error);
    try {
      const key = useSaved && saved ? saved.key : await deriveKey(password ?? '', params.salt, params.iterations);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: params.iv as BufferSource }, key, params.ciphertext as BufferSource);
      parsed = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return { ok: false, reason: 'wrong_password', errors: ['Wrong password, or the file has been changed or damaged.'] };
    }
    if (!isObj(parsed)) return bad('The decrypted backup isn’t valid.');
  }

  if (parsed.format !== BACKUP_FORMAT) return bad('This file isn’t a PocketLedger backup.');
  if (Number(parsed.formatVersion) > BACKUP_FORMAT_VERSION || Number(parsed.schemaVersion) > SCHEMA_VERSION) {
    return bad('This backup was made by a newer version of PocketLedger. Update the app first.');
  }
  const schemaVersion = Number(parsed.schemaVersion);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) return bad('The backup’s schema version is missing.');
  const raw = parsed.data;
  if (!isObj(raw)) return bad('The backup has no data section.');
  for (const k of REQUIRED_LISTS[schemaVersion] ?? []) {
    if (!Array.isArray(raw[k])) return bad(`The backup’s “${k}” list is missing.`);
    if ((raw[k] as unknown[]).some((r) => !isObj(r))) return bad(`The backup’s “${k}” list contains damaged records.`);
  }
  const integrity = parsed.integrity as BackupFile['integrity'] | undefined;
  if (!integrity || typeof integrity.sha256 !== 'string') return bad('The backup has no integrity checksum.');
  if ((await sha256Hex(canonicalJSON(raw))) !== integrity.sha256) return bad('The backup’s checksum doesn’t match. The file was changed or damaged.');

  let migrated: unknown = raw;
  for (let v = schemaVersion; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v];
    if (!step) return bad(`No migration from schema version ${v}.`);
    try {
      migrated = step(migrated);
    } catch {
      return bad(`The backup couldn’t be converted from schema version ${v}.`);
    }
  }
  const data = migrated as BackupData;
  // Older versions could leave a goal contribution pointing at a removed transfer; drop that link, keep the amount and date.
  if (Array.isArray(data.goalContributions) && Array.isArray(data.entries)) data.goalContributions = clearDanglingContributionLinks(data.goalContributions, data.entries).list;
  // Likewise a refund of a removed sample purchase: it keeps its amount, account and date.
  if (Array.isArray(data.entries)) {
    const ids = new Set(data.entries.map((e) => e.id));
    data.entries = data.entries.map((e) => (e.kind === 'refund' && e.refundOfId && !ids.has(e.refundOfId) ? { ...e, refundOfId: null } : e));
  }
  const problems = problemsOf(data);
  if (problems.length) return bad(...problems.slice(0, 10));

  const backup: BackupFile = { ...(parsed as unknown as BackupFile), schemaVersion: SCHEMA_VERSION, data };
  return { ok: true, backup, counts: countsOf(data), encrypted };
}

/**
 * Replace everything on this device with a validated backup, in one
 * transaction: if any write fails, nothing changes. `sync` replaces the
 * device's sync bookkeeping in the same transaction (used when starting
 * from the Google Sheet), so data and bookkeeping can never disagree.
 */
export async function restoreBackup(db: PocketLedgerDB, backup: BackupFile, sync?: { records: SyncRecordRow[] }): Promise<void> {
  const d = backup.data;
  const tables = [db.accounts, db.entries, db.postings, db.categories, db.statements, db.budgets, db.goals, db.goalContributions, db.savedFilters, db.recurring, db.holdings, db.settings];
  await db.transaction('rw', [...tables, db.meta, db.syncRecords, db.syncConflicts], async () => {
    if (sync) {
      await db.syncRecords.clear();
      await db.syncConflicts.clear();
      await db.syncRecords.bulkAdd(sync.records);
    }
    await Promise.all(tables.map((t) => t.clear()));
    await db.accounts.bulkAdd(d.accounts);
    await db.categories.bulkAdd(d.categories);
    await db.entries.bulkAdd(d.entries);
    await db.postings.bulkAdd(d.postings);
    await db.statements.bulkAdd(d.statements);
    await db.budgets.bulkAdd(d.budgets);
    await db.goals.bulkAdd(d.goals);
    await db.goalContributions.bulkAdd(d.goalContributions);
    await db.savedFilters.bulkAdd(d.savedFilters);
    await db.recurring.bulkAdd(d.recurring);
    await db.holdings.bulkAdd(d.holdings);
    await db.settings.put({ ...defaultSettings(), ...cleanSettings(d.settings), onboarded: true, key: 'app' });
    await db.meta.put({ key: 'lastRestore', value: { at: nowISO(), from: backup.exportedAt, counts: countsOf(d) } });
    // The restored data brings its data-set identity with it.
    if (backup.datasetId && DATASET_RE.test(backup.datasetId)) await db.meta.put({ key: DATASET_KEY, value: backup.datasetId });
  });
}

export async function recordBackup(db: PocketLedgerDB, row: Omit<BackupLogRow, 'id' | 'createdAt'>): Promise<void> {
  const entry: BackupLogRow = { ...row, id: crypto.randomUUID(), createdAt: nowISO() };
  await db.transaction('rw', db.backupLog, db.meta, async () => {
    await db.backupLog.add(entry);
    if (row.status === 'success') await db.meta.put({ key: `lastBackup:${row.destination}`, value: entry.createdAt });
    const old = expiredHistory((await db.backupLog.toArray()).map((r) => ({ id: r.id, at: r.createdAt })), new Date());
    if (old.length) await db.backupLog.bulkDelete(old);
  });
}

const validZone = (z: unknown) => { try { return typeof z === 'string' && !!new Intl.DateTimeFormat('en-US', { timeZone: z }); } catch { return false; } };
const validLocale = (l: unknown) => { try { return typeof l === 'string' && !!new Intl.NumberFormat(l); } catch { return false; } };

/**
 * Settings from a backup file, keeping only values of the right shape: a damaged or hand-edited file
 * can't put something into settings that a screen would trip over. Anything dropped takes its default.
 */
export function cleanSettings(raw: unknown): Partial<Settings> {
  if (!raw || typeof raw !== 'object') return {};
  const o = raw as Record<string, unknown>;
  const { baseCurrency, ...synced } = pickSynced(o);
  const out: Partial<Settings> = { ...synced };
  if (baseCurrency && isSupportedCurrency(baseCurrency)) out.baseCurrency = baseCurrency;
  if (o.payday === undefined) delete out.payday; // never set: Home still offers to set it
  if (validLocale(o.locale)) out.locale = o.locale as string;
  if (validZone(o.timeZone)) out.timeZone = o.timeZone as string;
  if (o.theme === 'system' || o.theme === 'light' || o.theme === 'dark') out.theme = o.theme;
  if (o.reducedMotion === 'system' || o.reducedMotion === 'reduce') out.reducedMotion = o.reducedMotion;
  if (typeof o.notificationsEnabled === 'boolean') out.notificationsEnabled = o.notificationsEnabled;
  if (validTracking(o.tracking as Settings['tracking'])) out.tracking = o.tracking as Settings['tracking'];
  if (o.otherPaydays && typeof o.otherPaydays === 'object') {
    out.otherPaydays = Object.fromEntries(Object.entries(o.otherPaydays as Record<string, unknown>).filter(([c]) => isSupportedCurrency(c)).map(([c, v]) => [c, readPaySchedule(v)]));
  }
  return out;
}
