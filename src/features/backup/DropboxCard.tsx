import { useCallback, useEffect, useRef, useState } from 'react';
import { useFmt } from '@/app/ledger';
import { clearDropboxReturn, connectDropbox, dropboxReturn } from '@/app/dropboxAuth';
import { Card, Field } from '@/components/ui';
import { getDb } from '@/data/db';
import { DropboxExpired, type DropboxVersion, type finishDropbox } from '@/data/dropbox';
import { validateBackupPassword } from '@/data/driveBackup';
import { useRestore } from './restore';

type Session = Awaited<ReturnType<typeof finishDropbox>>;

export function DropboxCard() {
  const fmt = useFmt();
  const restore = useRestore();
  const [session, setSession] = useState<Session>();
  const [files, setFiles] = useState<DropboxVersion[]>([]);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(dropboxReturn() ? 'Connecting…' : '');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(false);
  const locked = useRef(false);
  const reset = useCallback(() => { setPassword(''); setRepeat(''); }, []);
  const end = useCallback(() => {
    reset(); setSession(undefined); setFiles([]); setError(''); setNotice('');
  }, [reset]);
  const run = useCallback(async (label: string, action: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(label); setNotice(''); setError('');
    try { await action(); }
    catch (e) {
      if (e instanceof DropboxExpired) end();
      setError(e instanceof Error ? e.message : 'Dropbox could not complete the request.');
    } finally { locked.current = false; setBusy(''); }
  }, [end]);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    void dropboxReturn()?.then(result => {
      if (!active) return;
      clearDropboxReturn();
      if ('error' in result) { setError(result.error); setBusy(''); return; }
      setSession(result.session);
      void run('Loading backups…', async () => setFiles(await result.session.client.list()));
    });
    return () => { active = false; mounted.current = false; };
  }, [run]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => { end(); setNotice('Your session expired. Connect again to continue.'); },
      Math.max(0, session.client.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session, end]);

  return <Card title="Dropbox">
    <p className="muted text-[15px]">Back up to PocketLedger’s Dropbox folder. Each manual backup creates a separate encrypted file. Existing versions stay in Dropbox.</p>
    {!session ? <button className="btn btn-primary mt-3 w-full" disabled={!!busy}
      onClick={() => void run('Connecting…', connectDropbox)}>Connect Dropbox</button> : <>
      <p className="mt-3 break-all font-semibold">{session.email}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => void run('Refreshing…', async () => setFiles(await session.client.list()))}>Refresh</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={end}>End session</button>
      </div>
      <p className="muted my-2 text-sm">Keep your recovery password in a password manager. You need it to restore a copy. Neither PocketLedger nor Dropbox can recover it.</p>
      <Field label="Dropbox backup password" htmlFor="dbx-password">
        <input className="input" type="password" id="dbx-password" autoComplete="off" value={password} disabled={!!busy} onChange={e => setPassword(e.target.value)} />
      </Field>
      <Field label="Confirm for new backup" htmlFor="dbx-confirm" hint="Use at least 10 characters. Leave blank to restore.">
        <input className="input" type="password" id="dbx-confirm" autoComplete="off" value={repeat} disabled={!!busy} onChange={e => setRepeat(e.target.value)} />
      </Field>
      <button className="btn btn-primary mt-3 w-full" disabled={!!busy || !password} onClick={() => void run('Encrypting and verifying…', async () => {
        const problem = Object.values(validateBackupPassword(password, repeat))[0];
        if (problem) throw new Error(problem);
        await session.client.backup(getDb(), password);
        reset(); setNotice('Encrypted backup verified in Dropbox.');
        setFiles(await session.client.list());
      })}>Back up to Dropbox</button>
      {files.length > 0 && <details className="mt-3" open>
        <summary className="py-2 font-semibold">Dropbox versions ({files.length})</summary>
        {files.map(f => <button key={f.path} className="btn w-full justify-between" disabled={!!busy || !password}
          onClick={() => void run('Verifying backup…', async () => {
            const checked = await session.client.unlock(f.path, password);
            if (!mounted.current) return;
            reset();
            await restore(checked.backup, checked.counts, 'Before restoring from Dropbox');
          })}><span>{fmt.time(f.at)}</span> Review</button>)}
      </details>}
    </>}
    {(busy || notice) && <p className="mt-2 text-sm" role="status">{busy || notice}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
  </Card>;
}
