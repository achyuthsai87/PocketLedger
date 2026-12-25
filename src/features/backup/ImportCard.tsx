import { useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card } from '@/components/ui';
import { getDb } from '@/data/db';
import { commitImport } from '@/data/import/commit';
import { fields, suggest, type Mapping } from '@/data/import/fields';
import type { Options, Plan } from '@/data/import/plan';
import { knownType, type DateOrder, type DecimalMark } from '@/data/import/values';
import { formatMoney, SUPPORTED_CURRENCIES } from '@/domain/money';

interface Source { name: string; count: number; cols: string[]; sample: Record<string,string>; choices: Record<string,string[]> }
const labels: Record<keyof Mapping,string> = {
  date: 'Date', amount: 'Amount', debit: 'Money out', credit: 'Money in', type: 'Type', account: 'Account', to: 'Transfer destination', toAmount: 'Amount received',
  category: 'Category', currency: 'Currency', merchant: 'Payee', notes: 'Notes', description: 'Description', id: 'ID for duplicate checks',
};
const typeLabels = { income: 'Income', expense: 'Expense', refund: 'Refund', transfer: 'Transfer', transferout: 'Transfer out', transferin: 'Transfer in', adjustment: 'Balance adjustment', skip: 'Leave out' };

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
    <summary>Review transactions and opening balances</summary>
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

export function ImportCard() {
  const { settings } = useLedger();
  const { confirm, toast } = useUI();
  const worker = useRef<Worker | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [sources,setSources] = useState<Source[]>([]);
  const [options,setOptions] = useState<Options>();
  const [plan,setPlan] = useState<Plan>();
  const [error,setError] = useState('');
  const [app,setApp] = useState('');
  const [busy,setBusy] = useState(false);
  const source = sources.find(s => s.name === options?.table);
  const unknownTypes = options?.mapping.type ? (source?.choices[options.mapping.type] ?? []).filter(v => !knownType(v)) : [];

  function stop() {
    window.clearTimeout(timer.current);
    worker.current?.terminate();
    worker.current = null;
  }
  useEffect(() => () => stop(), []);
  function clear() {
    stop();
    setBusy(false);
    setOptions(undefined);
    setSources([]);
    setApp('');
    setPlan(undefined);
    setError('');
  }
  function change(next: Options) {
    setPlan(undefined);
    setError('');
    setOptions(next);
  }
  function select(s: Source) {
    const mapping = suggest(s.cols);
    change({ table: s.name, mapping, currency: settings.baseCurrency, minor: /minor$/i.test(mapping.amount), fallback: 'Imported' });
  }
  function send(data: {file: File} | {options: Options}) {
    setBusy(true);
    setError('');
    timer.current = window.setTimeout(() => { clear(); setError('Reading timed out. Try a smaller export.'); }, 30000);
    worker.current!.postMessage(data);
  }
  function read(file: File) {
    clear();
    try {
      const w = new Worker(new URL('../../data/import/import.worker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      w.onerror = () => { clear(); setError('Could not open the import reader. Try again with a smaller file.'); };
      w.onmessage = ({ data }: MessageEvent<{ app?: string; tables?: Source[]; plan?: Plan; error?: string }>) => {
        window.clearTimeout(timer.current);
        setBusy(false);
        if (data.error) setError(data.error);
        if (data.tables) {
          setSources(data.tables);
          setApp(data.app ?? '');
          select(data.tables.find(s => /^transactions?$/i.test(s.name)) ?? data.tables[0]!);
        }
        if (data.plan) setPlan(data.plan);
      };
      send({ file });
    } catch { clear(); setError('Cannot start the file reader.'); }
  }
  async function save(p: Plan) {
    setBusy(true);
    try {
      if (!await confirm({ title: 'Add imported transactions?', message: `Add ${p.count} transactions in ${p.state.accounts.length} new accounts.${p.leftOut ? ` ${p.leftOut} records are left out.` : ''} This replaces your previous undo copy and pauses connected sheet sync. Only the mapped data shown will be added. ${p.duplicates} possible duplicates will be kept.`, confirmLabel: 'Import', requireText: 'IMPORT' })) return;
      await commitImport(getDb(),p);
      clear();
      toast('Transactions imported. You can undo this in Backup & sync.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.'); }
    finally { setBusy(false); }
  }
  return <Card title="Import from another app">
    <p className="muted mb-3 text-sm">Add transactions in new accounts from a CSV, Excel, JSON, SQLite, QIF or OFX export. The file is read on this device and never uploaded. Up to 16 MiB and 25,000 rows.</p>
    <details className="mb-3 text-sm"><summary>Which apps work?</summary>
      <p className="muted mt-1">Recognized without matching columns: Cashew, Money Manager, Wallet by BudgetBakers, Spendee, Monefy, 1Money, Bluecoins, Ivy Wallet, Money Lover, AndroMoney, YNAB, Actual, Mint, Monarch and Firefly III, plus QIF and OFX or QFX bank files. For any other app, choose which column is which. In your old app, look for Export, not Backup: many backups can only be opened by the app that made them.</p>
    </details>
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
      <input type="file" aria-label="Choose another app’s export" className="input" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) read(file);
      }} />
      {source && options && <>
        {app && <p role="status" className="text-sm"><strong>{app} export recognized.</strong> The columns are already matched, so you can go straight to Preview import.</p>}
        <label>Transactions table<select className="input" value={source.name} onChange={e => select(sources.find(s => s.name === e.target.value)!)}>
          {sources.map(s => <option value={s.name} key={s.name}>{s.name} ({s.count})</option>)}
        </select></label>
        <p className="text-sm">Match columns using the first record. Choose one amount column, or money out and money in. Without a type, negative amounts are expenses and positive amounts are income. A destination marks a transfer.</p>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(fields) as (keyof Mapping)[]).map(k => <label key={k} className="min-w-0 text-sm">{labels[k]}
            <select className="input" value={options.mapping[k]} onChange={e => change({ ...options, mapping: { ...options.mapping, [k]: e.target.value } })}>
              <option value="">{k === 'date' ? 'Choose column' : 'None'}</option>
              {source.cols.map(c => <option key={c} value={c}>{c} · {source.sample[c]?.slice(0,40)}</option>)}
            </select>
          </label>)}
        </div>
        {unknownTypes.map(v => <label key={v}>What does type “{v.slice(0,40)}” mean?<select className="input" value={options.types?.[v] ?? ''} onChange={e => {
          const types = { ...options.types };
          if (e.target.value) types[v] = e.target.value as keyof typeof typeLabels;
          else delete types[v];
          change({ ...options, types });
        }}>
          <option value="">Choose</option>
          {Object.entries(typeLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>)}
        <div className="grid grid-cols-2 gap-2">
          <label className="min-w-0 text-sm">Date order<select className="input" value={options.dateOrder ?? 'auto'} onChange={e => change({ ...options, dateOrder: e.target.value as DateOrder })}>
            <option value="auto">Detect</option><option value="dmy">Day first (24/12/2026)</option><option value="mdy">Month first (12/24/2026)</option>
          </select></label>
          <label className="min-w-0 text-sm">Decimal mark<select className="input" value={options.decimal ?? 'auto'} onChange={e => change({ ...options, decimal: e.target.value as DecimalMark })}>
            <option value="auto">Detect</option><option value=".">Point (1,250.00)</option><option value=",">Comma (1.250,00)</option>
          </select></label>
        </div>
        {!options.mapping.account && <label>New account name<input className="input" value={options.fallback} onChange={e => change({ ...options, fallback: e.target.value })} /></label>}
        <label>Default currency<select className="input" value={options.currency} onChange={e => change({ ...options, currency: e.target.value })}>
          {SUPPORTED_CURRENCIES.map(c => <option key={c}>{c}</option>)}
        </select></label>
        <label><input type="checkbox" checked={options.minor} onChange={e => change({ ...options, minor: e.target.checked })} /> Transaction amounts are in minor units (like cents)</label>
        <label>Add to account names (optional)<input className="input" maxLength={20} placeholder="For example: (old app)" value={options.suffix ?? ''} onChange={e => change({ ...options, suffix: e.target.value })} /></label>
        <label><input type="checkbox" checked={!!options.keepExtra} onChange={e => change({ ...options, keepExtra: e.target.checked })} /> Keep unused columns in each transaction’s notes</label>
        {(options.ignoreBalances || error.includes('Balance mismatch')) && <label><input type="checkbox" checked={!!options.ignoreBalances} onChange={e => change({ ...options, ignoreBalances: e.target.checked })} /> Import even though the file’s own balances don’t match</label>}
        <button className="btn" type="button" onClick={() => { setPlan(undefined); send({ options }); }}>Preview import</button>
        {plan && <>
          <strong>{plan.count} transactions · {plan.state.accounts.length} new accounts · {plan.duplicates} possible duplicates</strong>
          <p className="text-sm">{plan.read} records read: {plan.count} transactions{plan.merged > 0 && `, ${plan.merged} joined to the other side of a transfer`}{plan.leftOut > 0 && `, ${plan.leftOut} left out`}. Dates run from {plan.first} to {plan.last}; check that these match the other app.</p>
          <p className="text-sm">All entries will be posted. Accounts default to checking with a zero opening balance. Matched {plan.reconciled} supplied closing balances. Verify all other balances manually.</p>
          <ul className="max-h-48 overflow-auto">{plan.state.accounts.map(a => <li key={a.id}>{a.name} · {a.accountType} · {a.currencyCode} {formatMoney(plan.balances.get(a.id)!,a.currencyCode)}</li>)}</ul>
          {plan.excluded.length > 0 && <p role="alert" className="break-words text-sm">Excluded from import — {plan.excluded.join(' · ')}</p>}
          {plan.notices.length > 0 && <p role="alert" className="break-words text-sm">Please check — {plan.notices.join(' · ')}</p>}
          <Review plan={plan} />
          <button type="button" className="btn btn-primary" onClick={() => void save(plan)}>Import transactions</button>
        </>}
        <button type="button" className="btn" onClick={clear}>Cancel</button>
      </>}
    </fieldset>
    {busy && <p role="status">Working…</p>}
    {error && <p role="alert" className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-bad">{error} Nothing was imported.</p>}
  </Card>;
}
