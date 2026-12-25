import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card } from '@/components/ui';
import { getDb } from '@/data/db';
import type { Answers } from '@/data/import/auto';
import { commitImport } from '@/data/import/commit';
import type { Mapping } from '@/data/import/fields';
import type { Reply, Source } from '@/data/import/import.worker';
import { withTypes, type Plan } from '@/data/import/plan';
import type { DateOrder, DecimalMark } from '@/data/import/values';
import { loadState } from '@/data/repo';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { ACCOUNT_TYPES, type AccountType } from '@/domain/types';
import { formatMoney, SUPPORTED_CURRENCIES } from '@/domain/money';
import { ImportQuestion } from './ImportQuestion';

const labels: Record<keyof Mapping,string> = {
  date: 'Date', amount: 'Amount', debit: 'Money out', credit: 'Money in', type: 'Income or expense', account: 'Account', to: 'Moved to account', toAmount: 'Amount that arrived',
  category: 'Category', currency: 'Currency', merchant: 'Shop or person', notes: 'Notes', description: 'Description', id: 'Record number',
};
/** The kinds people know, in the words they use. A finer type the file gives is kept and offered too. */
const KINDS: [AccountType,string][] = [['checking','Bank account'],['savings','Savings'],['cash','Cash'],['credit_card','Credit card'],['other_debt','Loan or debt'],['investment','Investment'],['other_asset','Something else you own']];
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const day = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function Review({ plan }: { plan: Plan }) {
  const [page, setPage] = useState(0);
  const size = 50;
  const { entries, postings, accounts, categories } = plan.state;
  const labels = useMemo(() => {
    const names = new Map([...accounts, ...categories].map(r => [r.id, r.name]));
    const lines = new Map<string, string[]>();
    for (const p of postings) {
      if (p.ledgerKind === 'equity') continue;
      const name = names.get(p.ledgerId) ?? '';
      const label = p.ledgerKind === 'account' ? name + ' ' + formatMoney(p.amountMinor, p.currencyCode) : name;
      lines.set(p.entryId, [...(lines.get(p.entryId) ?? []), label]);
    }
    return lines;
  }, [accounts, categories, postings]);
  return <details>
    <summary className="min-h-11 content-center">See every transaction</summary>
    <ol className="max-h-56 overflow-auto text-sm" key={page}>
      {entries.slice(page * size, (page + 1) * size).map(e => <li className="border-b border-line py-2" key={e.id}>
        {e.date} · {e.kind} · {labels.get(e.id)?.join(' · ')} {e.description} {e.notes}
      </li>)}
    </ol>
    {entries.length > size && <div className="flex items-center justify-between">
      <button className="btn" type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
      {page + 1} / {Math.ceil(entries.length / size)}
      <button className="btn" type="button" disabled={(page + 1) * size >= entries.length} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </details>;
}

/** For the rare file that was read wrongly. Nobody needs this to import. */
function Corrections({ reply, answers, onApply }: { reply: Reply; answers: Answers; onApply: (a: Answers) => void }) {
  const [draft,setDraft] = useState(answers);
  const source: Source | undefined = reply.sources.find(s => s.name === (draft.table ?? reply.table)) ?? reply.sources[0];
  const mapping = { ...(draft.table === answers.table ? reply.mapping : undefined), ...draft.columns } as Partial<Mapping>;
  return <details className="text-sm">
    <summary className="min-h-11 content-center text-accent">Something looks wrong?</summary>
    <div className="flex flex-col gap-3 pt-2">
      <label>Dates are written<select className="input mt-1" value={draft.dateOrder ?? 'auto'} onChange={e => setDraft({ ...draft, dateOrder: e.target.value as DateOrder })}>
        <option value="auto">Work it out</option><option value="dmy">Day first (24/12/2026)</option><option value="mdy">Month first (12/24/2026)</option>
      </select></label>
      <label>Amounts are written<select className="input mt-1" value={draft.decimal ?? 'auto'} onChange={e => setDraft({ ...draft, decimal: e.target.value as DecimalMark })}>
        <option value="auto">Work it out</option><option value=".">1,250.00</option><option value=",">1.250,00</option>
      </select></label>
      {source && <>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={draft.minor ?? reply.minor ?? false} onChange={e => setDraft({ ...draft, minor: e.target.checked })} /> Amounts are 100 times too big</label>
        {reply.sources.length > 1 && <label>Transactions are in<select className="input mt-1" value={source.name} onChange={e => setDraft({ ...draft, table: e.target.value, columns: undefined })}>
          {reply.sources.map(s => <option value={s.name} key={s.name}>{s.name} ({s.count})</option>)}
        </select></label>}
        {(Object.keys(labels) as (keyof Mapping)[]).map(k => <label key={k}>{labels[k]}
          <select className="input mt-1" value={mapping[k] ?? ''} onChange={e => setDraft({ ...draft, columns: { ...draft.columns, [k]: e.target.value } })}>
            <option value="">Not in the file</option>
            {source.columns.map(c => <option key={c.name} value={c.name}>{c.name}{c.example && ` (like ${c.example})`}</option>)}
          </select>
        </label>)}
      </>}
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={!!draft.keepExtra} onChange={e => setDraft({ ...draft, keepExtra: e.target.checked })} /> Keep everything else in each transaction’s notes</label>
      <button type="button" className="btn" onClick={() => onApply(draft)}>Read the file again</button>
    </div>
  </details>;
}

export function ImportCard() {
  const { settings } = useLedger();
  const { confirm, toast } = useUI();
  const worker = useRef<Worker | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const [answers,setAnswers] = useState<Answers>();
  const [reply,setReply] = useState<Reply>();
  const [taken,setTaken] = useState<string[]>([]);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [types,setTypes] = useState<Record<string,AccountType>>({});
  const plan = useMemo(() => reply?.plan && withTypes(reply.plan,types), [reply,types]);
  const [asked,setAsked] = useState(false);

  function stop() {
    window.clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => () => stop(), []);
  function clear() {
    stop();
    setBusy(false);
    setAnswers(undefined);
    setReply(undefined);
    setTaken([]);
    setTypes({});
    setAsked(false);
    setError('');
  }
  function send(next: Answers, file?: File) {
    setAnswers(next);
    setBusy(true);
    setError('');
    timer.current = window.setTimeout(() => { clear(); setError('Reading took too long. Try a smaller file.'); }, 30000);
    worker.current!.postMessage({ file, answers: next });
  }
  const answer = (more: Partial<Answers>) => send({ ...answers!, ...more });
  async function receive(data: Reply) {
    window.clearTimeout(timer.current);
    const mine = worker.current;
    let same: string[] = [];
    if (data.plan) {
      const existing = new Set((await loadState(getDb())).accounts.map(a => a.name.toLowerCase()));
      same = data.plan.state.accounts.map(a => a.name).filter(n => existing.has(n.toLowerCase()));
    }
    if (worker.current !== mine) return;
    setTaken(same);
    setBusy(false);
    setReply(data);
    setError(data.error ?? '');
  }
  function read(file: File) {
    clear();
    try {
      const w = new Worker(new URL('../../data/import/import.worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      w.onerror = () => { clear(); setError('The file couldn’t be opened. Try a smaller one.'); };
      w.onmessage = ({ data }: MessageEvent<Reply>) => { receive(data).catch(() => { clear(); setError('Your accounts couldn’t be checked. Reload and try again.'); }); };
      send({ currency: settings.baseCurrency },file);
    } catch { clear(); setError('The file couldn’t be opened. Reload and try again.'); }
  }
  async function save(p: Plan) {
    if (p.askType.length) {
      setAsked(true);
      document.getElementById('kind-' + p.askType[0])?.focus();
      return;
    }
    setBusy(true);
    try {
      if (!await confirm({ title: `Import ${count(p.count,'transaction')}?`, message: `They go into ${count(p.state.accounts.length,'new account')}. What you already have stays as it is, and you can undo this from Backup & sync. If you sync with a Google Sheet, syncing pauses until you review it.`, confirmLabel: 'Import' })) return;
      await commitImport(getDb(),p);
      clear();
      toast('Transactions imported. You can undo this in Backup & sync.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.'); }
    finally { setBusy(false); }
  }
  const details = plan ? [...plan.excluded,...plan.notices] : [];
  const pick = <button type="button" className={`btn w-full ${reply || error ? '' : 'btn-primary'}`} disabled={busy} onClick={() => picker.current?.click()}><FileUp className="size-5" aria-hidden />{reply || error ? 'Choose another file' : 'Choose file'}</button>;

  return <Card title="Import from another app">
    <input ref={picker} type="file" hidden aria-label="Choose another app’s export" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) read(file);
    }} />
    {!reply && <>
      <p className="muted mb-3 text-sm">Export your data from your old app, then choose that file here. PocketLedger works out the rest and shows you the result before saving. The file never leaves this device.</p>
      {pick}
      <details className="mt-1 text-sm"><summary className="min-h-11 content-center">Which apps and files work?</summary>
        <p className="muted">Cashew, Money Manager, Wallet by BudgetBakers, Spendee, Monefy, 1Money, Bluecoins, Ivy Wallet, Money Lover, AndroMoney, YNAB, Actual, Mint, Monarch and Firefly III. Most other apps and banks work too, with a CSV, Excel, JSON, SQLite, QIF or OFX file. In your old app, look for Export rather than Backup. Up to 16 MB and 25,000 transactions.</p>
      </details>
    </>}
    {busy && <p role="status" className="py-3">Reading your file…</p>}
    {error && <p role="alert" className="max-h-56 overflow-auto whitespace-pre-wrap break-words py-3 text-bad">{error} Nothing was imported.</p>}
    {reply && answers && <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3" data-import-step={reply.question ? 'question' : plan ? 'result' : 'error'}>
      {reply.question && <ImportQuestion key={JSON.stringify(reply.question)} question={reply.question} answers={answers} onAnswer={answer} />}
      {plan && taken.length > 0 && <>
        <p className="font-semibold">You already have {taken.slice(0,3).join(', ')}{taken.length > 3 && ` and ${taken.length - 3} more`}.</p>
        <p className="muted text-sm">If you’ve imported this file before, cancel, or everything will be there twice. Otherwise the imported ones get their own names.</p>
        <button type="button" className="btn btn-primary" onClick={() => answer({ suffix: answers.suffix ? `(imported ${Number(/\d+/.exec(answers.suffix)?.[0] ?? 1) + 1})` : '(imported)' })}>Add as separate accounts</button>
      </>}
      {plan && !taken.length && <>
        <div role="status">
          <p className="text-[17px] font-semibold">{count(plan.count,'transaction')} ready to import</p>
          <p className="muted text-sm">{reply.app && `From ${reply.app}. `}{day(plan.first)} to {day(plan.last)}</p>
        </div>
        <p className="text-sm">Check the balances against your old app, and that each account is the right kind. Cards and loans count as money you owe.</p>
        <ul className="divide-y divide-line">{plan.state.accounts.map(a => {
          const ask = plan.askType.includes(a.id);
          return <li key={a.id} className="py-3">
            <div className="row"><span className="min-w-0 break-words font-semibold">{a.name}</span><span className="tnum shrink-0 whitespace-nowrap font-semibold">{formatMoney(plan.balances.get(a.id)!,a.currencyCode)}</span></div>
            <select id={'kind-' + a.id} aria-label={`What kind of account is ${a.name}?`} aria-invalid={ask && asked} className="input mt-2" value={ask ? '' : a.accountType} onChange={e => setTypes({ ...types, [a.name]: e.target.value as AccountType })}>
              {ask && <option value="" disabled>Choose what this is</option>}
              {KINDS.map(([k,label]) => <option key={k} value={k}>{label}</option>)}
              {!KINDS.some(([k]) => k === a.accountType) && <option value={a.accountType}>{ACCOUNT_TYPES[a.accountType].label}</option>}
            </select>
            {ask && <p className={`mt-1 text-sm ${asked ? 'text-bad' : 'muted'}`} role={asked ? 'alert' : undefined}>This balance is below zero. Is it a credit card, a loan, or an overdrawn bank account?</p>}
          </li>;
        })}</ul>
        {plan.rules.length > 0 && <div className="text-sm">
          <p className="font-semibold">{count(plan.rules.length,'repeating payment')} will go into Plan</p>
          <ul className="muted mt-1 max-h-40 overflow-auto">{plan.rules.map(r => <li key={r.id} className="break-words">{r.name} · {formatMoney(r.amountMinor,plan.state.accounts.find(a => a.id === r.accountId)!.currencyCode)} · {FREQUENCY_LABEL[r.frequency].toLowerCase()}</li>)}</ul>
        </div>}
        {reply.accountName && <label className="text-sm">Account name<input className="input mt-1" maxLength={40} defaultValue={reply.accountName} key={reply.accountName} onBlur={e => { const v = e.target.value.trim(); if (v && v !== reply.accountName) answer({ accountName: v }); }} /></label>}
        {plan.assumedCurrency && <label className="text-sm">Your file doesn’t name its currency<select className="input mt-1" value={answers.currency} onChange={e => answer({ currency: e.target.value })}>
          {SUPPORTED_CURRENCIES.map(c => <option key={c}>{c}</option>)}
        </select></label>}
        {plan.leftOut > 0 && <p className="text-sm">{count(plan.leftOut,'record')} left out, such as pending or empty ones{plan.rules.length > 0 && ', and the next date of each repeating payment'}.</p>}
        {plan.duplicates > 0 && <p className="text-sm">{count(plan.duplicates,'transaction')} look like repeats. They’re kept, because the file lists them separately.</p>}
        <button type="button" className="btn btn-primary" onClick={() => void save(plan)}>Import</button>
        {details.length > 0 && <details className="text-sm"><summary className="min-h-11 content-center">What was changed or left out</summary>
          <ul className="muted max-h-56 list-disc overflow-auto break-words pl-5">{details.map(d => <li key={d}>{d}</li>)}</ul>
        </details>}
        <Review plan={plan} />
      </>}
      {(plan ? !taken.length : reply.error && reply.sources.length > 0) && <Corrections key={JSON.stringify([answers,reply.mapping])} reply={reply} answers={answers} onApply={send} />}
      <button type="button" className="btn" onClick={clear}>Cancel</button>
    </fieldset>}
  </Card>;
}
