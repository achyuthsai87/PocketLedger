import { MissingReceipt } from './ReceiptRecovery';
import { DriveReceipt } from '../transactions/DriveReceipt';
import { queuePrefix, auditReceipts, flushReceipts } from '@/data/receiptDrive';
import { ImportCard } from './ImportCard';
import { dropboxKey } from '@/app/dropboxAuth';
import { DropboxCard } from './DropboxCard';
import driveConfig from '@/app/drive-config.json';
import { DirectDriveCard } from './DirectDriveCard';
import { SetupGuideCard } from './SetupGuide';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, BookCheck, CircleCheck, CircleHelp, CloudOff, Download, History, Lock, RotateCcw, Sheet, ShieldCheck, Upload } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { checkBooks } from '@/domain/journal';
import { useUI } from '@/app/ui';
import { Card, Field, ListLink, Page, SectionTitle, StatusBadge } from '@/components/ui';
import { getDb, requestPersistentStorage } from '@/data/db';
import { readBackup, type BackupFile } from '@/data/backup';
import { getSafetySnapshot, rehearseRestore, undoFromSafetySnapshot } from '@/data/safety';
import { FileBackupCard, useRun } from './FileBackupCard';
import { ConflictsCard, ConnectionCard, DriveBackupsCard, DriveCard, HoldCard, SecretCard } from './GoogleSetup';
import { RecoveryCard, ShowMore, SyncHistoryCard } from './SyncLog';
import { useRestore } from './restore';
import { BACKUP_LABEL, SYNC_LABEL, SyncStatusPanel, useLastCopy } from './status';

const driveClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || driveConfig.clientId;
const DEST: Record<string, string> = { 'json-encrypted': 'Encrypted file', json: 'File', 'google-sheets': 'Google Sheets', 'google-drive': 'Google Drive', dropbox: 'Dropbox' };

type SectionId = 'google' | 'export' | 'restore' | 'history' | 'help';
const SECTION_TITLE: Record<SectionId, string> = {
  google: 'Google Sheets & Drive', export: 'Export', restore: 'Restore from a backup', history: 'History', help: 'How backup and sync work',
};

/** The full Backup & sync screen (loaded on demand): a status, then rows that open each part (`?section=`). */
export default function BackupSync() {
  const [search] = useSearchParams();
  const section = search.get('section') as SectionId | null;
  if (section && section in SECTION_TITLE) {
    return (
      <Page title={SECTION_TITLE[section]} back="/backup">
        {section === 'google' && <GoogleSection />}
        {section === 'export' && <FileBackupCard />}
        {section === 'restore' && <><FileRestoreCard /><ImportCard /><SafetyCopyCard /><RecoveryCard /></>}
        {section === 'history' && <><WhereCard /><SyncHistoryCard /><HistoryCard /></>}
        {section === 'help' && <SetupGuideCard />}
      </Page>
    );
  }
  return <BackupIndex />;
}

/** Connecting and running sync and Drive backups; the status and anything that needs you stay in view here too. */
function GoogleSection() {
  const s = useSync();
  return (
    <>
      {s.connection && <Card title="Status"><SyncStatusPanel /></Card>}
      {s.connection && <ReceiptAudit />}
      <SecretCard />
      <HoldCard />
      <ConflictsCard />
      <ConnectionCard />
      <DriveCard />
      <DriveBackupsCard />
    </>
  );
}

function BackupIndex() {
  const queued = useLiveQuery(() => getDb().meta.where('key').startsWith(queuePrefix).count(), []);
  const s = useSync();
  const fmt = useFmt();
  const L = useLedger();
  const newest = useLastCopy();
  const problem = !!s.connection && ['failed', 'secret', 'setup', 'conflict', 'attention'].includes(s.syncStatus);
  const books = useMemo(() => checkBooks(L.fullState), [L.fullState]);
  const tone = problem || queued || s.pending ? 'warn' : newest ? 'good' : 'neutral';
  const row = (id: SectionId, icon: ReactNode, sub: ReactNode) =>
    <ListLink to={`/backup?section=${id}`} icon={icon} label={SECTION_TITLE[id]} sub={sub} />;
  return (
    <Page title="Backup & sync" back="/more">
      <section className="card" aria-label="Status">
      {!!queued && s.receiptError && <p role="alert">{s.receiptError}</p>}
      {!!queued && <p role="status">Pending receipt uploads on this device – {queued}. Keep app data and open PocketLedger online with sync and Drive enabled until uploads finish.</p>}
        <div className="flex items-center gap-4">
          <span className={`grid size-14 flex-none place-items-center rounded-full ${tone === 'good' ? 'bg-good-t text-good' : tone === 'warn' ? 'bg-warn-t text-warn' : 'bg-chip text-ink2'}`}>
            {tone === 'good' ? <CircleCheck className="size-7" aria-hidden /> : tone === 'warn' ? <AlertTriangle className="size-7" aria-hidden /> : <CloudOff className="size-7" aria-hidden />}
          </span>
          <div className="min-w-0">
            <h2 className="text-[20px] font-semibold leading-tight">{problem ? 'Sync needs you' : queued || s.pending ? 'Changes pending' : newest ? 'Last backup recorded' : 'Only on this device'}</h2>
            <p className="muted mt-0.5 text-[15px]">{newest ? `Last copy ${fmt.time(newest.at)} · ${newest.what}` : 'No backup or sync recorded on this device yet.'}</p>
          </div>
        </div>
        {s.connection && <div className="mt-4 border-t border-line pt-3"><SyncStatusPanel /></div>}
      </section>
      {!newest && <Card>
        <p className="mb-2 text-sm">Encrypted exports include local attachments and links to Drive receipts. Keep the password separately.</p>
        <ListLink to="/backup?section=export" icon={<Download className="size-5" aria-hidden />} label="Make your first backup" sub="No cloud setup required" />
      </Card>}
      <SecretCard />
      <HoldCard />
      <ConflictsCard />
      <SafetyCopyCard />
      {driveClientId && <DirectDriveCard clientId={driveClientId} />}
      {dropboxKey && <DropboxCard />}
      <SectionTitle title={driveClientId || dropboxKey ? 'Advanced setup' : 'Where it goes'} />
      <Card>
        {row('google', <Sheet className="size-5" aria-hidden />, s.connection ? `${SYNC_LABEL[s.syncStatus].text} · Drive: ${BACKUP_LABEL[s.backupStatus].text}` : 'A sheet you can read, plus encrypted daily backups')}
      </Card>
      <SectionTitle title="Copies you can take" />
      <Card>
        {row('export', <Download className="size-5" aria-hidden />, 'A backup file, a CSV or a PDF statement')}
        {row('restore', <RotateCcw className="size-5" aria-hidden />, 'Restore PocketLedger or import from another app')}
      </Card>
      <SectionTitle title="Checks" />
      <Card>
        <ListLink to="/books" icon={<BookCheck className="size-5" aria-hidden />} label="Books check" sub={books.ok ? 'Account totals match' : 'Something doesn’t add up'} />
        {row('history', <History className="size-5" aria-hidden />, 'Syncs and backups from the last 7 days')}
        {row('help', <CircleHelp className="size-5" aria-hidden />, 'Step-by-step setup, with the script')}
      </Card>
      <p className="muted flex gap-2 px-1 text-[15px]"><Lock className="mt-0.5 size-4 flex-none" aria-hidden />Every change is saved on this device first. Password-protected backups are encrypted. Synced Google Sheet rows are readable by anyone with access to the sheet.</p>
    </Page>
  );
}

function FileRestoreCard() {
  const { toast } = useUI();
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
    setPending(null);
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
              <button type="button" className="btn" disabled={!!busy} onClick={() => void run('rehearse', async () => {
                if (!pending.backup) return;
                await rehearseRestore(pending.backup);
                toast('Test restore passed. Your records are unchanged.');
              })}>{busy === 'rehearse' ? 'Testing restore…' : 'Test restore without replacing data'}</button>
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
  const [usage, setUsage] = useState('');
  useEffect(() => {
    let active = true;
    if (navigator.storage?.estimate) void navigator.storage.estimate().then(({ usage, quota }) => {
      if (!active || usage === undefined || !quota) return;
      const mb = (n: number) => (n / 1048576).toFixed(1);
      setUsage(mb(usage) + ' MB used of ' + mb(quota) + ' MB estimated browser quota.' +
        (usage >= quota * 0.8 ? ' Space is running low. Verify a backup before clearing anything.' : ''));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const [persist, setPersist] = useState<string | null>(null);
  return (
    <Card title="Where your data is">
      <p className="muted text-sm">Your records live in this browser’s database on this device, and every change is saved here first, even offline. The Google Sheet (if connected) is a readable copy; Drive holds encrypted daily backups. Browsers can clear website storage, so keep at least one of these on.</p>
      {usage && <p className="mt-2 text-sm">{usage}</p>}
      <p className="muted mt-2 text-sm">Drive receipts are separate encrypted files. After restoring, reconnect the original Sheet and use the backup password from when each receipt was saved.</p>
      <button type="button" className="btn mt-3" onClick={async () => setPersist(await requestPersistentStorage())}>Ask the browser to keep data</button>
      {persist && <p className="muted mt-2 text-[13px]">{persist === 'granted' ? 'Persistent storage granted. Keep backups in case this device or its data is lost.' : persist === 'denied' ? 'The browser didn’t grant persistent storage. Keep backups on.' : 'This browser doesn’t support persistent storage requests.'}</p>}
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


function ReceiptAudit() {
  const [restored, setRestored] = useState(false);
  const [report, setReport] = useState<Awaited<ReturnType<typeof auditReceipts>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check(retry: boolean) {
    setBusy(true);
    setRestored(false);
    setReport(undefined);
    setError('');
    try {
      if (retry) await flushReceipts(getDb());
      setReport(await auditReceipts(getDb()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot check receipt storage.');
    } finally {
      setBusy(false);
    }
  }
  return <Card title="Receipt storage">
    <button type="button" className="btn" disabled={busy} onClick={() => void check(false)}>Check receipt links</button>
    <button type="button" className="btn" disabled={busy} onClick={() => void check(true)}>Retry uploads</button>
    {error && <p role="alert">{error}</p>}
    {restored && <p role="status">Receipt restored here. Enable Drive backups and sync to upload it. Check links again after upload.</p>}
    {report && <>
      <p>{report.duplicates} extra Drive copies · {report.missing.length} missing receipts · {report.unlinked.length} unlinked Drive files · {report.localOnly.length} unlinked local receipts</p>
      <p className="muted">Compared with this device, including deleted transactions. Other devices or older backups may still need these files. Nothing is deleted.</p>
      {report.missing.map(ref => <MissingReceipt key={ref} reference={ref} onRestored={() => {
        setRestored(true);
        setReport(current => current && { ...current, missing: current.missing.filter(value => value !== ref) });
      }} />)}
      {[...new Set([...report.localOnly, ...report.unlinked])].map(ref =>
        <details key={ref}><summary>Unlinked receipt {ref.slice(7, 19)}…</summary>
          <DriveReceipt reference={ref} allowExport />
        </details>)}
    </>}
  </Card>;
}
