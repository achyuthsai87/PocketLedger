import { nowISO } from '@/domain/dates';
import { checkPlanIntegrity } from '@/domain/plans';
import type { LedgerState } from '@/domain/types';
import { checkLedgerIntegrity } from '@/domain/validation';
import { backupFileFor, readBackup, readData, restoreBackup, type BackupData } from './backup';
import type { PocketLedgerDB, SyncConflictRow, SyncRecordRow } from './db';
import { getConnection, pingScript, scriptCall, ScriptError, type Connection } from './google';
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
 */

export type SyncHold =
  | { reason: 'choose'; sheetRecords: number }
  | { reason: 'deletes'; count: number }
  | { reason: 'restored' }
  | { reason: 'sample' };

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
}

const STATE_KEY = 'sync:state';
const BATCH_RECORDS = 400;
const BATCH_CHARS = 2_500_000;

const emptyState = (): SyncState => ({ sheetId: null, lastSeq: 0, lastSuccessAt: null, lastAttemptAt: null, lastError: null, lastErrorCode: null, attempt: 0, hold: null });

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
  constructor(problems: string[]) {
    super(`The sheet’s changes don’t fit the books on this device, so none were applied: ${problems.slice(0, 3).join(' ')}`);
    this.name = 'SyncIntegrityError';
    this.problems = problems;
  }
}

export interface SyncResult {
  pulled: number;
  pushed: number;
  conflicts: number;
  held: SyncHold | null;
}

type Fetch = typeof fetch;

const ledgerOf = (d: BackupData): LedgerState => ({ accounts: d.accounts, entries: d.entries, postings: d.postings, categories: d.categories, statements: d.statements });
const problemsOf = (d: BackupData) => [...checkLedgerIntegrity(ledgerOf(d)), ...checkPlanIntegrity(d, ledgerOf(d))];

/* ---------------- reading the sheet ---------------- */

async function fetchChanges(conn: Connection, since: number, fetchImpl?: Fetch): Promise<{ records: RemoteRecord[]; seq: number; sheetId: string }> {
  const byKey = new Map<string, RemoteRecord>();
  let cursor: unknown = null, seq = 0, sheetId = '', first = true;
  do {
    const r = await scriptCall<{ records: RemoteRecord[]; cursor: unknown; seq: number; sheetId: string }>(conn, { action: 'changes', since, limit: 1000, cursor }, fetchImpl);
    if (first) { seq = Number(r.seq); sheetId = String(r.sheetId); first = false; }
    for (const rec of r.records ?? []) {
      const k = recordKey(rec.tab, rec.id);
      const prev = byKey.get(k);
      if (!prev || Number(rec.seq) >= Number(prev.seq)) byKey.set(k, { ...rec, base: rec.base || null });
    }
    cursor = r.cursor ?? null;
  } while (cursor);
  return { records: [...byKey.values()], seq, sheetId };
}

/* ---------------- applying the sheet's changes here ---------------- */

interface ApplyItem {
  key: string;
  tab: string;
  id: string;
  del: boolean;
  value: unknown;
  rev: string;
}

const DATA_TABLES = (db: PocketLedgerDB) => [db.accounts, db.entries, db.postings, db.categories, db.statements, db.budgets, db.goals, db.goalContributions, db.savedFilters, db.settings];

async function writeItem(db: PocketLedgerDB, it: ApplyItem): Promise<void> {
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
    case TABS.settings: {
      if (it.del) return;
      const cur = await db.settings.get('app');
      if (cur) await db.settings.put({ ...cur, ...pickSynced(it.value) });
      return;
    }
  }
}

/**
 * Apply changes from the sheet in one transaction. The whole data set is
 * checked afterwards; any new problem (an unbalanced entry, a line pointing
 * at a missing account, …) rolls everything back.
 */
async function applyRemote(db: PocketLedgerDB, items: ApplyItem[]): Promise<void> {
  if (!items.length) return;
  await db.transaction('rw', [...DATA_TABLES(db), db.syncRecords], async () => {
    const before = new Set(problemsOf(await readData(db)));
    for (const it of items) await writeItem(db, it);
    const after = await readData(db);
    const fresh = problemsOf(after).filter((p) => !before.has(p));
    if (fresh.length) throw new SyncIntegrityError(fresh);
    const local = localRecords(after);
    for (const it of items) {
      const l = local.get(it.key);
      if (it.del || !l) await db.syncRecords.delete(it.key);
      else await db.syncRecords.put({ key: it.key, tab: it.tab, id: it.id, rev: it.rev, jsonHash: l.jsonHash, cellsHash: l.cellsHash });
    }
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
  conflicts: SyncConflictRow[];
  seq: number;
}

function pushItem(l: LocalRecord | null, tab: SyncTab, id: string, base: string | null, device: string): PushItem {
  const del = !l;
  return { key: recordKey(tab, id), tab, id, base, del, local: l, rev: revisionFor(base, device, l?.jsonHash ?? '', l?.cellsHash ?? '', del) };
}

async function pushAll(db: PocketLedgerDB, conn: Connection, items: PushItem[], lastSeq: number, opts: { force?: boolean; fetchImpl?: Fetch }): Promise<PushOutcome> {
  const conflicts: SyncConflictRow[] = [];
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
      action: 'push', device: conn.deviceId, label: conn.deviceLabel, force: !!opts.force, headers,
      records: batch.map((it) => ({ tab: it.tab, id: it.id, base: it.base, rev: it.rev, del: it.del, ...(it.local ? { json: it.local.json, cells: it.local.cells } : {}) })),
    }, opts.fetchImpl);
    if (!Array.isArray(res.results) || res.results.length !== batch.length) throw new ScriptError('script', 'The sheet sent an incomplete reply. Nothing is lost; sync will try again.');
    if (Number(res.prevSeq) === seq) seq = Number(res.seq);
    await db.transaction('rw', db.syncRecords, db.syncConflicts, async () => {
      for (let k = 0; k < batch.length; k++) {
        const it = batch[k] as PushItem, r = res.results[k] as Res;
        if (r.s === 'ok' || r.s === 'same') {
          if (it.del) await db.syncRecords.delete(it.key);
          else if (it.local) await db.syncRecords.put({ key: it.key, tab: it.tab, id: it.id, rev: it.rev, jsonHash: it.local.jsonHash, cellsHash: it.local.cellsHash });
          await db.syncConflicts.delete(it.key);
          pushed++;
        } else {
          const row: SyncConflictRow = { key: it.key, tab: it.tab, id: it.id, detectedAt: nowISO(), localJson: it.local?.json ?? null, remote: { rev: String(r.rev ?? ''), del: !!r.del, device: String(r.device ?? ''), updated: String(r.updated ?? ''), json: r.del ? null : String(r.json ?? '') } };
          await db.syncConflicts.put(row);
          conflicts.push(row);
        }
      }
    });
  }
  return { pushed, conflicts, seq };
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
}

export async function syncNow(db: PocketLedgerDB, opts: SyncOptions = {}): Promise<SyncResult> {
  const conn = await getConnection(db);
  if (!conn) throw new ScriptError('script', 'Connect your Google Sheet first.');
  let st = await getSyncState(db);
  if (!st.sheetId) throw new ScriptError('script', 'Finish connecting your Google Sheet first.');
  if (st.hold?.reason === 'choose') return { pulled: 0, pushed: 0, conflicts: 0, held: st.hold };
  if (st.hold?.reason === 'restored' && !opts.confirmRestored) return { pulled: 0, pushed: 0, conflicts: 0, held: st.hold };

  const data0 = await readData(db);
  if (data0.accounts.some((a) => a.isSample)) {
    const hold: SyncHold = { reason: 'sample' };
    await patchSyncState(db, { hold });
    return { pulled: 0, pushed: 0, conflicts: 0, held: hold };
  }
  await patchSyncState(db, { lastAttemptAt: nowISO() });

  // 1. What changed in the sheet.
  let remote = await fetchChanges(conn, st.lastSeq, opts.fetchImpl);
  if (remote.sheetId !== st.sheetId || remote.seq < st.lastSeq) {
    // A different or reset sheet: read everything again (revisions decide what applies).
    remote = await fetchChanges(conn, 0, opts.fetchImpl);
  }

  // 2. Sort the sheet's changes: already have / apply here / conflict.
  const local = localRecords(data0);
  const synced = new Map((await db.syncRecords.toArray()).map((s) => [s.key, s]));
  const existing = new Map((await db.syncConflicts.toArray()).map((c) => [c.key, c]));
  const toApply: ApplyItem[] = [];
  const conflicts: SyncConflictRow[] = [];
  const rebased: SyncRecordRow[] = [];
  const dropped: string[] = [];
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
    if (!localChanged) { toApply.push({ key, tab: r.tab, id: r.id, del: r.del, value, rev: r.rev }); continue; }
    conflicts.push({ key, tab: r.tab, id: r.id, detectedAt: nowISO(), localJson: l?.json ?? null, remote: { rev: r.rev, del: r.del, device: r.device, updated: r.updated, json: r.del ? null : r.json } });
  }

  // 3. Apply here (all or nothing), and record what is now in step.
  await applyRemote(db, toApply);
  await db.transaction('rw', db.syncRecords, db.syncConflicts, async () => {
    for (const r of rebased) await db.syncRecords.put(r);
    for (const k of dropped) await db.syncRecords.delete(k);
    for (const c of conflicts) await db.syncConflicts.put(c);
  });
  st = await patchSyncState(db, { lastSeq: remote.seq, sheetId: remote.sheetId });

  // 4. Send what changed here.
  const data1 = toApply.length ? await readData(db) : data0;
  const synced1 = new Map((await db.syncRecords.toArray()).map((s) => [s.key, s]));
  const skip = new Set((await db.syncConflicts.toArray()).map((c) => c.key));
  const items = localDiff(localRecords(data1), synced1, skip, conn.deviceId);
  const deletes = items.filter((i) => i.del).length;
  if (deletes >= 10 && deletes >= synced1.size * 0.1 && !opts.confirmDeletes) {
    const hold: SyncHold = { reason: 'deletes', count: deletes };
    await patchSyncState(db, { hold });
    return { pulled: toApply.length, pushed: 0, conflicts: skip.size, held: hold };
  }
  const out = await pushAll(db, conn, items, st.lastSeq, { fetchImpl: opts.fetchImpl });
  const conflictCount = await db.syncConflicts.count();
  await patchSyncState(db, { lastSeq: out.seq, lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null });
  return { pulled: toApply.length, pushed: out.pushed, conflicts: conflictCount, held: null };
}

/** Record a failed attempt (the data here is untouched). */
export async function recordSyncFailure(db: PocketLedgerDB, e: unknown): Promise<SyncState> {
  const st = await getSyncState(db);
  const code = e instanceof ScriptError ? e.code : e instanceof SyncIntegrityError ? 'integrity' : 'error';
  const msg = e instanceof Error ? e.message : 'Sync failed.';
  return patchSyncState(db, { lastError: code === 'offline' ? null : msg, lastErrorCode: code, attempt: code === 'offline' ? st.attempt : st.attempt + 1 });
}

/* ---------------- connecting and starting over ---------------- */

export type ConnectOutcome = 'uploaded' | 'downloaded' | 'choose';

/**
 * First sync with a sheet. An empty sheet gets this device's records; a
 * device with no data of its own takes the sheet's; if both hold data you
 * choose (nothing is merged silently).
 */
export async function startSync(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<ConnectOutcome> {
  const info = await pingScript(conn, opts.fetchImpl);
  const sheetRecords = Object.entries(info.counts ?? {}).filter(([tab]) => tab !== TABS.settings && tab !== TABS.categories).reduce((n, [, v]) => n + Number(v), 0);
  const data = await readData(db);
  if (data.accounts.some((a) => a.isSample)) throw new ScriptError('script', 'Remove the sample data before connecting (Settings › Sample data), so it never reaches your sheet.');
  if (sheetRecords === 0) {
    await replaceSheet(db, conn, opts);
    return 'uploaded';
  }
  if (!hasOwnData(data)) {
    await adoptSheet(db, conn, opts);
    return 'downloaded';
  }
  await patchSyncState(db, { sheetId: info.sheetId, lastSeq: 0, hold: { reason: 'choose', sheetRecords } });
  return 'choose';
}

/**
 * Replace this device's data with the sheet's, after checking it fully
 * (the same checks as restoring a backup). A safety copy of this device's
 * data is kept first, so this can be undone.
 */
export async function adoptSheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<void> {
  const remote = await fetchChanges(conn, 0, opts.fetchImpl);
  const current = await readData(db);
  const { data, damaged } = dataFromRemote(remote.records, current.settings);
  if (damaged.length) throw new ScriptError('script', `${damaged.length} row${damaged.length === 1 ? ' is' : 's are'} damaged in the sheet (${[...new Set(damaged.map((d) => d.tab))].join(', ')}). Fix or remove ${damaged.length === 1 ? 'it' : 'them'} in the sheet, or replace the sheet with this device’s data.`);
  if (!data.categories.length) data.categories = current.categories;
  const file = await backupFileFor(data, __APP_VERSION__);
  const check = await readBackup(JSON.stringify(file));
  if (!check.ok) throw new SyncIntegrityError(check.errors);
  if (hasOwnData(current)) await saveSafetySnapshot(db, 'Before using the Google Sheet’s data');
  const local = localRecords(check.backup.data);
  const records: SyncRecordRow[] = [];
  for (const r of remote.records) {
    const l = local.get(recordKey(r.tab, r.id));
    if (!r.del && l) records.push({ key: l.key, tab: l.tab, id: l.id, rev: r.rev, jsonHash: l.jsonHash, cellsHash: l.cellsHash });
  }
  await restoreBackup(db, check.backup, { records });
  await patchSyncState(db, { sheetId: remote.sheetId, lastSeq: remote.seq, lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null });
}

/**
 * Make the sheet match this device exactly: every record here is written
 * (overwriting the sheet's version) and records only in the sheet are
 * marked removed. Used on first connection or when you choose this
 * device's data.
 */
export async function replaceSheet(db: PocketLedgerDB, conn: Connection, opts: { fetchImpl?: Fetch } = {}): Promise<void> {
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
  await patchSyncState(db, { sheetId: remote.sheetId, lastSeq: out.seq, lastSuccessAt: nowISO(), lastError: null, lastErrorCode: null, attempt: 0, hold: null });
}

/* ---------------- conflicts ---------------- */

/** Keep this device's version: it replaces the sheet's (which stays in the sheet's history). */
export async function keepLocalVersion(db: PocketLedgerDB, key: string, opts: { fetchImpl?: Fetch } = {}): Promise<void> {
  const conn = await getConnection(db);
  const c = await db.syncConflicts.get(key);
  if (!conn || !c) return;
  const local = localRecords(await readData(db)).get(key) ?? null;
  const st = await getSyncState(db);
  const item = pushItem(local, c.tab as SyncTab, c.id, c.remote.rev || null, conn.deviceId);
  const out = await pushAll(db, conn, [item], st.lastSeq, { fetchImpl: opts.fetchImpl });
  await patchSyncState(db, { lastSeq: out.seq });
  if (out.conflicts.length) throw new ScriptError('script', 'The sheet changed again. Look at the newest version and choose again.');
}

/** Use the sheet's version here (checked like any change from the sheet). */
export async function takeRemoteVersion(db: PocketLedgerDB, key: string): Promise<void> {
  const c = await db.syncConflicts.get(key);
  if (!c) return;
  if (c.remote.damaged) throw new ScriptError('script', 'The sheet’s version is damaged, so it can’t be used. Keep this device’s version instead.');
  const r: RemoteRecord = { tab: c.tab, id: c.id, rev: c.remote.rev, base: null, device: c.remote.device, del: c.remote.del, updated: c.remote.updated, seq: 0, json: c.remote.json ?? '' };
  const value = parseRemote(r);
  if (!r.del && value === null) throw new ScriptError('script', 'The sheet’s version is damaged, so it can’t be used.');
  await applyRemote(db, [{ key, tab: c.tab, id: c.id, del: c.remote.del, value, rev: c.remote.rev }]);
  await db.syncConflicts.delete(key);
}

/** Forget the connection on this device. Nothing in the sheet or here is deleted. */
export async function disconnect(db: PocketLedgerDB): Promise<void> {
  await db.transaction('rw', db.meta, db.syncRecords, db.syncConflicts, async () => {
    await db.meta.bulkDelete(['google:connection', STATE_KEY]);
    await db.syncRecords.clear();
    await db.syncConflicts.clear();
  });
}

/** After restoring a backup here, hold automatic sync until you decide what the sheet should get. */
export async function holdAfterRestore(db: PocketLedgerDB): Promise<void> {
  if (await getConnection(db)) await patchSyncState(db, { hold: { reason: 'restored' } });
}
