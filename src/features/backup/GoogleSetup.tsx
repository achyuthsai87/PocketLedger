import { ReceiptVersion } from './ReceiptRecovery';
import { ShowMore } from './SyncLog';
import { useAction } from '@/app/useAction';
import { Fragment, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Eye, EyeOff, ExternalLink, HardDriveDownload, KeyRound, Lock, Pause, Play, ShieldCheck, Unplug, Wand2 } from 'lucide-react';
import codeGs from '../../../apps-script/Code.gs?raw';
import manifestJson from '../../../apps-script/appsscript.json?raw';
import { useFmt, useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { useUI } from '@/app/ui';
import { Card, Field, StatusBadge } from '@/components/ui';
import { getDb } from '@/data/db';
import { shortId } from '@/data/dataset';
import { defaultDeviceLabel, generateSecret, identifyScript, newConnection, pingScript, ScriptError, setConnection, validateConnection, validSecret, type Connection } from '@/data/google';
import {
  downloadDriveBackup, listDriveBackups, openDriveBackup, patchDriveState, setBackupPassword, turnOffDriveBackups, validateBackupPassword, type DriveFileInfo,
} from '@/data/driveBackup';
import {
  adoptSheet, changeSecret, disconnect, keepLocalVersion, patchSyncState, previewSheet, reauthorize, replaceSheet, setPaused, startSync, takeRemoteVersion, verifySheet, type SheetPreview,
} from '@/data/sync';
import { describeRecord } from '@/data/syncModel';
import type { BackupFile } from '@/data/backup';
import { downloadBackup, PLAIN_BACKUP_WARNING } from './actions';
import { useRestore } from './restore';

const SETUP_GUIDE_URL = 'https://github.com/achyuthsai87/PocketLedger/blob/main/apps-script/README.md';

const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/* ---------------- connection problems ---------------- */

interface Problem {
  title: string;
  steps: string[];
}

const REDEPLOY = 'After any change to the script or its Script properties, click Save, then Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy. The URL stays the same.';

/** Turn a failed connection into the likely cause and what to do. */
function problemFor(e: unknown): Problem | null {
  if (!(e instanceof ScriptError)) return null;
  switch (e.code) {
    case 'unauthorized':
      return {
        title: 'Your script didn’t accept this secret',
        steps: [
          'Paste the secret again from your password manager (tap the eye to compare it). Spaces, dashes and capitals don’t matter.',
          'In Apps Script › Project Settings › Script properties, PL_SECRET must hold the same secret.',
          'If you changed the secret on another device, use the new one.',
        ],
      };
    case 'not_set_up':
      return { title: 'Your script has no secret yet', steps: ['In Apps Script › Project Settings › Script properties, add PL_SECRET with your secret as its value.', REDEPLOY] };
    case 'clock':
      return { title: 'This device’s clock is off', steps: ['Signed requests must be within 5 minutes of Google’s time. Turn on Settings › General › Date & Time › Set Automatically, then try again.'] };
    case 'outdated':
      return { title: 'Your sheet runs an older script', steps: ['Paste the latest Code.gs and appsscript.json from the setup guide.', REDEPLOY] };
    case 'bad_response':
    case 'timeout':
    case 'network':
      return {
        title: 'The URL didn’t answer like your web app',
        steps: [
          'On public Wi-Fi, complete sign-in or try cellular before changing your setup.',
          'In Apps Script: Deploy › Manage deployments. It must be a Web app with Execute as “Me” and Who has access “Anyone”.',
          'Copy the Web app URL that ends in /exec (not the editor’s address).',
          'Check you’re online, then try again.',
        ],
      };
    default:
      return null;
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

function SecretInput({ id, value, onChange, error, hint }: { id: string; value: string; onChange: (v: string) => void; error?: string; hint?: string }) {
  const [show, setShow] = useState(false);
  return (
    <Field label="Secret" htmlFor={id} error={error} hint={hint}>
      <div className="flex gap-2">
        <input id={id} type={show ? 'text' : 'password'} className="input flex-1 font-mono" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn" aria-label={show ? 'Hide secret' : 'Show secret'} aria-pressed={show} onClick={() => setShow((v) => !v)}>
          {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
    </Field>
  );
}

/** A freshly generated secret, shown once, with Copy. */
function NewSecret({ value, onCopied }: { value: string; onCopied?: () => void }) {
  const { toast } = useUI();
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-line p-3">
      <p className="text-[13px] font-semibold">Your new secret</p>
      {/* Wraps only between groups of four, so no group is split across lines. */}
      <code className="block rounded-xl bg-chip p-2 font-mono text-[15px] leading-6" aria-label="New secret">{value.split('-').map((g, i) => <Fragment key={i}>{i ? '-' : ''}{g}<wbr /></Fragment>)}</code>
      <button type="button" className="btn" onClick={async () => {
        if (await copy(value)) { toast('Secret copied. Save it in your password manager now.'); onCopied?.(); }
        else toast('Couldn’t copy here. Enter the secret in your password manager manually.', { tone: 'error' });
      }}><Copy className="size-4" aria-hidden />Copy secret</button>
      <p className="muted text-[13px]">Save it in your password manager (iPhone: Passwords app) before you continue. It is never stored on this device as text and never sent anywhere.</p>
    </div>
  );
}

/* ---------------- connect / connection details ---------------- */

// Keep the local key and enabled flag consistent if either write fails.
function disableDailyBackups(db: ReturnType<typeof getDb>) {
  return db.transaction('rw', db.meta, () => turnOffDriveBackups(db));
}

export function ConnectionCard() {
  const unlink = useAction();
  const s = useSync();
  const { toast, confirm } = useUI();
  const fmt = useFmt();
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [generated, setGenerated] = useState<string | null>(null);
  const [label, setLabel] = useState(defaultDeviceLabel());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [rotating, setRotating] = useState<{ secret: string; saved: boolean } | null>(null);
  const db = getDb();

  const copyFile = async (text: string, name: string) => {
    if (await copy(text)) toast(`${name} copied`);
    else toast('Couldn’t copy here. Open the setup guide instead.', { tone: 'error' });
  };

  const connect = async () => {
    const e = validateConnection(url, secret);
    setErrors(e);
    if (Object.keys(e).length || busy) return;
    setBusy('connect');
    setProblem(null);
    try {
      // Which script is this? (A plain GET: nothing secret is sent.)
      const who = await identifyScript(url);
      if (who.kind === 'other') {
        setProblem({ title: 'This URL is a different Apps Script (maybe Work Clock’s)', steps: ['Open your PocketLedger Google Sheet, then Extensions › Apps Script.', 'Deploy › Manage deployments, and copy that Web app URL (it ends in /exec).', 'Opened in Safari, the right URL shows {"ok":true,"app":"PocketLedger",…}.'] });
        return;
      }
      if (who.kind === 'pocketledger' && who.version < 3) return setProblem(problemFor(new ScriptError('outdated', '')));
      if (who.kind === 'pocketledger' && who.setup === 'needed') return setProblem(problemFor(new ScriptError('not_set_up', '')));
      const conn: Connection = await newConnection(url, secret, label);
      await pingScript(conn); // proves URL and secret before anything is saved
      await setConnection(db, conn);
      setSecret('');
      setGenerated(null);
      const outcome = await startSync(db, conn);
      toast(outcome === 'uploaded' ? 'Connected. Your records are now in the sheet.' : outcome === 'resumed' ? 'Connected again. Sync continues.' : outcome === 'confirm-download' ? 'Connected. Review the sheet’s data below before downloading it.' : 'Connected. Choose which data to keep below.');
    } catch (err) {
      const p = problemFor(err);
      if (p) setProblem(p);
      else toast(errText(err, 'Couldn’t connect.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const doDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect Google on this device?',
      message: 'This device forgets the script URL, its signing key and the backup key. Nothing is deleted: your sheet and Drive backups stay in your Google account, and your data here stays. To connect again you need the secret from your password manager.',
      confirmLabel: 'Disconnect', danger: true,
    });
    if (!ok) return;
    // A failed history append must not leave a committed disconnect reported as failed.
    const [connection, backups] = await Promise.allSettled([
      db.transaction('rw', [db.meta, db.syncRecords, db.syncConflicts, db.syncHistory], () => disconnect(db)),
      disableDailyBackups(db),
    ]);
    if (connection.status === 'rejected' && backups.status === 'rejected') {
      throw new Error('Couldn’t disconnect or turn off daily backups. Try again.');
    }
    if (connection.status === 'rejected') throw new Error('Daily backups are off, but Google could not be disconnected. Try again.');
    if (backups.status === 'rejected') throw new Error('Disconnected, but daily backups couldn’t be turned off. Try again.');
    toast('Disconnected');
  };

  const run = async (name: string, fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(name);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(errText(e, 'That didn’t work. Your data here is unchanged.'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  if (s.connection) {
    const st = s.sync;
    const v = st?.lastVerify;
    return (
      <Card title="Google connection">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="muted">Google account</dt><dd className="truncate">{st?.account || 'Your own Apps Script (runs as you)'}</dd>
          <dt className="muted">Sheet</dt><dd className="truncate">{st?.sheetName || '—'}</dd>
          <dt className="muted">This device</dt><dd>{s.connection.deviceLabel}</dd>
          <dt className="muted">Data set</dt><dd className="font-mono text-[13px]">{shortId(st?.sheetDatasetId)}</dd>
          <dt className="muted">Cloud revision</dt><dd className="tnum">{st?.lastSeq ?? 0}</dd>
        </dl>
        {!!st?.devices.length && (
          <p className="muted mt-2 text-[13px]">Devices seen: {st.devices.map((d) => `${d.label || 'device'}${d.id === s.connection?.deviceId ? ' (this one)' : ''}`).join(', ')}</p>
        )}
        {v && (
          <p className={`mt-2 flex items-center gap-1.5 text-[13px] ${v.match ? 'text-good' : 'text-warn'}`}>
            {v.match ? <CheckCircle2 className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
            {v.match ? `Checked ${fmt.time(v.at)}: the sheet matches what this device synced (${v.sheetRecords} records)${v.pending ? `; ${v.pending} change${v.pending === 1 ? '' : 's'} still to send` : ''}.` : `Checked ${fmt.time(v.at)}: ${v.sheetRecords} records in the sheet, ${v.deviceRecords} synced here${v.pending ? `, ${v.pending} still to send` : ''}. Sync now, then check again.`}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {st?.paused
            ? <button type="button" className="btn btn-primary" disabled={unlink.busy || !!busy} onClick={() => void run('pause', async () => { await setPaused(db, false); await s.syncNow().catch(() => undefined); }, 'Sync resumed')}><Play className="size-4" aria-hidden />Resume sync</button>
            : <button type="button" className="btn" disabled={unlink.busy || !!busy} onClick={() => void run('pause', () => setPaused(db, true), 'Sync paused. Saving on this device continues.')}><Pause className="size-4" aria-hidden />Pause sync</button>}
          <button type="button" className="btn" disabled={unlink.busy || !!busy || !s.connection.key} onClick={() => void run('verify', async () => { const r = await verifySheet(db, s.connection as Connection); toast(r.match ? 'The sheet matches this device' : 'The sheet differs from this device: see the details', r.match ? undefined : { tone: 'error' }); })}><ShieldCheck className="size-4" aria-hidden />{busy === 'verify' ? 'Checking…' : 'Check the sheet'}</button>
          <button type="button" className="btn" disabled={unlink.busy || !!busy || !s.connection.key} onClick={() => setRotating({ secret: generateSecret(), saved: false })}><KeyRound className="size-4" aria-hidden />Change secret</button>
          <button type="button" className="btn" disabled={unlink.busy || !!busy} onClick={() => void unlink.run(doDisconnect)}><Unplug className="size-4" aria-hidden />Disconnect</button>
        </div>
        {rotating && (
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-sm">Use this if a device is lost or the secret may have leaked. The script switches to the new secret immediately; your other devices will ask for it.</p>
            <NewSecret value={rotating.secret} />
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={rotating.saved} onChange={(e) => setRotating({ ...rotating, saved: e.target.checked })} />I saved the new secret in my password manager.</label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary" disabled={!rotating.saved || !!busy} onClick={() => void run('rotate', async () => { await changeSecret(db, rotating.secret); setRotating(null); }, 'Secret changed. Enter the new one on your other devices.')}>Change secret</button>
              <button type="button" className="btn btn-ghost" onClick={() => setRotating(null)}>Cancel</button>
            </div>
          </div>
        )}
        <p className="muted mt-3 text-[13px]">On this device the secret is kept only as a signing key that can’t be read back out. It is never in the app’s code, on GitHub or in backups, and it is never sent: requests are signed.</p>
      </Card>
    );
  }

  return (
    <Card title="Connect Google Sheets & Drive">
      <p className="text-sm font-semibold">First time</p>
      <ol className="mt-1 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
        <li>Create a Google Sheet, then open <strong>Extensions › Apps Script</strong>.</li>
        <li>Replace the code with <strong>Code.gs</strong>. In Project Settings, show <strong>appsscript.json</strong> and replace it too.</li>
        <li>Tap <strong>Generate a secret</strong> below and save it in your password manager.</li>
        <li>In <strong>Project Settings › Script properties</strong>, add <code>PL_SECRET</code> with the secret as its value.</li>
        <li><strong>Deploy › New deployment › Web app</strong>: Execute as <em>Me</em>, access <em>Anyone</em>. Approve Google’s permission screen.</li>
        <li>Paste the web app URL here and connect.</li>
      </ol>
      <p className="mt-3 text-sm"><strong>Adding a device or reinstalling:</strong> paste the URL and the secret from your password manager. Nothing else is needed.</p>
      <p className="muted mt-2 text-[13px]">Step-by-step help, with the script, is in <strong>How backup and sync work</strong>, under Checks on the Backup & sync page.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => void copyFile(codeGs, 'Code.gs')}><Copy className="size-4" aria-hidden />Copy Code.gs</button>
        <button type="button" className="btn" onClick={() => void copyFile(manifestJson, 'appsscript.json')}><Copy className="size-4" aria-hidden />Copy appsscript.json</button>
        <a className="btn" href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" aria-hidden />Setup guide</a>
      </div>
      <form className="mt-4 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <Field label="Web app URL" htmlFor="g-url" error={errors.url}><input id="g-url" className="input" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
        <SecretInput id="g-secret" value={secret} onChange={setSecret} error={errors.secret} hint="From your password manager. Spaces, dashes and capitals don’t matter." />
        {!generated
          ? <button type="button" className="btn justify-start" onClick={() => { const g = generateSecret(); setGenerated(g); setSecret(g); }}><Wand2 className="size-4" aria-hidden />Generate a secret (first time only)</button>
          : <NewSecret value={generated} />}
        <Field label="Name for this device" htmlFor="g-label"><input id="g-label" className="input" maxLength={40} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
        <p className="muted text-[13px]">The sheet is readable in your Google account; it is not encrypted. Keep it and the “PocketLedger backups” folder unshared.</p>
        {problem && <ProblemBox p={problem} />}
        <button type="submit" className="btn btn-primary" disabled={unlink.busy || !!busy}>{busy === 'connect' ? 'Connecting…' : 'Connect'}</button>
      </form>
    </Card>
  );
}

/** Shown when this device must enter the secret again (it was changed, or after updating). */
export function SecretCard() {
  const s = useSync();
  const { toast } = useUI();
  const [secret, setSecret] = useState('');
  const [generated, setGenerated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  if (!s.connection || s.syncStatus !== 'secret') return null;
  const legacy = !!s.connection.legacy;
  const copyFile = async (text: string, name: string) => {
    if (await copy(text)) toast(`${name} copied`);
    else toast('Couldn’t copy here. Open the setup guide instead.', { tone: 'error' });
  };
  const save = async () => {
    if (!validSecret(secret) || busy) return setProblem({ title: 'That isn’t a PocketLedger secret', steps: ['Paste the long code in groups of four from your password manager.'] });
    setBusy(true);
    setProblem(null);
    try {
      await reauthorize(getDb(), secret);
      setSecret('');
      toast('Secret accepted. Sync continues.');
      await s.syncNow().catch(() => undefined);
    } catch (e) {
      const p = problemFor(e);
      if (p) setProblem(p);
      else toast(errText(e, 'Couldn’t check the secret.'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={legacy ? 'One-time update: signed requests' : 'Enter your secret on this device'}>
      {legacy ? (
        <>
          <p className="text-sm">PocketLedger now signs every request instead of sending your secret, so your script needs a one-time update. Your data here and in the sheet is safe; sync waits until this is done.</p>
          <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-sm">
            <li><strong>On your first device only:</strong> generate a secret below and save it in your password manager. (Already did this on another device? Use that secret instead.)</li>
            <li>In Apps Script: paste the latest <strong>Code.gs</strong> and <strong>appsscript.json</strong>, add <code>PL_SECRET</code> with the secret in <strong>Project Settings › Script properties</strong>, then <strong>Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy</strong>.</li>
            <li>Enter the secret here, and on each of your other devices.</li>
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => void copyFile(codeGs, 'Code.gs')}><Copy className="size-4" aria-hidden />Copy Code.gs</button>
            <button type="button" className="btn" onClick={() => void copyFile(manifestJson, 'appsscript.json')}><Copy className="size-4" aria-hidden />Copy appsscript.json</button>
            <a className="btn" href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" aria-hidden />Setup guide</a>
          </div>
        </>
      ) : (
        <p className="text-sm">Sync is waiting: this device needs your secret again (it was changed on another device). Your data here is safe.</p>
      )}
      <form className="mt-3 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <SecretInput id="r-secret" value={secret} onChange={setSecret} hint="From your password manager." />
        {legacy && (!generated
          ? <button type="button" className="btn justify-start" onClick={() => { const g = generateSecret(); setGenerated(g); setSecret(g); }}><Wand2 className="size-4" aria-hidden />Generate a secret</button>
          : <NewSecret value={generated} />)}
        {problem && <ProblemBox p={problem} />}
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Continue syncing'}</button>
      </form>
    </Card>
  );
}

/* ---------------- a decision only you can make ---------------- */

function PreviewBox({ p }: { p: SheetPreview }) {
  const c = p.counts;
  return (
    <div className="rounded-2xl border border-line p-3 text-sm">
      <p className="font-semibold">In your sheet (checked: the books balance)</p>
      <ul className="tnum mt-1 flex flex-col gap-0.5">
        <li>{c.transactions} transactions{c.inTrash ? ` (+${c.inTrash} in Deleted)` : ''}</li>
        <li>{c.accounts} accounts, including {c.cards} credit card{c.cards === 1 ? '' : 's'} and {c.loans} loan{c.loans === 1 ? '' : 's'}</li>
        <li>{c.budgets} budget{c.budgets === 1 ? '' : 's'} and {c.goals} savings goal{c.goals === 1 ? '' : 's'}</li>
        <li className="muted">Data set {shortId(p.remote.datasetId)} · cloud revision {p.remote.seq}</li>
      </ul>
    </div>
  );
}

export function HoldCard() {
  const s = useSync();
  const L = useLedger();
  const { toast, confirm } = useUI();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const hold = s.sync?.hold;
  const conn = s.connection;
  if (!hold || !conn) return null;
  const db = getDb();
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
    } catch (e) {
      toast(errText(e, 'That didn’t work. Your data here is unchanged.'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const review = () => run(async () => setPreview(await previewSheet(db, conn)));
  const download = async (hasOwn: boolean) => {
    if (!preview) return;
    const ok = await confirm(hasOwn
      ? { title: 'Use the sheet’s data on this device?', message: 'Everything on this device is replaced by the sheet’s data shown above. A safety copy of this device’s data is kept so you can undo it.', confirmLabel: 'Use the sheet', danger: true, requireText: 'REPLACE' }
      : { title: 'Download your data to this device?', message: 'The sheet’s data shown above becomes this device’s data, and sync starts.', confirmLabel: 'Download' });
    if (ok) await run(async () => { await adoptSheet(db, conn, { preview }); setPreview(null); }, 'This device now matches the sheet');
  };
  const replaceTheSheet = async () => {
    const ok = await confirm({ title: 'Replace the sheet with this device’s data?', message: 'The sheet will match this device exactly. Records that are only in the sheet are marked “Removed” (their rows stay). Other devices will receive this data on their next sync, and anything they changed meanwhile comes back as a conflict for you to choose.', confirmLabel: 'Replace the sheet', danger: true, requireText: 'REPLACE' });
    if (ok) await run(() => replaceSheet(db, conn), 'The sheet now matches this device');
  };
  const exportFirst = () => run(async () => {
    if (!(await confirm(PLAIN_BACKUP_WARNING))) return;
    if ((await downloadBackup(L.today)) === 'saved') toast('Backup file saved');
  });

  let title: string, body: ReactNode, actions: ReactNode;
  if (hold.reason === 'download') {
    title = 'Your sheet has data';
    body = <>This device has no data of its own. Review what’s in the sheet; nothing is downloaded until you confirm.</>;
    actions = preview
      ? <><PreviewBox p={preview} /><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download(false)}>Download to this device</button></>
      : <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void review()}>{busy ? 'Checking the sheet…' : 'Review the sheet’s data'}</button>;
  } else if (hold.reason === 'choose') {
    title = hold.otherDataset ? 'This sheet holds a different data set' : 'Your sheet already has data';
    body = <>{hold.otherDataset ? 'The sheet belongs to a different PocketLedger data set than this device. ' : ''}The sheet holds {hold.sheetRecords} records and this device has its own. Nothing is merged. You can save a backup of this device first, then choose which data to keep.</>;
    actions = <>
      <button type="button" className="btn" disabled={busy} onClick={() => void exportFirst()}>Download a backup of this device first</button>
      {preview ? <><PreviewBox p={preview} /><button type="button" className="btn" disabled={busy} onClick={() => void download(true)}>Use the sheet’s data here</button></>
        : <button type="button" className="btn" disabled={busy} onClick={() => void review()}>{busy ? 'Checking the sheet…' : 'Review the sheet’s data'}</button>}
      <button type="button" className="btn" disabled={busy} onClick={() => void replaceTheSheet()}>Replace the sheet with this device’s data</button>
    </>;
  } else if (hold.reason === 'deletes') {
    title = 'Sync paused before removing records';
    body = <>This sync would mark {hold.count} records as removed in your sheet. If you meant to delete them, continue. If not, review the sheet’s data instead.</>;
    actions = <><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => s.syncNow({ confirmDeletes: true }), 'Synced')}>Remove them from the sheet</button>
      {preview ? <><PreviewBox p={preview} /><button type="button" className="btn" disabled={busy} onClick={() => void download(true)}>Use the sheet’s data here</button></> : <button type="button" className="btn" disabled={busy} onClick={() => void review()}>Review the sheet’s data</button>}</>;
  } else if (hold.reason === 'restored') {
    title = 'You restored a backup on this device';
    body = <>Automatic sync is paused so the restore doesn’t reach your sheet (and your other devices) by surprise.</>;
    actions = <><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => s.syncNow({ confirmRestored: true, confirmDeletes: true }), 'The sheet now matches this device')}>Update the sheet to match</button>
      {preview ? <><PreviewBox p={preview} /><button type="button" className="btn" disabled={busy} onClick={() => void download(true)}>Use the sheet’s data instead</button></> : <button type="button" className="btn" disabled={busy} onClick={() => void review()}>Review the sheet’s data</button>}</>;
  } else {
    title = 'Sync paused: sample data';
    body = <>Sample records never go to your sheet. Remove the sample data (Settings) to start syncing.</>;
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
      <p className="muted mb-3 text-[13px]">These records changed both here and on another device, or one device deleted something the other still uses. Neither version was overwritten. Pick the one to keep for each; the other is kept as a recovery copy in Sync history, so you can bring it back. Everything else keeps syncing.</p>
      <ul className="flex flex-col gap-3">
        {s.conflicts.map((c) => (
          <li key={c.key} className="rounded-2xl border border-line p-3">
            <p className="text-[13px] font-semibold">{c.tab.replace(/s$/, '')}</p>
            <div className="mt-2 grid gap-2 text-sm">
              <div className="rounded-xl bg-chip p-2"><span className="muted block text-[12px]">On this device</span>{describeRecord(c.tab, c.localJson)}<ReceiptVersion json={c.localJson} /></div>
              <div className="rounded-xl bg-chip p-2"><span className="muted block text-[12px]">In the sheet{c.remote.updated ? ` · ${fmt.time(c.remote.updated)}` : ''}</span>{c.remote.damaged ? 'Damaged in the sheet (can’t be used)' : describeRecord(c.tab, c.remote.del ? null : c.remote.json)}{!c.remote.damaged && !c.remote.del && <ReceiptVersion json={c.remote.json} />}</div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={!!busy} onClick={() => void act(c.key, () => keepLocalVersion(db, c.key, { reviewed: c }), 'Kept this device’s version')}>Keep this device’s</button>
              {!c.remote.damaged && <button type="button" className="btn" disabled={!!busy} onClick={() => void act(c.key, () => takeRemoteVersion(db, c.key, c), 'Using the sheet’s version')}>Use the sheet’s</button>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------- Drive backups ---------------- */

export function DriveCard() {
  const disable = useAction();
  const s = useSync();
  const { toast, confirm } = useUI();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [saved, setSaved] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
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
    if (!ok) return;
    await disableDailyBackups(db);
    toast('Daily backups turned off');
  };

  const turnOff = <button type="button" className="btn" disabled={busy || disable.busy} onClick={() => void disable.run(off)}>Turn off</button>;
  // Keep cleanup reachable even if disconnect succeeded but forgetting the backup key failed.
  if (!s.connection) return on ? <Card title="Daily encrypted backups">Remove the remaining backup key on this device. {turnOff}</Card> : null;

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
          <button type="button" className="btn" disabled={disable.busy} onClick={() => setOpen(true)}>Change password</button>
          {turnOff}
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
  const [all, setAll] = useState(false);
  if (!s.connection) return null;
  const conn = s.connection;
  const db = getDb();
  const shown = files && !all ? files.slice(0, 2) : files ?? [];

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
          {shown.map((f) => (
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
      {files && <ShowMore hidden={files.length - shown.length} all={all} onToggle={() => setAll((v) => !v)} />}
      <p className="muted mt-3 text-[13px]">Drive keeps the last 30 daily backups, plus one a week for 12 weeks and one a month for 12 months. Every backup is downloaded, checked against Drive’s checksum, decrypted and fully validated before anything here changes. A safety copy of this device’s data is kept first.</p>
    </Card>
  );
}
