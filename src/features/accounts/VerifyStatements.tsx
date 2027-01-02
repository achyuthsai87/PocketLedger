import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import './statement.css';
import { ChevronRight, FileUp } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Page } from '@/components/ui';
import { accountBalance } from '@/domain/ledger';
import { toInputString } from '@/domain/money';
import type { Account } from '@/domain/types';
import type { DateOrder } from '@/data/import/values';
import { RuleSheet } from '@/features/recurring/RuleSheet';
import { eligible, lastReview, needsReview, period, reviewKey } from './statementReview';
import { bookLines, compare, loadStatement, parseLines, type BookLine, type Line, type Source } from './statement';

const message = (e: unknown) => e instanceof Error ? e.message : 'Could not read this statement.';

export default function VerifyStatements() {
  const L = useLedger();
  const fmt = useFmt();
  const navigate = useNavigate();
  const {accountId} = useParams();
  const accounts = L.state.accounts.filter(eligible);
  const account = accounts.find(a => a.id === accountId);
  if (account) return <Upload key={account.id} account={account} />;
  return <Page title="Verify statements" back="/accounts">
      <div className="flex flex-col gap-3">
        <p className="muted">Choose an account to compare its statement with your entries on this device.</p>
        <div className="card">{accounts.map(a => {
          const reviewed = lastReview(a);
          const {end} = period(a,L.today);
          return <button key={a.id} className="flex min-h-16 w-full items-center gap-3 border-t border-line text-left first:border-t-0" onClick={() => navigate('/accounts/verify/' + encodeURIComponent(a.id))}>
            <span className="min-w-0 flex-1 break-words font-semibold">{a.name}
              <span className="muted block text-sm font-normal">{reviewed ? 'Reviewed through ' + fmt.date(reviewed,'medium') : a.currencyCode}</span>
            </span>
            {needsReview(a,L.today,L.settings.timeZone) && <span className="text-sm text-warn">Due {fmt.date(end,'short')}</span>}
            <ChevronRight className="size-4 text-ink2" />
          </button>;
        })}</div>
        {!accounts.length && <p>Add a checking, savings or credit card account first.</p>}
      </div>
  </Page>;
}

function Upload({account}: {account: Account}) {
  const [params,setParams] = useSearchParams();
  const navigate = useNavigate();
  const L = useLedger();
  const fmt = useFmt();
  const picker = useRef<HTMLInputElement>(null);
  const [source,setSource] = useState<Source>();
  const [fileName,setName] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [order,setOrder] = useState<DateOrder>('auto');
  const [reverse,setReverse] = useState(false);
  const [range,setRange] = useState(() => period(account,L.today));
  const currency = account.currencyCode;
  const result = useMemo(() => {
    if (!source) return {};
    try { return {lines:parseLines(source.rows,currency,order,reverse)}; }
    catch (e) { return {error:message(e)}; }
  },[source,currency,order,reverse]);
  async function choose(file: File) {
    setBusy(true);
    setName(file.name);
    setSource(undefined);
    setError('');
    setReverse(false);
    setOrder('auto');
    try { setSource(await loadStatement(file)); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  const lines = result.lines;
  const outside = lines && (lines[0]!.date < range.start || lines.at(-1)!.date > range.end);
  if (params.get('section') === 'review' && lines && !outside && range.start && range.end && range.end <= L.today) {
    return <Page title="Statement review" back={'/accounts/verify/' + encodeURIComponent(account.id)}>
      <div className="statement-review">
        <Review account={account} lines={lines} {...range} closing={source?.closing}
          back={() => navigate(-1)} finish={() => navigate(-2)} />
      </div>
    </Page>;
  }
  return <Page title={account.name} back="/accounts/verify">
    <div className="card flex flex-col gap-4 py-4">
    <p className="muted">Compare dates, merchants and amounts in {currency}. Your file stays on this device.</p>
    <div className="grid grid-cols-2 gap-2">
      {(['start','end'] as const).map(key => <label key={key} className="min-w-0 text-sm">{key === 'start' ? 'From' : 'Through'}
        <input type="date" className="input min-w-0" value={range[key]} max={L.today} onChange={e => setRange({...range,[key]:e.target.value})} />
      </label>)}
    </div>
    <input hidden ref={picker} type="file" accept=".csv,.xlsx,.ofx,.qfx" onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void choose(file);
    }} />
    <button className="btn btn-primary" disabled={busy} onClick={() => picker.current?.click()}><FileUp className="size-5" />{busy ? 'Reading…' : source ? 'Change file' : 'Choose statement'}</button>
    <p className="muted break-all text-sm">{fileName || 'CSV, XLSX, OFX or QFX · Up to 16 MB'}</p>
    {source?.account && <p>File account · {source.account}</p>}
    {source?.notes.map((note,i) => <p key={i} className="text-sm text-warn">{note}</p>)}
    {source && !/\.(ofx|qfx)$/i.test(fileName) && <>
      <label>Date format<select className="input" value={order} onChange={e => setOrder(e.target.value as DateOrder)}>
        <option value="auto">Detect automatically</option><option value="dmy">Day first</option><option value="mdy">Month first</option>
      </select></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={reverse} onChange={e => setReverse(e.target.checked)} />Treat positive amounts as purchases when the file omits the type</label>
    </>}
    {(error || result.error) && <p role="alert" className="text-warn">{error || result.error}</p>}
    {lines && <>
      <p>{lines.length} {lines.length === 1 ? 'entry' : 'entries'} · {fmt.date(lines[0]!.date,'medium')} – {fmt.date(lines.at(-1)!.date,'medium')}</p>
      <p className="muted text-sm">Check the account and dates. Purchases should be negative.</p>
      {lines.slice(0,3).map((l,i) => <p key={i} className="break-words text-sm">{l.name} · {fmt.money(l.amount,currency)}</p>)}
      {outside && <button className="btn btn-ghost" onClick={() => setRange({start:lines[0]!.date,end:lines.at(-1)!.date})}>Use file dates</button>}
      {range.end > L.today && <p role="alert">Choose a period ending today or earlier.</p>}
      <button className="btn btn-primary" disabled={outside || !range.start || !range.end || range.end > L.today} onClick={() => setParams({section:'review'})}>Compare with {account.name}</button>
    </>}
  </div></Page>;
}

function Review({account,lines,start,end,closing,back,finish}: {
  account: Account; lines: Line[]; start: string; end: string; closing?: number; back: () => void; finish: () => void;
}) {
  const L = useLedger();
  const fmt = useFmt();
  const {openSheet,toast} = useUI();
  const [rule,setRule] = useState('');
  const [limit,setLimit] = useState(40);
  const money = (n:number) => fmt.money(n,account.currencyCode);
  const [confirmed,setConfirmed] = useState(new Map<Line,string>());
  const comparison = useMemo(() => {
    try { return compare(lines,bookLines(L.state,account.id),start,end,confirmed); }
    catch (e) { return message(e); }
  },[lines,L.state,account.id,start,end,confirmed]);
  if (typeof comparison === 'string') return <div><p role="alert">{comparison}</p><button className="btn btn-ghost" onClick={back}>Change statement</button></div>;
  const {results,remaining} = comparison;
  const matched = results.filter(r => r.status === 'Matched');
  const issues = results.filter(r => r.status !== 'Matched');
  const balance = accountBalance(account,L.state,{asOf:end});
  const mismatch = closing !== undefined && closing !== balance;
  const describe = (line:Line) => <div className="flex justify-between gap-2 py-1">
    <span className="min-w-0 break-words">{line.name || 'No merchant'}<span className="muted block text-sm">{fmt.date(line.date,'medium')}</span></span>
    <span className="tnum font-semibold">{money(line.amount)}</span>
  </div>;
  function entry(b: BookLine, line?: Line) {
    const linked = L.recurring.find(r => r.handled.some(h => h.entryId === b.id));
    const increase = line && linked?.kind === 'expense' ? b.amount - line.amount : 0;
    return <div key={b.id} className="rounded-2xl bg-chip p-3">
      <p className="muted text-sm">{b.pending ? 'Pending in PocketLedger' : 'PocketLedger'}</p>
      {describe(b)}
      {increase > 0 && <p className="text-sm text-warn">Possible increase of {money(increase)}{linked?.frequency === 'monthly' && ` per month · ${money(increase*12)} per year`}</p>}
      {line && line.amount === b.amount && !b.pending && confirmed.get(line) === b.id &&
        <button className="block min-h-11 text-accent" onClick={() => {
          const next = new Map(confirmed);
          next.delete(line);
          setConfirmed(next);
        }}>Undo confirmation</button>}
      <button className="min-h-11 text-accent"  onClick={() => openSheet({kind:'entry',editId:b.id})}>Edit entry</button>
      {linked && <button className="ml-4 min-h-11 text-accent" onClick={() => setRule(linked.id)}>Edit recurring bill</button>}
    </div>;
  }
  function complete() {
    try {
      if (lastReview(account) < end) localStorage.setItem(reviewKey(account),end);
      toast('Review recorded on this device');
      finish();
    } catch { toast('Could not save review status'); }
  }
  return <div className="flex flex-col gap-3">
    <p className="muted text-sm">{account.name} · {fmt.date(start,'short')} – {fmt.date(end,'medium')}</p>
    <p className="font-semibold">{lines.length} checked · {matched.length} matched · {issues.length} to review</p>
    <p className="muted text-sm">Matches use the merchant and signed amount within three days. Nothing is added automatically.</p>
    {closing !== undefined && <p className={mismatch ? 'text-warn' : ''}>Bank closing balance {money(closing)} · Ledger {balance === null ? 'unavailable' : money(balance)}</p>}
    {issues.slice(0,limit).map(({line,status,choices},i) => <div key={i} className="card flex flex-col gap-2 py-3">
      <p className="text-sm font-semibold text-warn">{status}</p>
      {describe(line)}
      {choices.slice(0,10).map(b => <div key={b.id}>
        {entry(b,line)}
        {line.amount === b.amount && !b.pending && <button className="min-h-11 font-semibold text-accent"
          onClick={() => setConfirmed(new Map(confirmed).set(line,b.id))}>Confirm match</button>}
      </div>)}
      {choices.length > 10 && <p>Showing 10 of {choices.length} possible entries.</p>}
      {!choices.length && <button className="btn btn-ghost" onClick={() => openSheet({kind:'entry',init:{
        manual:true, fromStatement:true, transactionTitle:line.name.slice(0,120), date:line.date, amount:toInputString(Math.abs(line.amount),account.currencyCode), accountId:account.id,
        ...(line.amount < 0 ? {mode:'expense',merchant:line.name.slice(0,80)} : {mode:'income',payer:line.name.slice(0,80)})
      }})}>Review new entry</button>}
    </div>)}
    <details><summary className="min-h-11 cursor-pointer">Unpaired ledger entries · {remaining.length}</summary>
      <div className="flex flex-col gap-2">{remaining.slice(0,limit).map(b => entry(b))}</div>
    </details>
    <details><summary className="min-h-11 cursor-pointer">Matched · {matched.length}</summary>
      {matched.slice(0,limit).map(({line,choices},i) => <div className="mb-3" key={i}>{describe(line)}{entry(choices[0]!,line)}</div>)}
    </details>
    {Math.max(remaining.length,matched.length,issues.length) > limit && <button className="btn btn-ghost" onClick={() => setLimit(limit+40)}>Show more</button>}
    <p className="muted text-sm">Record this period as reviewed on this device. Differences stay unchanged.</p>
    <button className="btn btn-primary" onClick={complete}>{issues.length || remaining.length || mismatch ? 'Finish with differences' : 'Mark reviewed'}</button>
    {rule && <RuleSheet id={rule} onClose={() => setRule('')} />}
  </div>;
}
