import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { AlertTriangle, CloudOff, Download, FileJson, FileSpreadsheet, Lock, Upload } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, Field, Page, StatusBadge } from '@/components/ui';
import { getDb, requestPersistentStorage } from '@/data/db';
import { createBackup, encryptBackup, readBackup, recordBackup, restoreBackup, type BackupFile } from '@/data/backup';
import { transactionsToCsv } from '@/data/csv';
import { saveTextFile } from '@/data/files';
import { loadState } from '@/data/repo';

export function BackupSync() {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const log = useLiveQuery(() => getDb().backupLog.orderBy('createdAt').reverse().limit(5).toArray(), []);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [encOpen, setEncOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ text: string; needsPassword: boolean; error?: string; backup?: BackupFile; counts?: Record<string, number>; encrypted?: boolean } | null>(null);
  const [importPw, setImportPw] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [persist, setPersist] = useState<string | null>(null);
  const lastOk = log?.find((r) => r.status === 'success');

  const run = async (name: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Something went wrong. Your data on this device is unchanged.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const exportPlain = () => run('json', async () => {
    if (!(await confirm({ title: 'Export without a password?', message: 'Anyone who gets this file can read your financial records. Use the password-protected option if you’ll store it in the cloud or share a device.', confirmLabel: 'Export anyway' }))) return;
    const b = await createBackup(getDb(), __APP_VERSION__);
    const r = await saveTextFile(`pocketledger-backup-${L.today}.json`, JSON.stringify(b), 'application/json');
    if (r === 'saved') {
      await recordBackup(getDb(), { destination: 'json', status: 'success', recordCounts: b.integrity.counts });
      toast('Backup file saved');
    }
  });

  const exportEncrypted = () => run('enc', async () => {
    if (pw.length < 8) throw new Error('Use a password of at least 8 characters.');
    if (pw !== pw2) throw new Error('The passwords don’t match.');
    const b = await createBackup(getDb(), __APP_VERSION__);
    const enc = await encryptBackup(b, pw);
    const r = await saveTextFile(`pocketledger-backup-${L.today}.encrypted.json`, JSON.stringify(enc), 'application/json');
    if (r === 'saved') {
      await recordBackup(getDb(), { destination: 'json-encrypted', status: 'success', recordCounts: b.integrity.counts });
      setPw(''); setPw2(''); setEncOpen(false);
      toast('Encrypted backup saved');
    }
  });

  const exportCsv = () => run('csv', async () => {
    const csv = transactionsToCsv(await loadState(getDb()));
    await saveTextFile(`pocketledger-transactions-${L.today}.csv`, csv, 'text/csv');
  });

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

  const doRestore = () => run('restore', async () => {
    if (!pending?.backup) return;
    const c = pending.counts ?? {};
    const ok = await confirm({
      title: 'Replace everything on this device?',
      message: `This replaces all ${L.state.accounts.length} accounts and ${L.state.entries.filter((e) => e.kind !== 'opening').length} transactions here with the backup’s ${c.accounts ?? 0} accounts and ${c.transactions ?? 0} transactions. Nothing is merged. Consider exporting a backup of the current data first.`,
      confirmLabel: 'Replace', danger: true, requireText: 'REPLACE',
    });
    if (!ok) return;
    await restoreBackup(getDb(), pending.backup);
    setPending(null);
    toast('Backup restored');
  });

  return (
    <Page title="Backup & Sync" back="/more">
      <Card>
        <div className="row"><h2 className="h2">Where your data is</h2>{lastOk ? <StatusBadge tone="good">Backed up {fmt.date(lastOk.createdAt.slice(0, 10), 'short')}</StatusBadge> : <StatusBadge tone="warn">Not backed up yet</StatusBadge>}</div>
        <p className="muted mt-2 text-sm">Your records are stored only in this browser’s database on this device. Nothing is uploaded. Browsers can clear this storage (for example if you clear site data or remove the app), so keep regular backups somewhere safe.</p>
        <button type="button" className="btn mt-3" onClick={async () => setPersist(await requestPersistentStorage())}>Ask the browser to keep data</button>
        {persist && <p className="muted mt-2 text-[13px]">{persist === 'granted' ? 'The browser agreed to keep this data unless you remove it.' : persist === 'denied' ? 'The browser didn’t grant persistent storage. Keep backups.' : 'This browser doesn’t support persistent storage requests.'}</p>}
      </Card>

      <Card title="Back up to a file">
        <div className="flex flex-col gap-2">
          <button type="button" className="btn btn-primary justify-start" onClick={() => setEncOpen((v) => !v)} aria-expanded={encOpen}><Lock className="size-4" aria-hidden />Export password-protected backup</button>
          {encOpen && (
            <div className="flex flex-col gap-3 rounded-2xl border border-line p-3">
              <p className="muted text-[13px]">Encrypted in your browser with AES-256-GCM. The password is never stored. <strong>If you forget it, the backup can’t be opened.</strong></p>
              <Field label="Password (at least 8 characters)" htmlFor="pw1"><input id="pw1" type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
              <Field label="Repeat password" htmlFor="pw2"><input id="pw2" type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
              <button type="button" className="btn btn-primary" disabled={busy === 'enc'} onClick={() => void exportEncrypted()}>{busy === 'enc' ? 'Encrypting…' : 'Encrypt and save'}</button>
            </div>
          )}
          <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void exportPlain()}><FileJson className="size-4" aria-hidden />Export backup (not encrypted)</button>
          <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void exportCsv()}><FileSpreadsheet className="size-4" aria-hidden />Export transactions as CSV</button>
        </div>
        <p className="muted mt-3 text-[13px]">A backup holds every account, transaction (with its debit and credit lines), category, card statement and setting, with a checksum so damage is detected on import. The CSV has one row per debit or credit line.</p>
      </Card>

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
            {!pending.needsPassword && pending.error && (
              <p role="alert" className="flex gap-2 text-sm text-bad"><AlertTriangle className="size-4 flex-none" aria-hidden />{pending.error} Nothing was changed.</p>
            )}
            {pending.backup && (
              <>
                <p className="text-sm"><strong>Valid backup</strong>{pending.encrypted ? ' (password-protected)' : ''} from {fmt.time(pending.backup.exportedAt)}, app version {pending.backup.appVersion}.</p>
                <p className="muted tnum text-sm">{pending.counts?.accounts} accounts · {pending.counts?.transactions} transactions · {pending.counts?.statements} statements · {pending.counts?.categories} categories</p>
                <button type="button" className="btn btn-danger" disabled={!!busy} onClick={() => void doRestore()}>Replace this device’s data with the backup</button>
              </>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => setPending(null)}>Cancel</button>
          </div>
        )}
        <p className="muted mt-3 text-[13px]">Every file is fully checked before anything changes. Restoring replaces all data on this device; merging is not offered, so records are never silently combined.</p>
      </Card>

      <Card title="Google Sheets">
        <div className="flex gap-3">
          <CloudOff className="mt-0.5 size-5 flex-none text-ink2" aria-hidden />
          <p className="muted text-sm">Optional Google Sheets backup is planned for a later stage. It will use the narrowest permission (only spreadsheets PocketLedger creates or you pick), keep sign-in tokens in memory only, and never make the app depend on Google. Not connected.</p>
        </div>
      </Card>

      {!!log?.length && (
        <Card title="Backup history">
          <ul className="flex flex-col divide-y divide-line text-sm">
            {log.map((r) => (
              <li key={r.id} className="row py-2">
                <span className="flex items-center gap-2"><Download className="size-4 text-ink2" aria-hidden />{r.destination === 'json-encrypted' ? 'Encrypted file' : r.destination === 'json' ? 'File' : 'Google Sheets'}</span>
                <span className="muted">{fmt.time(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
