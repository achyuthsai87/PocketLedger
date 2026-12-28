import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getDb, type SyncConflictRow } from '@/data/db';
import { connectionIssue, getConnection, isOffline, ScriptError, type Connection } from '@/data/google';
import { backupDue, nextBackupAt, driveBackupNow, getBackupKey, getDriveState, type DriveBackupResult, type DriveState } from '@/data/driveBackup';
import { getSyncState, pendingCount, recordSyncFailure, syncNow as runSync, type SyncOptions, type SyncResult, type SyncState } from '@/data/sync';
import { flushReceipts, queuePrefix } from '@/data/receiptDrive';
import { useLedger } from './ledger';

/**
 * Runs Google Sheets sync and the daily Drive backup while the app is open.
 * iPhone gives web apps no background time, so nothing runs while the app
 * is closed; an interrupted run is safe and simply continues next time.
 */

const DEBOUNCE_MS = 12_000;
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000];
const backoff = (attempt: number) => BACKOFF_MS[Math.min(Math.max(attempt, 1), BACKOFF_MS.length) - 1] as number;

export type SyncStatus = 'off' | 'setup' | 'secret' | 'paused' | 'synced' | 'pending' | 'syncing' | 'waiting' | 'failed' | 'conflict' | 'attention';
export type BackupStatus = 'off' | 'completed' | 'due' | 'running' | 'waiting' | 'failed';

export interface SyncCtx {
  receiptError?: string;
  ready: boolean;
  connection: Connection | null;
  sync: SyncState | null;
  drive: DriveState | null;
  hasBackupKey: boolean;
  conflicts: SyncConflictRow[];
  pending: number;
  online: boolean;
  syncing: boolean;
  backingUp: boolean;
  syncStatus: SyncStatus;
  backupStatus: BackupStatus;
  /** Run a sync now; errors are thrown to the caller (and recorded). */
  syncNow: (opts?: Omit<SyncOptions, 'fetchImpl'>) => Promise<SyncResult>;
  /** Make a Drive backup now; errors are thrown to the caller (and recorded). */
  backupNow: () => Promise<DriveBackupResult>;
}

const Ctx = createContext<SyncCtx | null>(null);

export function useSync(): SyncCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSync outside SyncProvider');
  return v;
}

/** The same as useSync, or null where no SyncProvider is mounted (screens rendered on their own in tests). */
export function useSyncIfAvailable(): SyncCtx | null {
  return useContext(Ctx);
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => !isOffline());
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function SyncProvider({ children }: { children: ReactNode }) {
  const L = useLedger();
  const db = getDb();
  const online = useOnline();
  const info = useLiveQuery(async () => {
    const [connection, sync, drive, key, conflicts] = await Promise.all([getConnection(db), getSyncState(db), getDriveState(db), getBackupKey(db), db.syncConflicts.toArray()]);
    return { connection, sync, drive, hasBackupKey: !!key, conflicts };
  }, []);
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  // One run at a time; a request during a run is remembered and runs once after it.
  const running = useRef<Promise<unknown> | null>(null);
  const again = useRef(false);
  const queuedChange = useRef(false);
  const deferred = useRef(false);
  const timer = useRef<number | null>(null);
  const backupRunning = useRef(false);
  const today = useRef(L.today);
  useEffect(() => { today.current = L.today; }, [L.today]);
  /** The latest doSync, for timers set from inside it. */
  const syncRef = useRef<() => Promise<unknown>>(async () => undefined);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    queuedChange.current = false;
  };

  // Browsers may suspend a hidden app. Leave retries for the next foreground.
  const runScheduled = useCallback(() => {
    if (document.visibilityState !== 'visible' || isOffline()) {
      deferred.current = true;
      return;
    }
    void syncRef.current().catch(() => undefined);
  }, []);

  const doSync = useCallback(async (opts: Omit<SyncOptions, 'fetchImpl'> = {}, manual = false): Promise<SyncResult> => {
    if (running.current) {
      if (!manual) {
        again.current = true;
        return { pulled: 0, pushed: 0, conflicts: 0, held: null };
      }
      await running.current.catch(() => undefined);
    }
    clearTimer();
    deferred.current = false;
    setSyncing(true);
    let succeeded = false;
    const p = (async () => {
      try {
        const result = await runSync(db, opts);
        succeeded = !result.held && !result.paused;
        return result;
      } catch (e) {
        const st = await recordSyncFailure(db, e);
        const offline = e instanceof ScriptError && e.code === 'offline';
        const permanent = e instanceof ScriptError && !e.transient;
        // Retry later with growing gaps; offline waits for the connection instead.
        if (!offline && !permanent) timer.current = window.setTimeout(runScheduled, backoff(st.attempt));
        throw e;
      } finally {
        setPending(await pendingCount(db).catch(() => 0));
      }
    })();
    running.current = p;
    try {
      return await p;
    } finally {
      running.current = null;
      setSyncing(false);
      // Something changed during the run: go again, but only if it still needs sending.
      if (!succeeded) again.current = false;
      if (again.current) {
        again.current = false;
        if ((await pendingCount(db).catch(() => 0)) > 0) {
          clearTimer();
          timer.current = window.setTimeout(runScheduled, 1_000);
        }
      }
    }
  }, [db, runScheduled]);
  useEffect(() => { syncRef.current = () => doSync(); }, [doSync]);

  const doBackup = useCallback(async (): Promise<DriveBackupResult> => {
    const conn = await getConnection(db);
    if (!conn) throw new Error('Connect your Google Sheet first.');
    if (backupRunning.current) throw new Error('A backup is already running.');
    backupRunning.current = true;
    setBackingUp(true);
    try {
      return await driveBackupNow(db, conn, { today: today.current });
    } finally {
      backupRunning.current = false;
      setBackingUp(false);
    }
  }, [db]);

  const conn = info?.connection ?? null;
  const st = info?.sync ?? null;
  const drive = info?.drive ?? null;
  const connected = !!conn;
  // Automatic sync: connected with a key, set up, not paused and not waiting for a decision.
  // (After the script refused this device's key, it waits for the secret instead of retrying.)
  const autoOn = !!conn?.key && !!st?.sheetId && !st.hold && !st.paused && st.lastErrorCode !== 'unauthorized';

  // Keep receipt retries independent so a full Drive cannot block Sheets.
  const [receiptError, setReceiptError] = useState('');
  const receipts = useLiveQuery(() => db.meta.where('key').startsWith(queuePrefix).count(), [db]);
  useEffect(() => {
    if (!autoOn || !online || !drive?.enabled || !receipts) return;
    let stopped = false;
    let attempt = 0;
    let timerId: number;
    const retry = async () => {
      if (document.visibilityState === 'visible') {
        try {
          await flushReceipts(db);
          if (!stopped) setReceiptError('');
        } catch (error) {
          if (!stopped) setReceiptError(error instanceof Error ? error.message : 'Receipt upload failed.');
        }
      }
      if (!stopped) timerId = window.setTimeout(retry, backoff(++attempt));
    };
    timerId = window.setTimeout(retry, 2000);
    return () => { stopped = true; window.clearTimeout(timerId); };
  }, [db, autoOn, online, drive?.enabled, receipts]);

  // Count what is waiting whenever the data changes, and sync ~12 s after the last change.
  useEffect(() => {
    if (!autoOn || !online) clearTimer();
    if (!connected) return;
    let live = true;
    void pendingCount(db).then((n) => {
      if (!live) return;
      setPending(n);
      if (n > 0 && autoOn && online) {
        // A change made while a sync is running gets its own run right after.
        if (running.current) again.current = true;
        else {
          clearTimer();
          queuedChange.current = true;
          timer.current = window.setTimeout(runScheduled, DEBOUNCE_MS);
        }
      }
    }).catch(() => undefined);
    return () => { live = false; };
  }, [db, connected, autoOn, online, runScheduled, L.state, L.plans, L.savedFilters, L.recurring, L.holdings, L.settings]);

  // Drive has its own schedule even when Sheets is paused. Use scalar dependencies
  // so unrelated live-query updates cannot keep postponing a due backup.
  const driveReady = !!conn?.key && !!info?.hasBackupKey && drive?.enabled &&
    drive.retryable !== false && st?.lastErrorCode !== 'unauthorized';
  const dueAt = drive?.lastSuccessAt ? nextBackupAt(drive) : null;
  const attempted = drive?.lastAttemptAt;
  const attempt = drive?.attempt ?? 0;
  useEffect(() => {
    if (!driveReady || !online || backingUp) return;
    let timerId: number;
    const schedule = () => {
      window.clearTimeout(timerId);
      if (document.visibilityState !== 'visible' || isOffline()) return;
      const retryAt = attempted && attempt ? Date.parse(attempted) + backoff(attempt) : 0;
      const target = Math.max(retryAt, dueAt ? Date.parse(dueAt) : 0);
      timerId = window.setTimeout(() => {
        if (document.visibilityState === 'visible' && !isOffline() && !backupRunning.current) {
          void doBackup().catch(() => undefined);
        }
      }, Math.max(2000, target - Date.now()));
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [driveReady, online, backingUp, dueAt, attempted, attempt, doBackup]);

  // Catch up on opening, foregrounding, or regaining connectivity.
  const lastKick = useRef(0);
  useEffect(() => {
    if (!connected) return;
    const kick = () => {
      if (document.visibilityState !== 'visible' || isOffline()) return;
      const now = Date.now();
      if (!deferred.current && now - lastKick.current < 30_000) return;
      lastKick.current = now;
      if (autoOn) void doSync().catch(() => undefined);
    };
    const visibility = () => {
      if (document.visibilityState === 'visible') return kick();
      // Only accelerate the ordinary debounce, never a failure backoff or a backup.
      if (autoOn && queuedChange.current && !isOffline() && !running.current) {
        void doSync().catch(() => undefined);
      }
    };
    const reconnect = () => {
      deferred.current = true;
      kick();
    };
    const t = window.setTimeout(kick, 2_000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', reconnect);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', reconnect);
    };
  }, [connected, autoOn, doSync]);

  useEffect(() => () => clearTimer(), []);

  const conflicts = useMemo(() => info?.conflicts ?? [], [info?.conflicts]);
  const syncStatus: SyncStatus = !conn ? 'off'
    : !conn.key || st?.lastErrorCode === 'unauthorized' ? 'secret'
    : !st?.sheetId && !st?.hold ? 'setup'
    : syncing ? 'syncing'
    : st?.hold ? 'attention'
    : conflicts.length ? 'conflict'
    : st?.paused ? 'paused'
    : connectionIssue(st?.lastErrorCode) ? 'waiting'
    : !online && pending ? 'waiting'
    : st?.lastError ? 'failed'
    : pending ? 'pending'
    : 'synced';
  const backupStatus: BackupStatus = !drive?.enabled || !info?.hasBackupKey ? 'off'
    : backingUp ? 'running'
    : connectionIssue(drive.lastErrorCode) && backupDue(drive) ? 'waiting'
    : drive.lastError && drive.attempt > 0 ? 'failed'
    : backupDue(drive) ? 'due'
    : 'completed';

  const value: SyncCtx = {
    receiptError, ready: !!info, connection: conn, sync: st, drive, hasBackupKey: !!info?.hasBackupKey, conflicts, pending: conn ? pending : 0, online, syncing, backingUp,
    syncStatus, backupStatus, syncNow: (o) => doSync({ ...o, manual: true }, true), backupNow: doBackup,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
