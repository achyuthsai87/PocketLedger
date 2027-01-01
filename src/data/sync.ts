import { readItem } from '@/domain/itemMemo';
import { getDriveState, patchDriveState } from './driveBackup';
import { expiredHistory, RECOVERY_DAYS } from '@/domain/historyRetention';
import { nowISO } from '@/domain/dates';
import { ACCOUNT_TYPES, SCHEMA_VERSION, type CardStatement, type Goal, type GoalContribution, type Holding, type RecurringRule } from '@/domain/types';
import { backupFileFor, problemsOf, readBackup, readData, restoreBackup, type BackupFile } from './backup';
import { getDatasetId, setDatasetId } from './dataset';
import type { PocketLedgerDB, SyncConflictRow, SyncHistoryRow, SyncRecordRow } from './db';
import { getConnection, keyFromSecret, pingScript, rotateSecret, scriptCall, ScriptError, setConnection, type Connection } from './google';
import { getMeta, setMeta } from './repo';
import { saveSafetySnapshot } from './safety';
import {
  dataFromRemote, hasOwnData, HEADERS, localRecords, parseRemote, pickSynced, recordKey, remoteJsonHash, revisionFor, SYNC_TABS, TABS,
  type EntryRecord, type LocalRecord, type RemoteRecord, type SyncTab,
} from './syncModel';

/**
 * Google Sheets sync.
 *
 * IndexedDB on this device stays the source of truth; the sheet is a copy
 * kept up to date record by record. Each sync:
 *  1. reads what changed in the sheet since last time (other devices);
 *  2. applies those changes here in ONE transaction, after checking the
 *     books still balance (if not, nothing is applied);
 *  3. sends only the records that changed here, each based on the sheet
 *     revision it was last in step with.
 * A record changed both here and in the sheet is never overwritten either
 * way: both versions are kept as a conflict until you choose.
 *
 * What is waiting to be sent is worked out from the data itself (each
 * record's fingerprint against the last one the sheet confirmed), so it
 * survives closing the app, retries never duplicate anything, and nothing
 * can drift out of a separate queue.
 */

export type SyncHold =
  | { reason: 'choose'; sheetRecords: number; otherDataset?: boolean }
  | { reason: 'download'; sheetRecords: number }
  | { reason: 'deletes'; count: number }
  | { reason: 'restored' }
  | { reason: 'sample' };

export interface VerifyResult {
  match: boolean;
  sheetRecords: number;
  deviceRecords: number;
  pending: number;
  at: string;
}

export interface SyncState {
  sheetId: string | null;
  lastSeq: number;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  lastErrorCode: string | null;
  /** Consecutive failed attempts (for retry backoff). */
  attempt: number;
  hold: SyncHold | null;
  /** You paused syncing on this device (saving here is never paused). */
  paused: boolean;
  account: string | null;
  sheetName: string | null;
  sheetDatasetId: string | null;
  devices: { id: string; label: string; at: string }[];
  lastVerify: VerifyResult | null;
}

const STATE_KEY = 'sync:state';
const BATCH_RECORDS = 400;
const BATCH_CHARS = 2_500_000;
const HISTORY_MAX = 200;

const emptyState = (): SyncState => ({
  sheetId: null, lastSeq: 0, lastSuccessAt: null, lastAttemptAt: null, lastError: null, lastErrorCode: null, attempt: 0, hold: null,
  paused: false, account: null, sheetName: null, sheetDatasetId: null, devices: [], lastVerify: null,
});

export async function getSyncState(db: PocketLedgerDB): Promise<SyncState> {
  return { ...emptyState(), ...((await getMeta<SyncState>(db, STATE_KEY)) ?? {}) };
}
export async function patchSyncState(db: PocketLedgerDB, patch: Partial<SyncState>): Promise<SyncState> {
  const next = { ...(await getSyncState(db)), ...patch };
  await setMeta(db, STATE_KEY, next);
  return next;
}

/** The books no longer pass the checks after applying the sheet's changes; nothing was applied. */
export class SyncIntegrityError extends Error {
  readonly problems: string[];
  /** The changes to hold back when the only trouble is one device removing what another still uses; else null. */
  readonly blocking: ReadonlySet<string> | null;
  constructor(problems: string[], blocking: ReadonlySet<string> | null = null) {
    super(`The sheet’s changes don’t fit the books on this device, so none were applied: ${problems.slice(0, 3).join(' ')}`);
    this.name = 'SyncIntegrityError';
    this.problems = problems;
    this.blocking = blocking;
  }
}

export interface SyncResult {
  pulled: number;
  pushed: number;
  conflicts: number;
  held: SyncHold | null;
  /** Sync is paused on this device: nothing was read or sent. */
  paused?: boolean;
}

type Fetch = typeof fetch;
type Counts = { added: number; changed: number; removed: number };
const zero = (): Counts => ({ added: 0, changed: 0, removed: 0 });
const total = (c: Counts) => c.added + c.changed + c.removed;


/* ---------------- history (device-only, no transaction details) ---------------- */

export async function logHistory(db: PocketLedgerDB, row: Omit<SyncHistoryRow, 'id' | 'at'>): Promise<void> {
  await db.syncHistory.add({ id: crypto.randomUUID(), at: nowISO(), ...row });
  await pruneSyncHistory(db);
  const n = await db.syncHistory.count();
  if (n > HISTORY_MAX) {
    const old = await db.syncHistory.orderBy('at').limit(n - HISTORY_MAX).primaryKeys();
    await db.syncHistory.bulkDelete(old);
  }
}

/** Drop entries older than a week (conflict versions you can still bring back: 30 days). */
export async function pruneSyncHistory(db: PocketLedgerDB, now = new Date()): Promise<void> {
  const rows = await db.syncHistory.toArray();
  const dated = rows.map((r) => ({ id: r.id, at: r.at, keepDays: r.kind === 'resolution' && r.recovery && !r.recovery.recoveredAt ? RECOVERY_DAYS : undefined }));
  const old = expiredHistory(dated, now);
  if (old.length) await db.syncHistory.bulkDelete(old);
}

export async function recentHistory(db: PocketLedgerDB, limit = 30): Promise<SyncHistoryRow[]> {
  return db.syncHistory.orderBy('at').reverse().limit(limit).toArray();
}

/* ---------------- reading the sheet ---------------- */

interface Remote {
  records: RemoteRecord[];
  seq: number;
  sheetId: string;
  datasetId: string | null;
}

async function fetchChanges(conn: Connection, since: number, fetchImpl?: Fetch): Promise<Remote> {
  const byKey = new Map<string, RemoteRecord>();
  let cursor: unknown = null, seq = 0, sheetId = '', datasetId: string | null = null, first = true;
  do {
    const r = await scriptCall<{ records: RemoteRecord[]; cursor: unknown; seq: number; sheetId: string; datasetId?: string | null }>(conn, { action: 'changes', since, limit: 1000, cursor }, fetchImpl);
    if (first) { seq = Number(r.seq); sheetId = String(r.sheetId); datasetId = r.datasetId ?? null; first = false; }
    for (const rec of r.records ?? []) {
      const k = recordKey(rec.tab, rec.id);
      const prev = byKey.get(k);
      if (!prev || Number(rec.seq) >= Number(prev.seq)) byKey.set(k, { ...rec, base: rec.base || null });
    }
    cursor = r.cursor ?? null;
  } while (cursor);
  return { records: [...byKey.values()], seq, sheetId, datasetId };
}

/* ---------------- applying changes here ---------------- */

interface ApplyItem {
  key: string;
  tab: string;
  id: string;
  del: boolean;
  value: unknown;
  rev: string;
  /**
   * What this device held when the change was chosen (its record hash, or null when it had none).
   * The record may be edited here while the sheet's reply is on its way; such an item is not
   * written, and is returned so it can be shown as a conflict instead of overwriting the edit.
   */
  expect?: string | null;
}

const DATA_TABLES = (db: PocketLedgerDB) => [db.accounts, db.entries, db.postings, db.categories, db.statements, db.budgets, db.goals, db.goalContributions, db.savedFilters, db.recurring, db.holdings, db.settings];

async function writeItem(db: PocketLedgerDB, it: Omit<ApplyItem, 'rev'>): Promise<void> {
  const put = <T,>(table: { put: (v: T) => Promise<unknown>; delete: (k: string) => Promise<unknown> }) => (it.del ? table.delete(it.id) : table.put(it.value as T));
  switch (it.tab) {
    case TABS.entries: {
      await db.postings.where('entryId').equals(it.id).delete();
      if (it.del) await db.entries.delete(it.id);
      else {
        const r = it.value as EntryRecord;
        await db.entries.put(r.entry);
        await db.postings.bulkPut(r.lines);
      }
      return;
    }
    case TABS.accounts: await put(db.accounts); return;
    case TABS.categories: await put(db.categories); return;
    case TABS.statements: await put(db.statements); return;
    case TABS.budgets: await put(db.budgets); return;
    case TABS.goals: await put(db.goals); return;
    case TABS.goalContributions: await put(db.goalContributions); return;
    case TABS.savedFilters: await put(db.savedFilters); return;
    case TABS.recurring: await put(db.recurring); return;
    case TABS.holdings: await put(db.holdings); return;
    case TABS.settings: {
      if (it.del) return;
      const cur = await db.settings.get('app');
      if (cur) await db.settings.put({ ...cur, ...pickSynced(it.value) });
      return;
    }
  }
}

/** Records this one can't exist without. */
function needs(tab: string, value: unknown): string[] {
  const link = (t: SyncTab, id: string | null | undefined) => (id ? [recordKey(t, id)] : []);
  switch (tab) {
    case TABS.entries: {
      const { entry, lines } = value as EntryRecord;
      return [
        ...lines.flatMap((l) => (l.ledgerKind === 'account' ? link(TABS.accounts, l.ledgerId) : l.ledgerKind === 'category' ? link(TABS.categories, l.ledgerId) : [])),
        ...link(TABS.entries, entry.refundOfId), ...link(TABS.statements, entry.statementId),
      ];
    }
    case TABS.statements: return link(TABS.accounts, (value as CardStatement).accountId);
    case TABS.holdings: return link(TABS.accounts, (value as Holding).accountId);
    case TABS.goals: return link(TABS.accounts, (value as Goal).accountId);
    case TABS.goalContributions: { const c = value as GoalContribution; return [...link(TABS.goals, c.goalId), ...link(TABS.entries, c.entryId)]; }
    case TABS.recurring: { const r = value as RecurringRule; return [...link(TABS.accounts, r.accountId), ...link(TABS.accounts, r.toAccountId), ...link(TABS.categories, r.categoryId)]; }
    case TABS.budgets: return link(TABS.categories, (value as { categoryId?: string | null }).categoryId);
    default: return [];
  }
}

/**
 * When a change can't be applied because a record it needs is gone (one device deleted an account while
 * another added an entry to it), the changes responsible: a removal of something still used here, or a
 * record whose account, category or purchase isn't here. Null when nothing is missing, so the trouble is
 * damage and nothing may be applied.
 */
function blockedBy(before: ReadonlyMap<string, LocalRecord>, after: ReadonlyMap<string, LocalRecord>, items: readonly { key: string; del: boolean }[]): Set<string> | null {
  const incoming = new Map(items.map((it) => [it.key, it]));
  const out = new Set<string>();
  for (const [key, r] of after) {
    for (const need of needs(r.tab, JSON.parse(r.json))) {
      if (after.has(need)) continue;
      if (incoming.has(key)) out.add(key);
      else if (before.has(need) && incoming.get(need)?.del) out.add(need);
    }
  }
  return out.size ? out : null;
}

/**
 * Write records here in one transaction, then check the whole data set;
 * any new problem (an unbalanced entry, a line pointing at a missing
 * account, …) rolls everything back. With `rev`, the sheet's revision is
 * recorded as "in step"; without, the write is a change made here that
 * will be sent on the next sync.
 */
async function applyItems(db: PocketLedgerDB, items: (Omit<ApplyItem, 'rev'> & { rev?: string })[]): Promise<string[]> {
  if (!items.length) return [];
  return db.transaction('rw', [...DATA_TABLES(db), db.syncRecords], async () => {
    const data = await readData(db);
    const before = new Set(problemsOf(data));
    let moved: string[] = [];
    if (items.some((it) => it.expect !== undefined)) {
      const now = localRecords(data);
      moved = items.filter((it) => it.expect !== undefined && (now.get(it.key)?.jsonHash ?? null) !== it.expect).map((it) => it.key);
      if (moved.length) items = items.filter((it) => !moved.includes(it.key));
    }
    for (const it of items) await writeItem(db, it);
    const after = await readData(db);
    const fresh = problemsOf(after).filter((p) => !before.has(p));
    const local = localRecords(after);
    if (fresh.length) throw new SyncIntegrityError(fresh, blockedBy(localRecords(data), local, items));
    for (const it of items) {
      if (it.rev === undefined) continue;
      const l = local.get(it.key);
      if (it.del || !l) await db.syncRecords.delete(it.key);
      else await db.syncRecords.put({ key: it.key, tab: it.tab, id: it.id, rev: it.rev, jsonHash: l.jsonHash, cellsHash: l.cellsHash });
    }
    return moved;
  });
}

/* ---------------- sending this device's changes ---------------- */

interface PushItem {
  key: string;
  tab: SyncTab;
  id: string;
  base: string | null;
  rev: string;
  del: boolean;
  local: LocalRecord | null;
}

interface PushOutcome {
  pushed: number;
  counts: Counts;
  conflicts: SyncConflictRow[];
  seq: number;
}

function pushItem(l: LocalRecord | null, tab: SyncTab, id: string, base: string | null, device: string): PushItem {
  const del = !l;
  return { key: recordKey(tab, id), tab, id, base, del, local: l, rev: revisionFor(base, device, l?.jsonHash ?? '', l?.cellsHash ?? '', del) };
}

async function pushAll(db: PocketLedgerDB, conn: Connection, items: PushItem[], lastSeq: number, opts: { force?: boolean; fetchImpl?: Fetch; resolution?: SyncConflictRow }): Promise<PushOutcome> {
  const conflicts: SyncConflictRow[] = [];
  const counts = zero();
  const dataset = await getDatasetId(db);
  let pushed = 0, seq = lastSeq;
  for (let i = 0; i < items.length;) {
    const batch: PushItem[] = [];
    let chars = 0;
    while (i < items.length && batch.length < BATCH_RECORDS) {
      const it = items[i] as PushItem;
      const size = (it.local?.json.length ?? 0) + 300;
      if (batch.length && chars + size > BATCH_CHARS) break;
      batch.push(it);
      chars += size;
      i++;
    }
    const headers: Record<string, string[]> = {};
    for (const it of batch) headers[it.tab] = HEADERS[it.tab];
    type Res = { s: 'ok' | 'same' | 'conflict'; rev?: string; del?: boolean; device?: string; updated?: string; json?: string };
    const res = await scriptCall<{ results: Res[]; prevSeq: number; seq: number }>(conn, {
      action: 'push', device: conn.deviceId, label: conn.deviceLabel, force: !!opts.force, headers, dataset, schema: SCHEMA_VERSION,
      records: batch.map((it) => ({ tab: it.tab, id: it.id, base: it.base, rev: it.rev, del: it.del, ...(it.local ? { json: it.local.json, cells: it.local.cells } : {}) })),
    }, opts.fetchImpl);
    if (!Array.isArray(res.results) || res.results.length !== batch.length) throw new ScriptError('script', 'The sheet sent an incomplete reply. Nothing is lost; sync will try again.');
    if (Number(res.prevSeq) === seq) seq = Number(res.seq);
    await db.transaction('rw', db.syncRecords, db.syncConflicts, db.syncHistory, async () => {
      for (let k = 0; k < batch.length; k++) {
        const it = batch[k] as PushItem, r = res.results[k] as Res;
        if (r.s === 'ok' || r.s === 'same') {
          if (it.del) await db.syncRecords.delete(it.key);
          else if (it.local) await db.syncRecords.put({ key: it.key, tab: it.tab, id: it.id, rev: it.rev, jsonHash: it.local.jsonHash, cellsHash: it.local.cellsHash });
          const c = opts.resolution;
          if (c && c.key === it.key) {
            // Never clear the last local copy of the discarded version without
            // committing the recovery log in the same transaction.
            await logHistory(db, {
              kind: 'resolution', result: 'ok', note: `Kept this device’s version (${c.tab})`,
              recovery: { tab: c.tab, id: c.id, kept: 'device', discardedJson: c.remote.damaged || c.remote.del ? null : c.remote.json },
            });
          }
          await db.syncConflicts.delete(it.key);
          pushed++;
          if (it.del) counts.removed++;
          else if (it.base) counts.changed++;
          else counts.added++;
        } else {
          const row: SyncConflictRow = { key: it.key, tab: it.tab, id: it.id, detectedAt: nowISO(), localJson: it.local?.json ?? null, remote: { rev: String(r.rev ?? ''), del: !!r.del, device: String(r.device ?? ''), updated: String(r.updated ?? ''), json: r.del ? null : String(r.json ?? '') } };
          await db.syncConflicts.put(row);
          conflicts.push(row);
        }
      }
    });
  }
  return { pushed, counts, conflicts, seq };
}

/** Local records that differ from what the sheet last confirmed. */
function localDiff(local: Map<string, LocalRecord>, synced: Map<string, SyncRecordRow>, skip: Set<string>, device: string): PushItem[] {
  const out: PushItem[] = [];
  for (const [key, l] of local) {
    if (skip.has(key)) continue;
    const s = synced.get(key);
    if (!s) out.push(pushItem(l, l.tab, l.id, null, device));
    else if (s.jsonHash !== l.jsonHash || s.cellsHash !== l.cellsHash) out.push(pushItem(l, l.tab, l.id, s.rev, device));
  }
  for (const [key, s] of synced) if (!local.has(key) && !skip.has(key)) out.push(pushItem(null, s.tab as SyncTab, s.id, s.rev, device));
  return out;
}

/** How many records are waiting to go to the sheet. */
export async function pendingCount(db: PocketLedgerDB): Promise<number> {
  const conn = await getConnection(db);
  if (!conn) return 0;
  const [data, synced, conflicts] = await Promise.all([readData(db), db.syncRecords.toArray(), db.syncConflicts.toArray()]);
  return localDiff(localRecords(data), new Map(synced.map((s) => [s.key, s])), new Set(conflicts.map((c) => c.key)), conn.deviceId).length;
}

/* ---------------- the sync cycle ---------------- */

export interface SyncOptions {
  fetchImpl?: Fetch;
  /** You confirmed a sync that removes many records from the sheet. */
  confirmDeletes?: boolean;
  /** You confirmed updating the sheet after restoring a backup here. */
  confirmRestored?: boolean;
  /** You tapped Sync now (recorded in history even if nothing changed). */
  manual?: boolean;
}

async function holdFor(db: PocketLedgerDB, hold: SyncHold, note: string): Promise<SyncResult> {
  await patchSyncState(db, { hold });
  await logHistory(db, { kind: 'sync', result: 'held', note });
  return { pulled: 0, pushed: 0, conflicts: 0, held: hold };
}

export async function syncNow(db: PocketLedgerDB, opts: SyncOptions = {}): Promise<SyncResult> {
  const conn = await getConnection(db);
  if (!conn) throw new ScriptError('script', 'Connect your Google Sheet first.');
  let st = await getSyncState(db);
  if (!st.sheetId) throw new ScriptError('script', 'Finish connecting your Google Sheet first.');
  if (st.hold?.reason === 'choose' || st.hold?.reason === 'download') return { pulled: 0, pushed: 0, conflicts: 0, held: st.hold };
  if (st.hold?.reason === 'restored' && !opts.confirmRestored) return { pulled: 0, pushed: 0, conflicts: 0, held: st.hold };
  if (st.paused) return { pulled: 0, pushed: 0, conflicts: 0, held: null, paused: true };

  const data0 = await readData(db);
  if (data0.accounts.some((a) => a.isSample)) return holdFor(db, { reason: 'sample' }, 'Paused: sample data is never synced');
  await patchSyncState(db, { lastAttemptAt: nowISO() });
  let dataset = await getDatasetId(db);

  // 1. What changed in the sheet.
  let remote = await fetchChanges(conn, st.lastSeq, opts.fetchImpl);
  if (remote.sheetId !== st.sheetId || remote.seq < st.lastSeq) {
    // A different or reset sheet: read everything again (revisions decide what applies).
    remote = await fetchChanges(conn, 0, opts.fetchImpl);
  }
  if (remote.datasetId && remote.datasetId !== dataset) {
    if (sameSheetBeforeDatasets(st, remote.sheetId)) {
      // Already syncing this very sheet before data set IDs existed (0.3.x): it is the same data set.
      await setDatasetId(db, remote.datasetId);
      dataset = remote.datasetId;
    } else {
      return holdFor(db, { reason: 'choose', sheetRecords: remote.records.filter((r) => !r.del).length, otherDataset: true }, 'Paused: the sheet belongs to a different data set');
    }
  }

  // 2. Sort the sheet's changes: already have / apply here / conflict.
  const local = localRecords(data0);
  const synced = new Map((await db.syncRecords.toArray()).map((s) => [s.key, s]));
  const existing = new Map((await db.syncConflicts.toArray()).map((c) => [c.key, c]));
  const toApply: ApplyItem[] = [];
  const conflicts: SyncConflictRow[] = [];
  const rebased: SyncRecordRow[] = [];
  const dropped: string[] = [];
  const down = zero();
  for (const r of remote.records) {
    if (!(SYNC_TABS as string[]).includes(r.tab)) continue; // a tab from a newer app version
    const key = recordKey(r.tab, r.id);
    const s = synced.get(key), l = local.get(key);
    if (s && s.rev === r.rev) continue;
    const value = parseRemote(r);
    const damaged = !r.del && value === null;
    const c = existing.get(key);
    if (c) {
      // Still undecided: keep the newest sheet version next to this device's.
      if (c.remote.rev !== r.rev) conflicts.push({ ...c, remote: { rev: r.rev, del: r.del, device: r.device, updated: r.updated, json: r.del ? null : r.json, damaged } });
      continue;
    }
    if (damaged) {
      conflicts.push({ key, tab: r.tab, id: r.id, detectedAt: nowISO(), localJson: l?.json ?? null, remote: { rev: r.rev, del: false, device: r.device, updated: r.updated, json: r.json, damaged: true } });
      continue;
    }
    const rHash = r.del ? null : remoteJsonHash(value);
    const own = r.device === conn.deviceId;
    if (!r.del && l && l.jsonHash === rHash) { rebased.push({ key, tab: r.tab, id: r.id, rev: r.rev, jsonHash: l.jsonHash, cellsHash: own ? l.cellsHash : s?.cellsHash ?? '' }); continue; }
    if (r.del && !l) { if (s) dropped.push(key); continue; }
    if (own && (r.base ?? '') === (s?.rev ?? '')) {
      // This device's own write whose reply was lost: it is in step now, and anything newer here goes next.
      rebased.push({ key, tab: r.tab, id: r.id, rev: r.rev, jsonHash: rHash ?? '', cellsHash: '' });
      continue;
    }
    const localChanged = s ? (l ? l.jsonHash !== s.jsonHash : true) : !!l;
    const remoteChanged = r.del || !s || rHash !== s.jsonHash;
    if (!remoteChanged && s) { rebased.push({ ...s, rev: r.rev }); continue; }
    // Older editors rebuild postings without their memos. Keep both versions
    // unless the sender explicitly converted the purchase to Single.
    const incoming = r.tab === TABS.entries && !r.del ? value as EntryRecord : null;
    const lostItems = incoming && l && !incoming.entry.itemsRemoved &&
      !incoming.lines.some(p => readItem(p.memo)) &&
      (JSON.parse(l.json) as EntryRecord).lines.some(p => readItem(p.memo));
    if (!localChanged && !lostItems) {
      toApply.push({ key, tab: r.tab, id: r.id, del: r.del, value, rev: r.rev, expect: l?.jsonHash ?? null });
      if (r.del) down.removed++;
      else if (l) down.changed++;
      else down.added++;
      continue;
    }
    conflicts.push({ key, tab: r.tab, id: r.id, detectedAt: nowISO(), localJson: l?.json ?? null, remote: { rev: r.rev, del: r.del, device: r.device, updated: r.updated, json: r.del ? null : r.json } });
  }

  // 3. Apply here (all or nothing), and record what is now in step.
  // A record edited here while the sheet's changes were downloading is kept, and asked about.
  // One that needs a record the other device removed (or removes one still used here) is asked about too,
  // so it can't stop everything else from syncing.
  const held = new Set<string>();
  let moved: Set<string>;
  for (;;) {
    try {
      moved = new Set([...await applyItems(db, toApply.filter((it) => !held.has(it.key))), ...held]);
      break;
    } catch (e) {
      if (!(e instanceof SyncIntegrityError) || !e.blocking) throw e;
      for (const key of e.blocking) held.add(key);
    }
  }
  if (moved.size) {
    const now = localRecords(await readData(db));
    for (const it of toApply.filter((x) => moved.has(x.key))) {
      const r = remote.records.find((x) => recordKey(x.tab, x.id) === it.key) as RemoteRecord;
      conflicts.push({ key: it.key, tab: r.tab, id: r.id, detectedAt: nowISO(), localJson: now.get(it.key)?.json ?? null, remote: { rev: r.rev, del: r.del, device: r.device, updated: r.updated, json: r.del ? null : r.json } });
      if (r.del) down.removed--;
      else if (local.has(it.key)) down.changed--;
      else down.added--;
    }
  }
  const applied = toApply.length - moved.size;
  await db.transaction('rw', db.syncRecords, db.syncConflicts, async () => {
    for (const r of rebased) await db.syncRecords.put(r);
    for (const k of dropped) await db.syncRecords.delete(k);
    for (const c of conflicts) await db.syncConflicts.put(c);
    // An offline edit may change only the local side of an unresolved conflict.
    // Refresh it even when the sheet has no newer revision to pull.
    for (const c of existing.values()) {
      const localJson = local.get(c.key)?.json ?? null;
      if (localJson !== c.localJson) await db.syncConflicts.update(c.key, { localJson });
    }
  });
  st = await patchSyncState(db, { lastSeq: remote.seq, sheetId: remote.sheetId, sheetDatasetId: remote.datasetId });

  // 4. Send what changed here.
  const data1 = applied || moved.size ? await readData(db) : data0;
  const synced1 = new Map((await db.syncRecords.toArray()).map((s) => [s.key, s]));
  const undecided = await db.syncConflicts.toArray();
  const skip = new Set(undecided.map((c) => c.key));
  // A record that needs one removed in the sheet waits for that choice, or other devices couldn't use it.
  const removed = new Set(undecided.filter((c) => c.remote.del).map((c) => c.key));
  const items = localDiff(localRecords(data1), synced1, skip, conn.deviceId)
    .filter((it) => !removed.size || !it.local || !needs(it.tab, JSON.parse(it.local.json)).some((k) => removed.has(k)));
  const deletes = items.filter((i) => i.del).length;
  if (deletes >= 10 && deletes >= synced1.size * 0.1 && !opts.confirmDeletes) {
    const res = await holdFor(db, { reason: 'deletes', count: deletes }, `Paused before removing ${deletes} records from the sheet`);
    return { ...res, pulled: applied, conflicts: skip.size };
  }
  let out: PushOutcome;
  try {
    out = await pushAll(db, conn, items, st.lastSeq, { fetchImpl: opts.fetchImpl });
  } catch (e) {
    if (e instanceof ScriptError && e.code === 'other_dataset') {
      return holdFor(db, { reason: 'choose', sheetRecords: remote.records.filter((r) => !r.del).length, otherDataset: true }, 'Paused: the sheet belongs to a different data set');
    }
    throw e;
  }
  const conflictCount = await db.syncConflicts.count();
  await patchSyncState(db, { lastSeq: out.seq, lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null, sheetDatasetId: remote.datasetId ?? dataset });
  const newConflicts = conflicts.length + out.conflicts.length;
  if (opts.manual || total(out.counts) || total(down) || newConflicts) {
    await logHistory(db, { kind: 'sync', result: 'ok', uploaded: out.counts, downloaded: down, conflicts: newConflicts });
  }
  return { pulled: applied, pushed: out.pushed, conflicts: conflictCount, held: null };
}

/** Record a failed attempt (the data here is untouched). Repeats of the same error are logged once an hour. */
/**
 * This device was in step with this exact sheet before data set IDs existed
 * (synced by 0.3.x): it never saw the sheet's data set, but it shares it.
 */
function sameSheetBeforeDatasets(st: SyncState, sheetId: string): boolean {
  return !!st.sheetId && st.sheetId === sheetId && !st.sheetDatasetId && st.lastSeq > 0;
}

export async function recordSyncFailure(db: PocketLedgerDB, e: unknown): Promise<SyncState> {
  const st = await getSyncState(db);
  const code = e instanceof ScriptError ? e.code : e instanceof SyncIntegrityError ? 'integrity' : 'error';
  const msg = e instanceof Error ? e.message : 'Sync failed.';
  if (code !== 'offline') {
    const last = (await recentHistory(db, 1))[0];
    const repeat = last?.result === 'failed' && last.error?.startsWith(`${code}:`) && Date.now() - Date.parse(last.at) < 3_600_000;
    if (!repeat) await logHistory(db, { kind: 'sync', result: 'failed', error: `${code}: ${msg}`.slice(0, 300) });
  }
  return patchSyncState(db, { lastError: code === 'offline' ? null : msg, lastErrorCode: code, attempt: code === 'offline' ? st.attempt : st.attempt + 1 });
}

/* ---------------- connecting, re-connecting, starting over ---------------- */

export type ConnectOutcome = 'uploaded' | 'resumed' | 'confirm-download' | 'choose';

const sheetRecordCount = (counts: Record<string, number>) => Object.entries(counts ?? {}).filter(([tab]) => tab !== TABS.settings && tab !== TABS.categories).reduce((n, [, v]) => n + Number(v), 0);

/**
 * Connect to a sheet. An empty sheet gets this device's records. A device
 * that was already syncing with this sheet simply carries on. A new device
 * without data of its own is shown what's in the sheet and asked before
 * anything is downloaded; if both hold data you choose (nothing is merged).
 */
export async function startSync(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<ConnectOutcome> {
  const info = await pingScript(conn, opts.fetchImpl);
  const data = await readData(db);
  if (data.accounts.some((a) => a.isSample)) throw new ScriptError('script', 'Remove the sample data before connecting (Settings › Sample data), so it never reaches your sheet.');
  let dataset = await getDatasetId(db);
  if (info.datasetId && info.datasetId !== dataset && sameSheetBeforeDatasets(await getSyncState(db), info.sheetId)) {
    await setDatasetId(db, info.datasetId);
    dataset = info.datasetId;
  }
  const st = await patchSyncState(db, { account: info.account || null, sheetName: info.sheet || null, sheetDatasetId: info.datasetId, devices: info.devices ?? [] });
  const sheetRecords = sheetRecordCount(info.counts);
  if (st.sheetId && st.sheetId === info.sheetId && (!info.datasetId || info.datasetId === dataset)) {
    await patchSyncState(db, { hold: st.hold?.reason === 'choose' || st.hold?.reason === 'download' ? null : st.hold, lastError: null, lastErrorCode: null, attempt: 0 });
    await logHistory(db, { kind: 'connect', result: 'ok', note: 'Reconnected to the same sheet' });
    return 'resumed';
  }
  if (sheetRecords === 0) {
    await replaceSheet(db, conn, { ...opts, firstUpload: true });
    return 'uploaded';
  }
  if (!hasOwnData(data)) {
    await patchSyncState(db, { sheetId: info.sheetId, lastSeq: 0, hold: { reason: 'download', sheetRecords } });
    return 'confirm-download';
  }
  await patchSyncState(db, { sheetId: info.sheetId, lastSeq: 0, hold: { reason: 'choose', sheetRecords, otherDataset: !!info.datasetId && info.datasetId !== dataset } });
  return 'choose';
}

export interface SheetPreview {
  backup: BackupFile;
  remote: Remote;
  counts: { transactions: number; accounts: number; cards: number; loans: number; budgets: number; goals: number; inTrash: number };
}

/**
 * Download and fully check the sheet's data without changing anything here
 * (the same checks as restoring a backup), for you to review first.
 */
export async function previewSheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<SheetPreview> {
  const remote = await fetchChanges(conn, 0, opts.fetchImpl);
  const current = await readData(db);
  const { data, damaged } = dataFromRemote(remote.records, current.settings);
  if (damaged.length) throw new ScriptError('script', `${damaged.length} row${damaged.length === 1 ? ' is' : 's are'} damaged in the sheet (${[...new Set(damaged.map((d) => d.tab))].join(', ')}). Fix or remove ${damaged.length === 1 ? 'it' : 'them'} in the sheet, or replace the sheet with this device’s data.`);
  if (!data.categories.length) data.categories = current.categories;
  const file = await backupFileFor(data, __APP_VERSION__);
  const check = await readBackup(JSON.stringify(file));
  if (!check.ok) throw new SyncIntegrityError(check.errors);
  const d = check.backup.data;
  const cls = (t: string) => ACCOUNT_TYPES[t as keyof typeof ACCOUNT_TYPES]?.cls;
  return {
    backup: check.backup, remote,
    counts: {
      transactions: d.entries.filter((e) => e.kind !== 'opening' && !e.deletedAt).length,
      inTrash: d.entries.filter((e) => e.deletedAt).length,
      accounts: d.accounts.length,
      cards: d.accounts.filter((a) => cls(a.accountType) === 'credit_card').length,
      loans: d.accounts.filter((a) => cls(a.accountType) === 'loan').length,
      budgets: d.budgets.length,
      goals: d.goals.length,
    },
  };
}

/**
 * Replace this device's data with the sheet's (checked as above). A safety
 * copy of this device's data is kept first, so this can be undone.
 */
export async function adoptSheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch; preview?: SheetPreview } = {}): Promise<void> {
  const p = opts.preview ?? (await previewSheet(db, conn, opts));
  const local = localRecords(p.backup.data);
  const records: SyncRecordRow[] = [];
  for (const r of p.remote.records) {
    const l = local.get(recordKey(r.tab, r.id));
    if (!r.del && l) records.push({ key: l.key, tab: l.tab, id: l.id, rev: r.rev, jsonHash: l.jsonHash, cellsHash: l.cellsHash });
  }
  await db.transaction('rw', db.tables, async () => {
    const current = await readData(db);
    if (hasOwnData(current)) await saveSafetySnapshot(db, 'Before using the Google Sheet’s data');
    await restoreBackup(db, p.backup, { records });
    if (p.remote.datasetId) await setDatasetId(db, p.remote.datasetId);
    await patchSyncState(db, { sheetId: p.remote.sheetId, lastSeq: p.remote.seq, sheetDatasetId: p.remote.datasetId, lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null });
    await logHistory(db, { kind: 'download', result: 'ok', downloaded: { added: records.length, changed: 0, removed: 0 }, note: 'This device now matches the sheet' });
  });
}

/**
 * Make the sheet match this device exactly: every record here is written
 * (overwriting the sheet's version) and records only in the sheet are
 * marked removed. The sheet then belongs to this device's data set.
 */
export async function replaceSheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch; firstUpload?: boolean } = {}): Promise<void> {
  const remote = await fetchChanges(conn, 0, opts.fetchImpl);
  const local = localRecords(await readData(db));
  // Until this finishes, automatic sync stays paused (a half-finished replace is simply run again).
  await patchSyncState(db, { hold: { reason: 'choose', sheetRecords: remote.records.filter((r) => !r.del).length } });
  const remoteRev = new Map(remote.records.map((r) => [recordKey(r.tab, r.id), r]));
  const items: PushItem[] = [];
  for (const l of local.values()) items.push(pushItem(l, l.tab, l.id, remoteRev.get(l.key)?.rev ?? null, conn.deviceId));
  for (const r of remote.records) if (!r.del && !local.has(recordKey(r.tab, r.id)) && (HEADERS as Record<string, string[]>)[r.tab]) items.push(pushItem(null, r.tab as SyncTab, r.id, r.rev, conn.deviceId));
  await db.transaction('rw', db.syncRecords, db.syncConflicts, async () => {
    await db.syncRecords.clear();
    await db.syncConflicts.clear();
  });
  const out = await pushAll(db, conn, items, remote.seq, { force: true, fetchImpl: opts.fetchImpl });
  await patchSyncState(db, { sheetId: remote.sheetId, lastSeq: out.seq, sheetDatasetId: await getDatasetId(db), lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null });
  await logHistory(db, opts.firstUpload
    ? { kind: 'connect', result: 'ok', uploaded: out.counts, note: 'Connected to an empty sheet; this device’s records were uploaded' }
    : { kind: 'replace', result: 'ok', uploaded: out.counts, note: 'The sheet now matches this device' });
}

/* ---------------- conflicts ---------------- */

// A conflict can remain on screen while another tab edits the transaction or syncs.
async function reviewedConflict(db: PocketLedgerDB, key: string, reviewed?: SyncConflictRow) {
  const c = await db.syncConflicts.get(key);
  if (!c || (reviewed && (reviewed.remote.rev !== c.remote.rev || reviewed.localJson !== c.localJson))) {
    throw new Error('The versions changed. Review them again before choosing.');
  }
  const local = localRecords(await readData(db)).get(key) ?? null;
  const localJson = local?.json ?? null;
  if (c.localJson !== localJson) {
    await db.syncConflicts.put({ ...c, localJson });
    return null; // Commit the refreshed comparison before reporting the change.
  }
  return { c, local };
}

const reviewAgain = 'This device’s version changed. Review both versions again before choosing.';

/** Keep this device's version. The sheet's version is kept in history first, so it can be brought back. */
export async function keepLocalVersion(db: PocketLedgerDB, key: string, opts: { fetchImpl?: Fetch; reviewed?: SyncConflictRow } = {}): Promise<void> {
  const conn = await getConnection(db);
  if (!conn) throw new Error('Reconnect to the sheet first.');
  const choice = await db.transaction('rw', [...DATA_TABLES(db), db.syncConflicts], () => reviewedConflict(db, key, opts.reviewed));
  if (!choice) throw new Error(reviewAgain);
  const { c, local } = choice;
  const st = await getSyncState(db);
  const item = pushItem(local, c.tab as SyncTab, c.id, c.remote.rev || null, conn.deviceId);
  const out = await pushAll(db, conn, [item], st.lastSeq, { fetchImpl: opts.fetchImpl, resolution: c });
  await patchSyncState(db, { lastSeq: out.seq });
  if (out.conflicts.length) throw new ScriptError('script', 'The sheet changed again. Look at the newest version and choose again.');
}

/** Use the sheet's version here (checked like any change from the sheet). This device's version is kept in history first. */
export async function takeRemoteVersion(db: PocketLedgerDB, key: string, reviewed?: SyncConflictRow): Promise<void> {
  const applied = await db.transaction('rw', [...DATA_TABLES(db), db.syncRecords, db.syncHistory, db.syncConflicts], async () => {
    const choice = await reviewedConflict(db, key, reviewed);
    if (!choice) return false;
    const { c } = choice;
    if (c.remote.damaged) throw new ScriptError('script', 'The sheet’s version is damaged, so it can’t be used. Keep this device’s version instead.');
    const r: RemoteRecord = { tab: c.tab, id: c.id, rev: c.remote.rev, base: null, device: c.remote.device, del: c.remote.del, updated: c.remote.updated, seq: 0, json: c.remote.json ?? '' };
    const value = parseRemote(r);
    if (!r.del && value === null) throw new ScriptError('script', 'The sheet’s version is damaged, so it can’t be used.');
    await logHistory(db, { kind: 'resolution', result: 'ok', note: `Used the sheet’s version (${c.tab})`, recovery: { tab: c.tab, id: c.id, kept: 'sheet', discardedJson: c.localJson } });
    try {
      await applyItems(db, [{ key, tab: c.tab, id: c.id, del: c.remote.del, value, rev: c.remote.rev }]);
    } catch (e) {
      if (!(e instanceof SyncIntegrityError) || !e.blocking) throw e;
      throw new Error(c.remote.del
        ? 'Other records on this device still use this one. Keep this device’s version, or delete those records first.'
        : 'This needs an account, category or purchase that isn’t on this device. Keep this device’s version, or bring that record back first.', { cause: e });
    }
    await db.syncConflicts.delete(key);
    return true;
  });
  if (!applied) throw new Error(reviewAgain);
}

/**
 * Bring back the version you didn't choose in a conflict. It is written
 * here as a new change (checked like any change) and syncs as usual.
 */
export async function recoverDiscarded(db: PocketLedgerDB, historyId: string): Promise<void> {
  const h = await db.syncHistory.get(historyId);
  const rc = h?.recovery;
  if (!h || !rc) throw new Error('That recovery copy is no longer available.');
  if (rc.recoveredAt) throw new Error('That version was already brought back.');
  const r: RemoteRecord = { tab: rc.tab, id: rc.id, rev: '', base: null, device: '', del: rc.discardedJson === null, updated: '', seq: 0, json: rc.discardedJson ?? '' };
  const value = parseRemote(r);
  if (!r.del && value === null) throw new Error('That recovery copy is damaged.');
  await applyItems(db, [{ key: recordKey(rc.tab, rc.id), tab: rc.tab, id: rc.id, del: r.del, value }]);
  await db.syncHistory.update(historyId, { recovery: { ...rc, recoveredAt: nowISO() } });
}

/* ---------------- checking, pausing, the secret ---------------- */

const hexOf = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Check the sheet against this device: the script lists every live record's
 * id and revision as a checksum; this device computes the same from what
 * it last synced. A match means the sheet holds exactly what this device
 * synced (changes still waiting here are reported separately).
 */
export async function verifySheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<VerifyResult> {
  const r = await scriptCall<{ checksum: string; records: number; seq: number }>(conn, { action: 'verify' }, opts.fetchImpl);
  const synced = await db.syncRecords.toArray();
  const lines = synced.map((s) => `${s.tab}|${s.id}|${s.rev}`).sort();
  const mine = hexOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(lines.join('\n'))));
  const res: VerifyResult = { match: mine === r.checksum, sheetRecords: Number(r.records), deviceRecords: lines.length, pending: await pendingCount(db), at: nowISO() };
  await patchSyncState(db, { lastVerify: res });
  await logHistory(db, { kind: 'verify', result: res.match ? 'ok' : 'failed', note: res.match ? `Sheet matches this device (${res.sheetRecords} records)` : `Sheet differs: ${res.sheetRecords} records there, ${res.deviceRecords} synced here` });
  return res;
}

export async function setPaused(db: PocketLedgerDB, paused: boolean): Promise<void> {
  await patchSyncState(db, { paused });
  await logHistory(db, { kind: 'sync', result: 'ok', note: paused ? 'Sync paused (saving on this device continues)' : 'Sync resumed' });
}

/** Enter the secret again on this device (after it was changed elsewhere, or after updating). */
export async function reauthorize(db: PocketLedgerDB, secret: string, opts: { fetchImpl?: Fetch } = {}): Promise<void> {
  const conn = await getConnection(db);
  if (!conn) throw new ScriptError('script', 'Connect your Google Sheet first.');
  const { legacy: _legacy, ...rest } = conn;
  const next: Connection = { ...rest, key: await keyFromSecret(secret) };
  const info = await pingScript(next, opts.fetchImpl); // proves the secret is right before saving it
  await setConnection(db, next);
  await patchSyncState(db, { account: info.account || null, sheetName: info.sheet || null, devices: info.devices ?? [], lastError: null, lastErrorCode: null, attempt: 0 });
  const drive = await getDriveState(db);
  if (drive.lastErrorCode === 'unauthorized' || drive.lastErrorCode === 'needs_secret') {
    await patchDriveState(db, { lastError: null, lastErrorCode: null, retryable: undefined, attempt: 0 });
  }
  await logHistory(db, { kind: 'secret', result: 'ok', note: 'Secret entered on this device' });
}

/** Change the secret (for a lost device or a leaked secret). Your other devices then need the new one. */
export async function changeSecret(db: PocketLedgerDB, newSecret: string, opts: { fetchImpl?: Fetch } = {}): Promise<void> {
  const conn = await getConnection(db);
  if (!conn) throw new ScriptError('script', 'Connect your Google Sheet first.');
  const next = await rotateSecret(conn, newSecret, opts.fetchImpl);
  await setConnection(db, next);
  await logHistory(db, { kind: 'secret', result: 'ok', note: 'Secret changed from this device' });
}

/** Forget the connection on this device. Nothing in the sheet or here is deleted. */
export async function disconnect(db: PocketLedgerDB): Promise<void> {
  await db.transaction('rw', db.meta, db.syncRecords, db.syncConflicts, async () => {
    await db.meta.bulkDelete(['google:connection', STATE_KEY]);
    await db.syncRecords.clear();
    await db.syncConflicts.clear();
  });
  await logHistory(db, { kind: 'connect', result: 'ok', note: 'Disconnected on this device' });
}

/** After restoring a backup here, hold automatic sync until you decide what the sheet should get. */
export async function holdAfterRestore(db: PocketLedgerDB): Promise<void> {
  if (await getConnection(db)) await patchSyncState(db, { hold: { reason: 'restored' } });
}
