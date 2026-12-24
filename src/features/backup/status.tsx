import { useLiveQuery } from 'dexie-react-hooks';
import { getMeta } from '@/data/repo';
import { Cloud, CloudOff, HardDriveUpload, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { useFmt } from '@/app/ledger';
import { useSync, type BackupStatus, type SyncStatus } from '@/app/sync';
import { useUI } from '@/app/ui';
import { StatusBadge } from '@/components/ui';
import { getDb } from '@/data/db';
import { nextBackupAt } from '@/data/driveBackup';
import { startSync } from '@/data/sync';

export const SYNC_LABEL: Record<SyncStatus, { text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  off: { text: 'Not connected', tone: 'neutral' },
  setup: { text: 'Setup not finished', tone: 'warn' },
  secret: { text: 'Needs your secret', tone: 'warn' },
  paused: { text: 'Paused', tone: 'neutral' },
  synced: { text: 'Synced', tone: 'good' },
  pending: { text: 'Changes pending', tone: 'neutral' },
  syncing: { text: 'Syncing…', tone: 'neutral' },
  waiting: { text: 'Waiting for connection', tone: 'warn' },
  failed: { text: 'Sync failed', tone: 'bad' },
  conflict: { text: 'Conflict detected', tone: 'warn' },
  attention: { text: 'Needs your decision', tone: 'warn' },
};

export const BACKUP_LABEL: Record<BackupStatus, { text: string; tone: 'good' | 'warn' | 'bad' | 'neutral' }> = {
  off: { text: 'Off', tone: 'neutral' },
  completed: { text: 'Backup completed', tone: 'good' },
  due: { text: 'Backup due', tone: 'warn' },
  running: { text: 'Backing up…', tone: 'neutral' },
  waiting: { text: 'Waiting for connection', tone: 'warn' },
  failed: { text: 'Backup failed', tone: 'bad' },
};

/** The newest copy of your data anywhere: a file you saved, a Drive backup or a sheet sync. */
export function useLastCopy(): { at: string; what: string } | null {
  const cloud = useSync();
  const last = useLiveQuery(async () => {
    const db = getDb();
    const [a, b, c, d] = await Promise.all([getMeta<string>(db, 'lastBackup:json'), getMeta<string>(db, 'lastBackup:json-encrypted'), getMeta<string>(db, 'lastBackup:google-drive'), getMeta<string>(db, 'lastBackup:dropbox')]);
    return [a, b, c, d].filter(Boolean).sort().pop() ?? null;
  }, []);
  return [
    last ? { at: last, what: 'Backup' } : null,
    cloud.drive?.lastSuccessAt ? { at: cloud.drive.lastSuccessAt, what: 'Drive backup' } : null,
    cloud.sync?.lastSuccessAt ? { at: cloud.sync.lastSuccessAt, what: 'Synced' } : null,
  ].filter((x): x is { at: string; what: string } => !!x).sort((x, y) => x.at.localeCompare(y.at)).pop() ?? null;
}

/** Sheet sync and Drive backup at a glance, with the two manual buttons. */
export function SyncStatusPanel({ showLink = false }: { showLink?: boolean }) {
  const s = useSync();
  const fmt = useFmt();
  const { toast } = useUI();
  const sl = SYNC_LABEL[s.syncStatus], bl = BACKUP_LABEL[s.backupStatus];
  const next = s.drive ? nextBackupAt(s.drive) : null;

  const sync = async () => {
    try {
      const r = await s.syncNow();
      if (r.held) toast('Sync is paused: see Backup & sync.', { tone: 'error' });
      else toast(r.conflicts ? `Synced. ${r.conflicts} record${r.conflicts === 1 ? '' : 's'} need your choice.` : 'Synced');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sync failed. Your data here is safe.', { tone: 'error' });
    }
  };
  const finish = async () => {
    if (!s.connection) return;
    try {
      const outcome = await startSync(getDb(), s.connection);
      toast(outcome === 'uploaded' ? 'Connected. Your records are now in the sheet.' : outcome === 'resumed' ? 'Connected again. Sync continues.' : outcome === 'confirm-download' ? 'Connected. Review the sheet’s data before downloading it.' : 'Connected. Choose which data to keep.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t finish connecting. Your data here is safe.', { tone: 'error' });
    }
  };
  const backup = async () => {
    try {
      await s.backupNow();
      toast('Backup saved to Google Drive');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Backup failed. Your data here is safe.', { tone: 'error' });
    }
  };

  if (!s.connection) {
    return (
      <div className="flex gap-3">
        <CloudOff className="mt-0.5 size-5 flex-none text-ink2" aria-hidden />
        <div className="flex-1">
          <p className="text-sm">Automatic Google Sheets sync and Drive backups are off.</p>
          {showLink && <Link to="/backup" className="btn mt-3">Set up Backup & sync</Link>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="row">
          <span className="flex items-center gap-2 font-medium"><Cloud className="size-4 text-ink2" aria-hidden />Google Sheet</span>
          <StatusBadge tone={sl.tone}>{sl.text}</StatusBadge>
        </div>
        <p className="muted mt-1 text-[13px]">
          {s.sync?.lastSuccessAt ? `Last synced ${fmt.time(s.sync.lastSuccessAt)}` : 'Not synced yet'}
          {s.sync?.sheetId ? ` · cloud revision ${s.sync.lastSeq}` : ''}
          {s.pending > 0 && ` · ${s.pending} change${s.pending === 1 ? '' : 's'} waiting`}
          {s.conflicts.length > 0 && ` · ${s.conflicts.length} conflict${s.conflicts.length === 1 ? '' : 's'}`}
        </p>
        {s.syncStatus === 'failed' && s.sync?.lastError && <p role="alert" className="mt-1 text-[13px] text-bad">{s.sync.lastError} The sheet is out of date until this works; your data here is safe.</p>}
        {s.syncStatus === 'waiting' && <p className="muted mt-1 text-[13px]">Your changes are saved here. {s.online ? 'Google hasn’t confirmed sync. Finish Wi-Fi sign-in or try cellular.' : 'You’re offline.'} PocketLedger will retry while open.</p>}
        {s.syncStatus === 'paused' && <p className="muted mt-1 text-[13px]">Sync is paused on this device. Everything still saves here; daily Drive backups continue.</p>}
        {s.syncStatus === 'secret' && <p className="mt-1 text-[13px] text-warn">Enter your secret on this device (Backup & sync) to continue syncing. Your data here is safe.</p>}
        {s.syncStatus === 'conflict' && <p className="mt-1 text-[13px] text-warn">A record changed on two devices. Both versions are kept: choose one in Backup & sync.</p>}
        {s.syncStatus === 'setup' ? (
          <>
            <p className="muted mt-1 text-[13px]">The first sync with your sheet didn’t finish (nothing here was changed).</p>
            <button type="button" className="btn btn-primary mt-2" onClick={() => void finish()}>Finish connecting</button>
          </>
        ) : (
          <button type="button" className="btn mt-2" disabled={s.syncing || s.syncStatus === 'off' || s.syncStatus === 'paused' || s.syncStatus === 'secret'} onClick={() => void sync()}>
            <RefreshCw className={`size-4 ${s.syncing ? 'animate-spin' : ''}`} aria-hidden />{s.syncStatus === 'failed' ? 'Retry sync' : 'Sync now'}
          </button>
        )}
      </div>
      <div className="border-t border-line pt-3">
        <div className="row">
          <span className="flex items-center gap-2 font-medium"><HardDriveUpload className="size-4 text-ink2" aria-hidden />Drive backup</span>
          <StatusBadge tone={bl.tone}>{bl.text}</StatusBadge>
        </div>
        {s.backupStatus === 'off' ? (
          <p className="muted mt-1 text-[13px]">Turn on encrypted daily backups in Backup & sync.</p>
        ) : (
          <>
            <p className="muted mt-1 text-[13px]">
              {s.drive?.lastSuccessAt ? `Last backup ${fmt.time(s.drive.lastSuccessAt)}` : 'No backup yet'}
              {next && ` · next due ${s.backupStatus === 'due' ? 'now' : fmt.time(next)}`}
            </p>
            {s.backupStatus === 'waiting' && <p className="muted mt-1 text-[13px]">Drive hasn’t confirmed this backup. Check Wi-Fi sign-in or try cellular. Due backups retry while the app is open.</p>}
            {s.backupStatus === 'failed' && s.drive?.lastError && <p role="alert" className="mt-1 text-[13px] text-bad">{s.drive.lastError}</p>}
            <button type="button" className="btn mt-2" disabled={s.backingUp} onClick={() => void backup()}>
              <HardDriveUpload className="size-4" aria-hidden />{s.backingUp ? 'Backing up…' : 'Back up now'}
            </button>
          </>
        )}
      </div>
      {showLink && <Link to="/backup" className="btn btn-ghost justify-start">Open Backup & sync</Link>}
    </div>
  );
}
