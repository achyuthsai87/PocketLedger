import { useEffect, useState } from 'react';
import { FileJson, FileSpreadsheet, FileText, History, Lock } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { throughToday } from '@/domain/analytics';
import { customPeriod, isISODate, periodContaining, shiftPeriod, type Period } from '@/domain/dates';
import { useUI } from '@/app/ui';
import { Card, Field } from '@/components/ui';
import { readUpgradeSnapshot } from '@/data/upgradeSnapshot';
import { downloadBackup, downloadCsv, downloadEncryptedBackup, downloadStatement, downloadUpgradeSnapshot, PLAIN_BACKUP_WARNING } from './actions';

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

type Kind = 'enc' | 'json' | 'csv' | 'pdf';
type Range = 'this' | 'last' | 'three' | 'year' | 'custom';

const KINDS: { id: Kind; label: string; hint: string; button: string }[] = [
  { id: 'enc', label: 'Password-protected backup (.json)', button: 'Encrypt and save', hint: 'Everything, encrypted on this device with AES-256-GCM. The password is never stored. If you forget it, the file can’t be opened.' },
  { id: 'pdf', label: 'Statement (.pdf)', button: 'Export statement', hint: 'A printable report for a period: totals, spending and income by category, balances at the end and every posted transaction.' },
  { id: 'csv', label: 'Transactions spreadsheet (.csv)', button: 'Export CSV', hint: 'Every transaction ever recorded, one row per debit or credit line, for Excel, Numbers or Google Sheets.' },
  { id: 'json', label: 'Backup file, not encrypted (.json)', button: 'Save backup', hint: 'Everything, readable by anyone who gets the file. Prefer the password-protected backup for the cloud or a shared computer.' },
];

/** One card for every file you can take away: pick what, (for a statement) which period, then one button. */
export function FileBackupCard() {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const { busy, run } = useRun();
  const [kind, setKind] = useState<Kind>('enc');
  const [range, setRange] = useState<Range>('last');
  const [from, setFrom] = useState(() => shiftPeriod(periodContaining('month', L.today, L.prefs), -1, L.prefs).start);
  const [to, setTo] = useState(L.today);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [safety, setSafety] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readUpgradeSnapshot().then((s) => { if (live) setSafety(s ? s.savedAt.slice(0, 10) : null); });
    return () => { live = false; };
  }, []);

  const month = periodContaining('month', L.today, L.prefs);
  const year = L.today.slice(0, 4);
  const periods: Record<Exclude<Range, 'custom'>, { label: string; period: Period }> = {
    this: { label: 'This month', period: month },
    last: { label: 'Last month', period: shiftPeriod(month, -1, L.prefs) },
    three: { label: 'Last 3 months', period: customPeriod(shiftPeriod(month, -2, L.prefs).start, month.end) },
    year: { label: `This year (${year})`, period: customPeriod(`${year}-01-01`, `${year}-12-31`) },
  };
  const customOk = isISODate(from) && isISODate(to);
  const chosen = range === 'custom' ? (customOk ? customPeriod(from, to) : null) : periods[range].period;
  const spec = KINDS.find((k) => k.id === kind)!;

  const exportNow = () => run(kind, async () => {
    if (kind === 'enc') {
      if (pw.length < 8) throw new Error('Use a password of at least 8 characters.');
      if (pw !== pw2) throw new Error('The passwords don’t match.');
      if ((await downloadEncryptedBackup(L.today, pw)) === 'saved') { setPw(''); setPw2(''); toast('Encrypted backup saved'); }
    } else if (kind === 'json') {
      if (!(await confirm(PLAIN_BACKUP_WARNING))) return;
      if ((await downloadBackup(L.today)) === 'saved') toast('Backup file saved');
    } else if (kind === 'csv') {
      await downloadCsv(L.today);
    } else {
      if (!chosen) throw new Error('Choose a start and end date.');
      if (chosen.start > L.today) throw new Error('Choose a start date that isn’t in the future.');
      // Like every other screen, a statement stops at today: entries dated later haven't happened yet.
      const period = throughToday(chosen, L.today);
      const periodLabel = `${fmt.date(period.start, 'medium')} to ${fmt.date(period.end, 'medium')}`;
      const r = await downloadStatement(L.state, period, L.base, { owner: L.settings.ownerName, locale: L.settings.locale, periodLabel, generatedOn: fmt.date(L.today, 'medium'), date: (d) => fmt.date(d, period.start.slice(0, 4) === period.end.slice(0, 4) ? 'short' : 'medium') });
      if (r === 'saved') toast('Statement saved');
    }
  });

  return (
    <Card title="Export">
      <div className="flex flex-col gap-3">
        <Field label="What to export" htmlFor="export-kind" hint={spec.hint}>
          <select id="export-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </Field>
        {kind === 'pdf' && (
          <>
            <Field label="Period" htmlFor="export-range" hint={`In ${L.base}. Pending transactions are left out.`}>
              <select id="export-range" className="input" value={range} onChange={(e) => setRange(e.target.value as Range)}>
                {Object.entries(periods).map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}
                <option value="custom">Choose dates…</option>
              </select>
            </Field>
            {range === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="From" htmlFor="export-from"><input id="export-from" type="date" className="input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
                <Field label="To" htmlFor="export-to"><input id="export-to" type="date" className="input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
              </div>
            )}
          </>
        )}
        {kind === 'enc' && (
          <>
            <Field label="Password (at least 8 characters)" htmlFor="pw1"><input id="pw1" type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
            <Field label="Repeat password" htmlFor="pw2"><input id="pw2" type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          </>
        )}
        <button type="button" className="btn btn-primary" disabled={!!busy || (kind === 'pdf' && !chosen)} onClick={() => void exportNow()}>
          {kind === 'enc' ? <Lock className="size-4" aria-hidden /> : kind === 'pdf' ? <FileText className="size-4" aria-hidden /> : kind === 'csv' ? <FileSpreadsheet className="size-4" aria-hidden /> : <FileJson className="size-4" aria-hidden />}
          {busy === kind ? (kind === 'enc' ? 'Encrypting…' : 'Preparing…') : spec.button}
        </button>
      </div>
      {safety && (
        <div className="mt-3 border-t border-line pt-3">
          <button type="button" className="btn justify-start" disabled={!!busy} onClick={() => void run('safety', async () => { await downloadUpgradeSnapshot(); })}><History className="size-4" aria-hidden />Copy saved before the last update ({safety})</button>
          <p className="muted mt-1 text-[13px]">The app keeps one automatic copy of your data from just before it last upgraded its storage. It is a normal backup file you can restore from.</p>
        </div>
      )}
      {(kind === 'enc' || kind === 'json') && <p className="muted mt-3 text-[13px]">A backup holds every account, transaction (with its debit and credit lines), category, card statement, budget, goal and setting, with a checksum so damage is detected before restoring. Files are made on this device; nothing is uploaded.</p>}
    </Card>
  );
}
