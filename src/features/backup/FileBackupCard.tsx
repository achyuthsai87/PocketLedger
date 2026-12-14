import { useEffect, useState } from 'react';
import { FileJson, FileSpreadsheet, History, Lock } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, Field } from '@/components/ui';
import { readUpgradeSnapshot } from '@/data/upgradeSnapshot';
import { downloadBackup, downloadCsv, downloadEncryptedBackup, downloadUpgradeSnapshot, PLAIN_BACKUP_WARNING } from './actions';

export function useRun() {
  const { toast } = useUI();
  const [busy, setBusy] = useState<string | null>(null);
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
  return { busy, run };
}

export function FileBackupCard() {
  const L = useLedger();
  const { toast, confirm } = useUI();
  const { busy, run } = useRun();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [encOpen, setEncOpen] = useState(false);
  const [safety, setSafety] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readUpgradeSnapshot().then((s) => { if (live) setSafety(s ? s.savedAt.slice(0, 10) : null); });
    return () => { live = false; };
  }, []);

  const exportPlain = () => run('json', async () => {
    if (!(await confirm(PLAIN_BACKUP_WARNING))) return;
    if ((await downloadBackup(L.today)) === 'saved') toast('Backup file saved');
  });
  const exportEncrypted = () => run('enc', async () => {
    if (pw.length < 8) throw new Error('Use a password of at least 8 characters.');
    if (pw !== pw2) throw new Error('The passwords don’t match.');
    if ((await downloadEncryptedBackup(L.today, pw)) === 'saved') {
      setPw(''); setPw2(''); setEncOpen(false);
      toast('Encrypted backup saved');
    }
  });

  return (
    <Card title="Download a backup">
      <div className="flex flex-col gap-2">
        <button type="button" className="btn btn-primary justify-start" onClick={() => setEncOpen((v) => !v)} aria-expanded={encOpen}><Lock className="size-4" aria-hidden />Password-protected backup file</button>
        {encOpen && (
          <div className="flex flex-col gap-3 rounded-2xl border border-line p-3">
            <p className="muted text-[13px]">Encrypted on this device with AES-256-GCM. The password is never stored. <strong>If you forget it, the file can’t be opened.</strong></p>
            <Field label="Password (at least 8 characters)" htmlFor="pw1"><input id="pw1" type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Repeat password" htmlFor="pw2"><input id="pw2" type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
            <button type="button" className="btn btn-primary" disabled={busy === 'enc'} onClick={() => void exportEncrypted()}>{busy === 'enc' ? 'Encrypting…' : 'Encrypt and save'}</button>
          </div>
        )}
        <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void exportPlain()}><FileJson className="size-4" aria-hidden />Backup file (not encrypted)</button>
        <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void run('csv', async () => { await downloadCsv(L.today); })}><FileSpreadsheet className="size-4" aria-hidden />Transactions as CSV</button>
      </div>
      {safety && (
        <div className="mt-3 border-t border-line pt-3">
          <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void run('safety', async () => { await downloadUpgradeSnapshot(); })}><History className="size-4" aria-hidden />Copy saved before the last update ({safety})</button>
          <p className="muted mt-1 text-[13px]">The app keeps one automatic copy of your data from just before it last upgraded its storage. It is a normal backup file you can restore from.</p>
        </div>
      )}
      <p className="muted mt-3 text-[13px]">A backup holds every account, transaction (with its debit and credit lines), category, card statement, budget, goal and setting, with a checksum so damage is detected before restoring.</p>
    </Card>
  );
}

