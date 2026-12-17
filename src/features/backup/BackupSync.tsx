import { SetupGuideCard } from './SetupGuide';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { AlertTriangle, History, ShieldCheck, Upload } from 'lucide-react';
import { useFmt } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, Field, Page, SectionTitle, StatusBadge } from '@/components/ui';
import { getDb, requestPersistentStorage } from '@/data/db';
import { readBackup, type BackupFile } from '@/data/backup';
import { getSafetySnapshot, undoFromSafetySnapshot } from '@/data/safety';
import { holdAfterRestore } from '@/data/sync';
import { FileBackupCard, useRun } from './FileBackupCard';
import { ConflictsCard, ConnectionCard, DriveBackupsCard, DriveCard, HoldCard, SecretCard } from './GoogleSetup';
import { RecoveryCard, ShowMore, SyncHistoryCard } from './SyncLog';
import { useRestore } from './restore';
import { SyncStatusPanel } from './status';

const DEST: Record<string, string> = { 'json-encrypted': 'Encrypted file', json: 'File', 'google-sheets': 'Google Sheets', 'google-drive': 'Google Drive' };

/** The full Backup & Sync screen (loaded on demand). */
export default function BackupSync() {
  return (
    <Page title="Backup & Sync" back="/more">
      <Card title="Status"><SyncStatusPanel /></Card>
      <SecretCard />
      <HoldCard />
      <ConflictsCard />
      <SectionTitle title="Where it goes" />
      <ConnectionCard />
      <DriveCard />
      <DriveBackupsCard />
      <SectionTitle title="Copies you can take" />
      <FileBackupCard />
      <FileRestoreCard />
      <SafetyCopyCard />
      <RecoveryCard />
      <SectionTitle title="Checks" />
      <WhereCard />
      <SyncHistoryCard />
      <HistoryCard />
      <SectionTitle title="Help" />
      <SetupGuideCard />
      <p className="muted px-1 text-[13px]">Every change is saved on this device first. Backups and the Google Sheet are copies, so you can always get your records back.</p>
    </Page>
  );
}

function FileRestoreCard() {
  const fmt = useFmt();
  const restore = useRestore();
  const { busy, run } = useRun();
  const [pending, setPending] = useState<{ text: string; needsPassword: boolean; error?: string; backup?: BackupFile; counts?: Record<string, number>; encrypted?: boolean } | null>(null);
  const [importPw, setImportPw] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const check = async (text: string, password?: string) => {
    const r = await readBackup(text, password);
    if (r.ok) setPending({ text, needsPassword: false, backup: r.backup, counts: r.counts, encrypted: r.encrypted });
    else if (r.reason === 'needs_password') setPending({ text, needsPassword: true });
    else setPending({ text, needsPassword: r.reason === 'wrong_password', error: r.errors.join(' ') });
  };
  const onFile = (f: File | undefined) => run('read', async () => {
    if (!f) return;
    setImportPw('');
    await check(await f.text());
    if (fileRef.current) fileRef.current.value = '';
  });

  return (
    <Card title="Restore from a file">
      <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" id="restore-file" onChange={(e) => void onFile(e.target.files?.[0])} />
      <label htmlFor="restore-file" className="btn cursor-pointer justify-start"><Upload className="size-4" aria-hidden />Choose a backup file</label>
      {pending && (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-line p-3">
          {pending.needsPassword && (
            <>
              <Field label="Backup password" htmlFor="ipw" error={pending.error}><input id="ipw" type="password" className="input" autoComplete="current-password" value={importPw} onChange={(e) => setImportPw(e.target.value)} /></Field>
              <button type="button" className="btn btn-primary" disabled={busy === 'read'} onClick={() => void run('read', () => check(pending.text, importPw))}>Unlock</button>
            </>
          )}
          {!pending.needsPassword && pending.error && <p role="alert" className="flex gap-2 text-sm text-bad"><AlertTriangle className="size-4 flex-none" aria-hidden />{pending.error} Nothing was changed.</p>}
          {pending.backup && (
            <>
              <p className="text-sm"><strong>Valid backup</strong>{pending.encrypted ? ' (password-protected)' : ''} from {fmt.time(pending.backup.exportedAt)}, app version {pending.backup.appVersion}.</p>
              <p className="muted tnum text-sm">{pending.counts?.accounts} accounts · {pending.counts?.transactions} transactions · {pending.counts?.statements} statements · {pending.counts?.categories} categories</p>
              <button type="button" className="btn btn-danger" disabled={!!busy} onClick={() => void run('restore', async () => {
                if (pending.backup && (await restore(pending.backup, pending.counts ?? {}, 'Before restoring a backup file'))) setPending(null);
              })}>Replace this device’s data with the backup</button>
            </>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => setPending(null)}>Cancel</button>
        </div>
      )}
      <p className="muted mt-3 text-[13px]">Each file is checked completely first: format, schema version, checksum, links between records and the double-entry books. Restoring replaces all data here; nothing is merged.</p>
    </Card>
  );
}

function SafetyCopyCard() {
  const fmt = useFmt();
  const { confirm, toast } = useUI();
  const { busy, run } = useRun();
  const snap = useLiveQuery(() => getSafetySnapshot(getDb()), []);
  if (!snap) return null;
  const undo = () => run('undo', async () => {
    const ok = await confirm({ title: 'Put the safety copy back?', message: `This replaces the data here with the copy saved ${fmt.time(snap.at)} (${snap.counts.accounts ?? 0} accounts, ${snap.counts.transactions ?? 0} transactions). The current data becomes the new safety copy.`, confirmLabel: 'Undo', danger: true, requireText: 'UNDO' });
    if (!ok) return;
    await undoFromSafetySnapshot(getDb());
    await holdAfterRestore(getDb());
    toast('Safety copy restored');
  });
  return (
    <Card title="Safety copy">
      <div className="flex gap-3">
        <ShieldCheck className="mt-0.5 size-5 flex-none text-good" aria-hidden />
        <div className="flex-1 text-sm">
          <p>{snap.reason} · {fmt.time(snap.at)}</p>
          <p className="muted text-[13px]">{snap.counts.accounts ?? 0} accounts · {snap.counts.transactions ?? 0} transactions, kept on this device.</p>
          <button type="button" className="btn mt-2" disabled={!!busy} onClick={() => void undo()}>Undo the last restore</button>
        </div>
      </div>
    </Card>
  );
}

function WhereCard() {
  const [persist, setPersist] = useState<string | null>(null);
  return (
    <Card title="Where your data is">
      <p className="muted text-sm">Your records live in this browser’s database on this device, and every change is saved here first, even offline. The Google Sheet (if connected) is a readable copy; Drive holds encrypted daily backups. Browsers can clear website storage, so keep at least one of these on.</p>
      <button type="button" className="btn mt-3" onClick={async () => setPersist(await requestPersistentStorage())}>Ask the browser to keep data</button>
      {persist && <p className="muted mt-2 text-[13px]">{persist === 'granted' ? 'The browser agreed to keep this data unless you remove it.' : persist === 'denied' ? 'The browser didn’t grant persistent storage. Keep backups on.' : 'This browser doesn’t support persistent storage requests.'}</p>}
    </Card>
  );
}

function HistoryCard() {
  const fmt = useFmt();
  const [all, setAll] = useState(false);
  const rows = useLiveQuery(() => getDb().backupLog.orderBy('createdAt').reverse().toArray(), []);
  if (!rows?.length) return null;
  const log = all ? rows : rows.slice(0, 2);
  return (
    <Card title="Backup history">
      <ul className="flex flex-col divide-y divide-line text-sm">
        {log.map((r) => (
          <li key={r.id} className="flex flex-col py-2">
            <div className="row">
              <span className="flex items-center gap-2"><History className="size-4 text-ink2" aria-hidden />{DEST[r.destination] ?? r.destination}</span>
              {r.status === 'success' ? <StatusBadge tone="good">Done</StatusBadge> : <StatusBadge tone="bad">Failed</StatusBadge>}
            </div>
            <span className="muted text-[13px]">{fmt.time(r.createdAt)}{r.errorMessage ? ` · ${r.errorMessage}` : ''}</span>
          </li>
        ))}
      </ul>
      <ShowMore hidden={rows.length - log.length} all={all} onToggle={() => setAll((v) => !v)} />
      <p className="muted mt-2 text-[13px]">The last 7 days, kept on this device only. Google Drive keeps its own backups longer: see Backups in Google Drive.</p>
    </Card>
  );
}
