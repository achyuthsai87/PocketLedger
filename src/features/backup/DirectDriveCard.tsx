import { useEffect, useRef, useState } from 'react';
import { useFmt } from '@/app/ledger';
import { Card, Field } from '@/components/ui';
import { getDb } from '@/data/db';
import { validateBackupPassword } from '@/data/driveBackup';
import { directDrive, markVersion, Reconnect, scope, syncDrive, tips, unlockVersion, type Drive, type Version } from '@/data/directDrive';
import { useRestore } from './restore';

type Token = { access_token?: string; expires_in: number; scope: string; error?: string };
type GoogleWindow = Window & { google?: { accounts: { oauth2: {
  initTokenClient(options: { client_id: string; scope: string; include_granted_scopes: boolean;
    callback: (response: Token) => void; error_callback: () => void }): {
    requestAccessToken(options: { prompt: string }): void;
  };
} } } };
const oauth = () => (window as GoogleWindow).google?.accounts.oauth2;
let loading: Promise<void> | undefined;
function loadGoogle() {
  if (oauth()) return Promise.resolve();
  if (!loading) loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    const fail = () => { script.remove(); loading = undefined; reject(new Error('Google sign-in could not load. Try again online.')); };
    const timer = setTimeout(fail, 15000);
    script.onload = () => { clearTimeout(timer); if (oauth()) resolve(); else fail(); };
    script.onerror = () => { clearTimeout(timer); fail(); };
    document.head.append(script);
  });
  return loading;
}

function signIn(clientId: string) {
  return new Promise<Drive>((resolve, reject) => {
    const fail = () => reject(new Error('Google sign-in was closed or blocked. Allow pop-ups and try again.'));
    const timer = setTimeout(fail, 120000);
    oauth()!.initTokenClient({ client_id: clientId, scope, include_granted_scopes: false,
      error_callback: () => { clearTimeout(timer); fail(); },
      callback: r => {
        clearTimeout(timer);
        if (r.error || !r.access_token || !r.scope?.split(' ').includes(scope) || !(r.expires_in > 0)) {
          reject(new Reconnect());
          return;
        }
        resolve(directDrive(r.access_token, Date.now() + (r.expires_in - 30) * 1000));
      },
    }).requestAccessToken({ prompt: 'select_account' });
  });
}

type Session = { drive: Drive; id: string; email: string; files: Version[] };

export function DirectDriveCard({ clientId }: { clientId: string }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session>();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const mounted = useRef(false);
  const fmt = useFmt();
  const restore = useRestore();
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => {
      setSession(undefined); setPassword(''); setRepeat('');
      setNotice('Your Google session expired. Connect again to continue.');
    }, Math.max(0, session.drive.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session]);
  const reset = () => { setPassword(''); setRepeat(''); };
  async function run(label: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(label); setError(''); setNotice('');
    try { await action(); }
    catch (e) {
      if (e instanceof Reconnect) { reset(); setSession(undefined); }
      setError(e instanceof Error ? e.message : 'Unable to contact Google Drive.');
    } finally { lock.current = false; setBusy(''); }
  }
  const refresh = async (s: Session) => {
    const files = await s.drive.list();
    reset();
    setSession({ ...s, files });
  };
  const first = session?.files.length === 0;
  return <Card title="Google Drive">
    <p className="muted text-[15px]">Save encrypted copies in PocketLedger’s private Drive storage. Google only grants access to this app’s private folder. Sync manually during this session. You’ll confirm before replacing local records. Backups stay in Drive when you leave.</p>
    {!session ? <button className="btn btn-primary mt-3 w-full" disabled={!!busy} onClick={() => void run('Connecting…', async () => {
      if (!ready && !oauth()) { await loadGoogle(); setReady(true); return; }
      const drive = await signIn(clientId);
      if (!mounted.current) return;
      await refresh({ drive, ...await drive.account(), files: [] });
    })}>{ready || oauth() ? 'Continue with Google' : 'Connect Google Drive'}</button> : <>
      <p className="mt-3 break-all font-semibold">{session.email}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => void run('Refreshing…', () => refresh(session))}>Refresh</button>
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => { reset(); setSession(undefined); setNotice(''); setError(''); }}>End session</button>
      </div>
      <p className="muted my-2 text-sm">{first ? 'Create a recovery password with at least 10 characters. Save it in your password manager. Without it, your backup cannot be opened.' : 'Use the password you created for these backups. Review a version before restoring it on this device.'}</p>
      <Field label="Recovery password" htmlFor="gd-password"><input className="input" type="password" id="gd-password" autoComplete={first ? 'new-password' : 'current-password'} disabled={!!busy} value={password} onChange={e => setPassword(e.target.value)} /></Field>
      {first && <Field label="Confirm password" htmlFor="gd-confirm"><input className="input" type="password" id="gd-confirm" autoComplete="new-password" disabled={!!busy} value={repeat} onChange={e => setRepeat(e.target.value)} /></Field>}
      <button className="btn btn-primary mt-3 w-full" disabled={!!busy || !password} onClick={() => void run('Checking both copies…', async () => {
        if (first) {
          const problem = Object.values(validateBackupPassword(password, repeat))[0];
          if (problem) throw new Error(problem);
        }
        const message = await syncDrive(getDb(), session.drive, session.id, password, tips(session.files)[0]?.id,
          async checked => mounted.current && restore(checked.backup, checked.counts, 'Before syncing from Google Drive'));
        reset(); setNotice(message);
        await refresh(session);
      })}>{first ? 'Create encrypted backup' : 'Sync now'}</button>
      {!first && <details className="mt-3" open>
        <summary className="py-2 font-semibold">Drive versions ({session.files.length})</summary>
        {session.files.map(f => <button key={f.id} className="btn w-full justify-between" disabled={!!busy || !password}
          onClick={() => void run('Verifying backup…', async () => {
            const checked = await unlockVersion(session.drive, f.id, password);
            if (!mounted.current) return;
            reset();
            if (await restore(checked.backup, checked.counts, 'Before restoring from Google Drive')) {
              await markVersion(getDb(), session.id, f.id, checked.backup.integrity.sha256);
            }
          })}><span>{fmt.time(f.createdTime)}</span> Review</button>)}
      </details>}
    </>}
    {(busy || notice) && <p className="mt-2 text-sm" role="status">{busy || notice}</p>}
    {error && <p className="mt-2 text-sm text-bad" role="alert">{error}</p>}
  </Card>;
}
