import { useState, type ReactNode } from 'react';
import { AlertTriangle, Copy, Eye, EyeOff, ExternalLink, HardDriveDownload, Lock, Unplug } from 'lucide-react';
import codeGs from '../../../apps-script/Code.gs?raw';
import manifestJson from '../../../apps-script/appsscript.json?raw';
import { useFmt } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { useUI } from '@/app/ui';
import { Card, Field, StatusBadge, Switch } from '@/components/ui';
import { getDb } from '@/data/db';
import { defaultDeviceLabel, identifyScript, newConnection, pingScript, ScriptError, setConnection, validateConnection, type Connection } from '@/data/google';
import {
  downloadDriveBackup, listDriveBackups, openDriveBackup, patchDriveState, setBackupPassword, turnOffDriveBackups, validateBackupPassword, type DriveFileInfo,
} from '@/data/driveBackup';
import { adoptSheet, disconnect, keepLocalVersion, patchSyncState, replaceSheet, startSync, takeRemoteVersion } from '@/data/sync';
import { describeRecord } from '@/data/syncModel';
import type { BackupFile } from '@/data/backup';
import { useRestore } from './restore';

export const SETUP_GUIDE_URL = 'https://github.com/achyuthsai87/PocketLedger/blob/main/apps-script/README.md';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/* ---------------- connect / connection details ---------------- */

interface Problem {
  title: string;
  steps: string[];
}

const REDEPLOY = 'After any change to the script, click Save, then Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy. Saving alone doesn’t change what the URL runs; the URL stays the same.';

/** Turn a failed connection into the likely cause and what to do. */
function problemFor(e: unknown): Problem | null {
  if (!(e instanceof ScriptError)) return null;
  switch (e.code) {
    case 'wrong_secret':
      return {
        title: 'The URL is your PocketLedger script, but its secret is different',
        steps: [
          REDEPLOY,
          'Compare the secret letter by letter (tap the eye to show it). Capitals matter, and an iPhone capitalises the first letter when you type it there.',
          'Use only letters and numbers. Spaces, dashes and quotes can be changed by the iPhone.',
          'Don’t pick a saved password iOS suggests above the keyboard: it may be your Work Clock secret.',
        ],
      };
    case 'outdated':
      return { title: 'That’s an older PocketLedger script', steps: ['Paste the latest Code.gs (keep your SECRET line).', REDEPLOY] };
    case 'bad_response':
    case 'network':
      return {
        title: 'The URL didn’t answer like your web app',
        steps: [
          'In Apps Script: Deploy › Manage deployments. It must be a Web app with Execute as “Me” and Who has access “Anyone”.',
          'Copy the Web app URL that ends in /exec (not the editor’s address).',
          'Check you’re online, then try again.',
        ],
      };
    default:
      return /SECRET/.test(e.message) ? { title: 'The script still has the example secret', steps: ['Change the SECRET line to your own secret (16+ letters and numbers).', REDEPLOY] } : null;
  }
}

function ProblemBox({ p }: { p: Problem }) {
  return (
    <div role="alert" className="flex gap-2 rounded-2xl border border-bad/40 p-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 flex-none text-bad" aria-hidden />
      <div>
        <p className="font-semibold">{p.title}</p>
        <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5">{p.steps.map((x) => <li key={x}>{x}</li>)}</ol>
      </div>
    </div>
  );
}

export function ConnectionCard() {
  const s = useSync();
  const { toast, confirm } = useUI();
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [label, setLabel] = useState(defaultDeviceLabel());
  const [auto, setAuto] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const db = getDb();

  const copyFile = async (text: string, name: string) => {
    if (await copy(text)) toast(`${name} copied`);
    else toast('Couldn’t copy here. Open the setup guide instead.', { tone: 'error' });
  };

  const connect = async () => {
    const e = validateConnection(url, secret);
    setErrors(e);
    if (Object.keys(e).length || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const conn: Connection = { ...newConnection(url, secret, label), autoSync: auto };
      // Which script is this? (A plain GET: the secret isn't sent.)
      if ((await identifyScript(conn.url)) === 'other') {
        setProblem({
          title: 'This URL is a different Apps Script (maybe Work Clock’s)',
          steps: [
            'Open your PocketLedger Google Sheet, then Extensions › Apps Script.',
            'Deploy › Manage deployments, and copy that Web app URL (it ends in /exec).',
            'Opened in Safari, the right URL shows {"ok":true,"app":"PocketLedger"}.',
          ],
        });
        return;
      }
      await pingScript(conn);
      await setConnection(db, conn);
      const outcome = await startSync(db, conn);
      toast(outcome === 'uploaded' ? 'Connected. Your records are now in the sheet.' : outcome === 'downloaded' ? 'Connected. Your data was loaded from the sheet.' : 'Connected. Choose which data to keep below.');
      setSecret('');
    } catch (err) {
      const p = problemFor(err);
      if (p) setProblem(p);
      else toast(errText(err, 'Couldn’t connect.'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const doDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect Google on this device?',
      message: 'This device forgets the script URL, the secret and the saved backup key. Nothing is deleted: your sheet and Drive backups stay in your Google account, and your data here stays. To remove the script’s access completely, open your Google Account › Security › Third-party apps with account access.',
      confirmLabel: 'Disconnect', danger: true,
    });
    if (!ok) return;
    await disconnect(db);
    await turnOffDriveBackups(db);
    toast('Disconnected');
  };

  if (s.connection) {
    const c = s.connection;
    return (
      <Card title="Google connection">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="muted">Google account</dt><dd>Your own Apps Script, running as you</dd>
          <dt className="muted">This device</dt><dd>{c.deviceLabel}</dd>
          <dt className="muted">Script</dt><dd className="truncate">…{c.url.slice(-24)}</dd>
        </dl>
        <div className="mt-3">
          <Switch checked={c.autoSync} onChange={(v) => void setConnection(db, { ...c, autoSync: v })} label="Sync automatically" hint="About 12 seconds after a change, while the app is open." />
        </div>
        <p className="muted mt-2 text-[13px]">The URL and secret are stored only on this device. They are never in the app’s code, on GitHub, or in backups.</p>
        <button type="button" className="btn mt-3 justify-start" onClick={() => void doDisconnect()}><Unplug className="size-4" aria-hidden />Disconnect Google</button>
      </Card>
    );
  }

  return (
    <Card title="Connect Google Sheets & Drive">
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
        <li>Create a Google Sheet, then open <strong>Extensions › Apps Script</strong>.</li>
        <li>Replace the code with <strong>Code.gs</strong> and set your own SECRET (16+ characters).</li>
        <li>In Project Settings, show <strong>appsscript.json</strong> and replace it with the one below (narrow permissions + Drive).</li>
        <li><strong>Deploy › New deployment › Web app</strong>: Execute as <em>Me</em>, access <em>Anyone</em>. Approve Google’s permission screen.</li>
        <li>Paste the web app URL and the same secret here.</li>
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => void copyFile(codeGs, 'Code.gs')}><Copy className="size-4" aria-hidden />Copy Code.gs</button>
        <button type="button" className="btn" onClick={() => void copyFile(manifestJson, 'appsscript.json')}><Copy className="size-4" aria-hidden />Copy appsscript.json</button>
        <a className="btn" href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" aria-hidden />Setup guide</a>
      </div>
      <form className="mt-4 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <Field label="Web app URL" htmlFor="g-url" error={errors.url}><input id="g-url" className="input" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <Field label="Secret" htmlFor="g-secret" error={errors.secret} hint="The same secret you put in the script.">
          <div className="flex gap-2">
            <input id="g-secret" type={showSecret ? 'text' : 'password'} className="input flex-1" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} />
            <button type="button" className="btn" aria-label={showSecret ? 'Hide secret' : 'Show secret'} aria-pressed={showSecret} onClick={() => setShowSecret((v) => !v)}>
              {showSecret ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </button>
          </div>
        </Field>
        <Field label="Name for this device" htmlFor="g-label"><input id="g-label" className="input" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <Switch checked={auto} onChange={setAuto} label="Sync automatically" hint="You can still sync by hand at any time." />
        <p className="muted text-[13px]">Connecting uploads your records to your sheet (or loads them from it if this device is new). The sheet is readable in your Google account; it is not encrypted.</p>
        {problem && <ProblemBox p={problem} />}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
      </form>
    </Card>
  );
}

/* ---------------- paused sync: a decision only you can make ---------------- */

export function HoldCard() {
  const s = useSync();
  const { toast, confirm } = useUI();
  const [busy, setBusy] = useState(false);
  const hold = s.sync?.hold;
  const conn = s.connection;
  if (!hold || !conn) return null;
  const db = getDb();
  const run = async (fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast(done);
    } catch (e) {
      toast(errText(e, 'That didn’t work. Your data here is unchanged.'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const takeSheet = async () => {
    const ok = await confirm({ title: 'Use the sheet’s data on this device?', message: 'Everything on this device is replaced by the records in the sheet, after the same checks as restoring a backup. A safety copy of this device’s data is kept so you can undo it.', confirmLabel: 'Use the sheet', danger: true, requireText: 'REPLACE' });
    if (ok) await run(() => adoptSheet(db, conn), 'This device now matches the sheet');
  };
  const replaceTheSheet = async () => {
    const ok = await confirm({ title: 'Replace the sheet with this device’s data?', message: 'The sheet will match this device exactly. Records that are only in the sheet are marked “Removed” (their rows stay). Other devices will receive this data on their next sync, and anything they changed meanwhile comes back as a conflict for you to choose.', confirmLabel: 'Replace the sheet', danger: true, requireText: 'REPLACE' });
    if (ok) await run(() => replaceSheet(db, conn), 'The sheet now matches this device');
  };

  let title: string, body: string, actions: ReactNode;
  if (hold.reason === 'choose') {
    title = 'Your sheet already has data';
    body = `The sheet holds ${hold.sheetRecords} records from another device, and this device has its own. Nothing is merged without you. Choose which to keep:`;
    actions = <><button type="button" className="btn" disabled={busy} onClick={() => void takeSheet()}>Use the sheet’s data here</button><button type="button" className="btn" disabled={busy} onClick={() => void replaceTheSheet()}>Replace the sheet with this device’s data</button></>;
  } else if (hold.reason === 'deletes') {
    title = 'Sync paused before removing records';
    body = `This sync would mark ${hold.count} records as removed in your sheet. If you meant to delete them, continue. If not, take the sheet’s data instead.`;
    actions = <><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => s.syncNow({ confirmDeletes: true }), 'Synced')}>Remove them from the sheet</button><button type="button" className="btn" disabled={busy} onClick={() => void takeSheet()}>Use the sheet’s data here</button></>;
  } else if (hold.reason === 'restored') {
    title = 'You restored a backup on this device';
    body = 'Automatic sync is paused so the restore doesn’t reach your sheet (and your other devices) by surprise.';
    actions = <><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => s.syncNow({ confirmRestored: true, confirmDeletes: true }), 'The sheet now matches this device')}>Update the sheet to match</button><button type="button" className="btn" disabled={busy} onClick={() => void takeSheet()}>Use the sheet’s data instead</button></>;
  } else {
    title = 'Sync paused: sample data';
    body = 'Sample records never go to your sheet. Remove the sample data (Settings) to start syncing.';
    actions = <button type="button" className="btn" disabled={busy} onClick={() => void run(() => patchSyncState(db, { hold: null }).then(() => s.syncNow()), 'Synced')}>Try again</button>;
  }
  return (
    <Card>
      <div className="flex gap-3">
        <AlertTriangle className="mt-0.5 size-5 flex-none text-warn" aria-hidden />
        <div className="flex flex-1 flex-col gap-2">
          <h2 className="h2">{title}</h2>
          <p className="text-sm">{body}</p>
          <div className="flex flex-col gap-2">{actions}</div>
        </div>
      </div>
    </Card>
  );
}

/* ---------------- conflicts ---------------- */

export function ConflictsCard() {
  const s = useSync();
  const { toast } = useUI();
  const fmt = useFmt();
  const [busy, setBusy] = useState<string | null>(null);
  if (!s.conflicts.length) return null;
  const db = getDb();
  const act = async (key: string, fn: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      toast(done);
    } catch (e) {
      toast(errText(e, 'That didn’t work. Both versions are still kept.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title={`Choose between versions (${s.conflicts.length})`}>
      <p className="muted mb-3 text-[13px]">These records changed both here and on another device. Neither version was overwritten. Pick the one to keep for each; the other is replaced. Everything else keeps syncing.</p>
      <ul className="flex flex-col gap-3">
        {s.conflicts.map((c) => (
          <li key={c.key} className="rounded-2xl border border-line p-3">
            <p className="text-[13px] font-semibold">{c.tab.replace(/s$/, '')}</p>
            <div className="mt-2 grid gap-2 text-sm">
              <div className="rounded-xl bg-chip p-2"><span className="muted block text-[12px]">On this device</span>{describeRecord(c.tab, c.localJson)}</div>
              <div className="rounded-xl bg-chip p-2"><span className="muted block text-[12px]">In the sheet{c.remote.updated ? ` · ${fmt.time(c.remote.updated)}` : ''}</span>{c.remote.damaged ? 'Damaged in the sheet (can’t be used)' : describeRecord(c.tab, c.remote.del ? null : c.remote.json)}</div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={!!busy} onClick={() => void act(c.key, () => keepLocalVersion(db, c.key), 'Kept this device’s version')}>Keep this device’s</button>
              {!c.remote.damaged && <button type="button" className="btn" disabled={!!busy} onClick={() => void act(c.key, () => takeRemoteVersion(db, c.key), 'Using the sheet’s version')}>Use the sheet’s</button>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------- Drive backups ---------------- */

export function DriveCard() {
  const s = useSync();
  const { toast, confirm } = useUI();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [saved, setSaved] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (!s.connection) return null;
  const db = getDb();
  const on = s.backupStatus !== 'off';

  const save = async () => {
    const e = validateBackupPassword(pw, pw2);
    if (!saved) e.saved = 'Confirm you’ve saved the password.';
    setErrors(e);
    if (Object.keys(e).length || busy) return;
    setBusy(true);
    try {
      await setBackupPassword(db, pw);
      await patchDriveState(db, { enabled: true });
      setPw(''); setPw2(''); setSaved(false); setOpen(false);
      toast('Daily backups are on. Making the first one now…');
      await s.backupNow().then(() => toast('Backup saved to Google Drive'), (err) => toast(errText(err, 'The first backup failed; it will try again.'), { tone: 'error' }));
    } finally {
      setBusy(false);
    }
  };
  const off = async () => {
    const ok = await confirm({ title: 'Turn off daily backups?', message: 'Backups already in Drive stay there. This device forgets its backup key; you’ll need the password to restore those backups.', confirmLabel: 'Turn off' });
    if (ok) await turnOffDriveBackups(db);
  };

  return (
    <Card title="Daily encrypted backups" action={on ? <StatusBadge tone="good">On</StatusBadge> : undefined}>
      <p className="text-sm">Once a day (when you open the app), a full backup goes to a <strong>PocketLedger backups</strong> folder in your Google Drive, encrypted on this device with AES-256-GCM. Drive keeps 30 daily, 12 weekly and 12 monthly backups.</p>
      {(!on || open) ? (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-line p-3">
          <p className="flex gap-2 text-[13px]"><Lock className="mt-0.5 size-4 flex-none" aria-hidden /><span>Choose a backup password. It’s never stored or sent anywhere: this device keeps only a key made from it, which it can’t export. <strong>If you forget the password, the Drive backups can’t be opened by anyone, including you.</strong> Your Google Sheet stays a readable copy either way.</span></p>
          <Field label={`Backup password (at least 10 characters)`} htmlFor="d-pw" error={errors.password}><input id="d-pw" type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Repeat backup password" htmlFor="d-pw2" error={errors.repeat}><input id="d-pw2" type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I’ve saved this password somewhere safe, like a password manager.</label>
          {errors.saved && <p role="alert" className="text-[13px] text-bad">{errors.saved}</p>}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>{busy ? 'Setting up…' : on ? 'Save new password' : 'Turn on daily backups'}</button>
          {on && <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>}
          {on && <p className="muted text-[13px]">Backups already in Drive keep needing the password they were made with.</p>}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => setOpen(true)}>Change password</button>
          <button type="button" className="btn" onClick={() => void off()}>Turn off</button>
        </div>
      )}
    </Card>
  );
}

export function DriveBackupsCard() {
  const s = useSync();
  const fmt = useFmt();
  const { toast } = useUI();
  const restore = useRestore();
  const [files, setFiles] = useState<DriveFileInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<{ file: DriveFileInfo; text: string; error?: string } | null>(null);
  const [pw, setPw] = useState('');
  if (!s.connection) return null;
  const conn = s.connection;
  const db = getDb();

  const load = async () => {
    setBusy('list');
    try {
      setFiles((await listDriveBackups(conn)).files);
    } catch (e) {
      toast(errText(e, 'Couldn’t list backups.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const open = async (f: DriveFileInfo, text?: string, password?: string) => {
    setBusy(f.id);
    try {
      const t = text ?? (await downloadDriveBackup(conn, f.id)).text;
      const check = await openDriveBackup(db, t, password);
      if (check.ok) {
        setPick(null);
        setPw('');
        await restore(check.backup as BackupFile, check.counts, `Before restoring the Drive backup from ${f.date}`);
      } else setPick({ file: f, text: t, error: check.reason === 'needs_password' ? undefined : check.errors.join(' ') });
    } catch (e) {
      toast(errText(e, 'Couldn’t open that backup.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Backups in Google Drive">
      {!files ? (
        <button type="button" className="btn" disabled={busy === 'list'} onClick={() => void load()}><HardDriveDownload className="size-4" aria-hidden />{busy === 'list' ? 'Loading…' : 'Show backups'}</button>
      ) : !files.length ? (
        <p className="muted text-sm">No backups in Drive yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line text-sm">
          {files.map((f) => (
            <li key={f.id} className="flex flex-col gap-2 py-2">
              <div className="row">
                <span><strong>{f.date ? fmt.date(f.date, 'short') : f.name}</strong><span className="muted"> · {Math.max(1, Math.round(f.size / 1024))} KB · {f.device || 'device'}</span></span>
                <button type="button" className="btn" disabled={!!busy} onClick={() => void open(f)}>{busy === f.id ? 'Checking…' : 'Restore'}</button>
              </div>
              {pick?.file.id === f.id && (
                <div className="flex flex-col gap-2 rounded-2xl border border-line p-3">
                  <Field label="Backup password" htmlFor={`pw-${f.id}`} error={pick.error} hint="This backup was made with a different password (or on another device).">
                    <input id={`pw-${f.id}`} type="password" className="input" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
                  </Field>
                  <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void open(f, pick.text, pw)}>Unlock and check</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted mt-3 text-[13px]">Every backup is downloaded, checked against Drive’s checksum, decrypted and fully validated before anything here changes. A safety copy of this device’s data is kept first.</p>
    </Card>
  );
}
