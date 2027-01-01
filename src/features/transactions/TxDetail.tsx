import {readItem,itemOrder} from '@/domain/itemMemo';
import { MerchantBadge } from '../activity/MerchantBadge';
import { DriveReceipt } from './DriveReceipt';
import { TemplateButton } from '../home/Dashboard';
import { useDeleteEntry } from './useDeleteEntry';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Sheet, TxIcon, kindLabel } from '@/components/ui';
import { categoryLook } from './TxList';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { accountLine, categoryLines, entriesById, linesByEntry, LINE_CLASS_LABEL, ledgerName, lineClass, sumsByCurrency, transferParts } from '@/domain/journal';
import { displayClockTime, periodContaining } from '@/domain/dates';
import { shownName } from '@/domain/merchants';
import { expenseCharges, merchantSummary } from '@/domain/purchases';
import { impliedRate } from '@/domain/validation';
import type { Posting } from '@/domain/types';
import { buildItems } from './items';
import { entryActions } from './entryActions';

/** The entry's debit and credit lines, in plain words, with proof they match. */
function HowRecorded({ lines }: { lines: Posting[] }) {
  const L = useLedger();
  const fmt = useFmt();
  const sorted = [...lines].sort((a, b) => Number(b.amountMinor > 0) - Number(a.amountMinor > 0));
  const totals = [...sumsByCurrency(lines.map((l) => ({ amountMinor: Math.max(l.amountMinor, 0), currencyCode: l.currencyCode }))).entries()];
  const balanced = [...sumsByCurrency(lines).values()].every((v) => v === 0);
  return (
    <details className="tx-proof">
      <summary>How it’s recorded<ChevronRight size={19} aria-hidden/></summary>
      <div className="pb-3">
        <p className="muted text-[13px]">Each transaction is written down twice: where the money went (debit) and where it came from (credit). Both sides always add up to the same amount.</p>
        <table className="tnum mt-2 w-full text-[15px]">
          <thead>
            <tr className="muted text-[12px]"><th scope="col" className="py-1 text-left font-normal">Account</th><th scope="col" className="py-1 text-right font-normal">Debit</th><th scope="col" className="py-1 text-right font-normal">Credit</th></tr>
          </thead>
          <tbody>
            {sorted.map((l) => {
              const cls = lineClass(l, L.accountsById, L.categoriesById);
              return (
                <tr key={l.id} className="border-t border-line">
                  <td className="py-1.5 pr-2 break-words">{ledgerName(l, L.accountsById, L.categoriesById)}{cls && <span className="muted block text-[12px]">{LINE_CLASS_LABEL[cls]}</span>}</td>
                  <td className="py-1.5 text-right align-top">{l.amountMinor > 0 ? fmt.money(l.amountMinor, l.currencyCode) : ''}</td>
                  <td className="py-1.5 pl-2 text-right align-top">{l.amountMinor < 0 ? fmt.money(-l.amountMinor, l.currencyCode) : ''}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {totals.map(([cur, v]) => (
              <tr key={cur} className="border-t border-line font-semibold">
                <th scope="row" className="py-1.5 text-left">Total{totals.length > 1 ? ` (${cur})` : ''}</th>
                <td className="py-1.5 text-right">{fmt.money(v, cur)}</td>
                <td className="py-1.5 pl-2 text-right">{fmt.money(v, cur)}</td>
              </tr>
            ))}
          </tfoot>
        </table>
        {balanced && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-good"><CheckCircle2 className="size-4" aria-hidden />Debits equal credits</p>}
      </div>
    </details>
  );
}

export function TxDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet, toast } = useUI();
  const remove = useDeleteEntry();
  const entry = entriesById(L.state.entries).get(id);
  if (!entry || entry.deletedAt || entry.kind === 'opening') return <Sheet open onClose={onClose} title="Entry"><p className="muted">This entry no longer exists.</p></Sheet>;
  const lines = [...(linesByEntry(L.state.postings).get(id) ?? [])];
  const item = buildItems({ ...L, state: { ...L.state, entries: [entry], postings: lines } })[0];
  const refunds = L.state.entries.filter((e) => e.refundOfId === entry.id && !e.deletedAt && e.status !== 'void');
  const original = entry.refundOfId ? entriesById(L.state.entries).get(entry.refundOfId) : undefined;
  const st = entry.statementId ? L.state.statements.find((s) => s.id === entry.statementId) : undefined;
  const acc = (aid: string) => L.accountsById.get(aid)?.name ?? 'Unknown account';
  const cat = (cid?: string | null) => (cid ? L.categoriesById.get(cid)?.name ?? '—' : '—');
  const acct = accountLine(lines);
  const cats = categoryLines(lines);
  const rows: [string, string][] = [];
  if (entry.kind === 'transfer') {
    const t = transferParts(lines);
    if (t) {
      rows.push(['From', `${acc(t.source.ledgerId)} · ${fmt.money(t.paidMinor, t.source.currencyCode)}`]);
      rows.push(['To', `${acc(t.destination.ledgerId)} · ${fmt.money(t.toAmountMinor, t.destination.currencyCode)}`]);
      if (t.source.currencyCode !== t.destination.currencyCode) rows.push(['Exchange rate', `1 ${t.source.currencyCode} = ${impliedRate(t.principalMinor, t.source.currencyCode, t.toAmountMinor, t.destination.currencyCode)} ${t.destination.currencyCode}`]);
      if (t.feeMinor) rows.push(['Fee (spending)', fmt.money(t.feeMinor, t.source.currencyCode)]);
      if (entry.extraPrincipalMinor) rows.push(['Extra principal', fmt.money(entry.extraPrincipalMinor, t.source.currencyCode)]);
      if (t.interestMinor) rows.push(['Interest (spending)', fmt.money(t.interestMinor, t.source.currencyCode)]);
    }
    if (st) rows.push(['Statement', `Closed ${fmt.date(st.statementDate)}, due ${fmt.date(st.dueDate)}`]);
  } else if (acct) {
    rows.push(['Account', acc(acct.ledgerId)]);
    if (cats.length === 1 && !readItem(cats[0]?.memo)) rows.push(['Category', cat(cats[0]?.ledgerId)]);
    if (cats.length > 1 || readItem(cats[0]?.memo)) for (const c of [...cats].sort((a,b)=>itemOrder(a.memo,b.memo))) {
      const item=readItem(c.memo);
      rows.push([[item?.name || 'Part',cat(c.ledgerId),item?.tags,item?.note].filter(Boolean).join(' · '), fmt.money(c.amountMinor, c.currencyCode)]);
    }

    if (original) rows.push(['Refund of', `${shownName(original) || cat(categoryLines(L.state.postings.filter((p) => p.entryId === original.id))[0]?.ledgerId)} · ${fmt.date(original.date)}`]);
    if (refunds.length) {
      const refunded = refunds.reduce((a, r) => a + Math.abs(accountLine(L.state.postings.filter((p) => p.entryId === r.id))?.amountMinor ?? 0), 0);
      rows.push(['Refunded so far', fmt.money(refunded, acct.currencyCode)]);
    }
  }
  rows.push(['Date', [fmt.date(entry.date, entry.date.slice(0,4)===L.today.slice(0,4)?'weekday':'medium'), entry.transactionTime && displayClockTime(entry.transactionTime,L.settings.locale)].filter(Boolean).join(', ')]);
  rows.push(['Added', fmt.time(entry.createdAt)]);
  if (entry.description && entry.description !== shownName(entry) && entry.description !== item?.title) rows.push(['Description',entry.description]);
  if (entry.assignedBudget && !entry.excludeBudget) rows.push(['Budget', L.plans.budgets.find(b=>b.id===entry.assignedBudget)?.rules?.name || 'Unavailable budget']);
  if (entry.tags?.length) rows.push(['Tags', entry.tags.join(', ')]);
  if (entry.notes) rows.push(['Notes', entry.notes]);
  if (entry.updatedAt !== entry.createdAt) rows.push(['Last changed', fmt.time(entry.updatedAt)]);

  const markCleared = async () => {
    try {
      await repo.markCleared(getDb(), [entry.id]);
      toast('Marked as cleared');
    } catch {
      toast('Couldn’t update that entry.', { tone: 'error' });
    }
  };

  const quick = entryActions(entry, L.state);
  const month = periodContaining('month', entry.date, L.prefs);
  const atMerchant = entry.kind === 'expense' && shownName(entry) && acct
    ? merchantSummary(L.state, shownName(entry), acct.currencyCode, month.start, month.end)
    : null;
  const party = (entry.merchant || entry.payer || '').trim();
  const name = shownName(entry);
  const title = !entry.transactionTitle && party && cats.length===1 && (entry.kind==='expense' || entry.kind==='income')
    ? cat(cats[0]?.ledgerId) : item?.title;
  const amount = item ? item.sign + fmt.money(item.amountMinor, item.currency) : '';
  const hero = item && <>
    <h3>{title}</h3>
    <p className="tnum tx-amount" style={{fontSize: `clamp(22px, ${148 / Math.max(1,amount.length)}cqi, 48px)`}}>{amount}</p>
    <p className="muted text-sm">
      {name && name !== title && title !== 'Refund · '+name && name+', '}
      {item.pending ? <strong className="text-warn">Pending (not in balances yet)</strong> : <strong className="text-good">Posted</strong>}
    </p>
  </>;
  return (
    <Sheet open fullScreen onClose={onClose} title={item ? kindLabel(item.kind) : 'Entry'}
      footer={
        <div className="tx-actions">
          <button type="button" onClick={() => openSheet({ kind: 'entry', editId: entry.id })}>Edit</button>
          {quick.copy && <button type="button" onClick={() => quick.copy && openSheet(quick.copy)}>Copy</button>}
          {quick.refund && <button type="button" aria-label="Record refund" onClick={() => quick.refund && openSheet(quick.refund)}>Refund</button>}
        </div>
      }>
      <div className="tx-detail">
        {item && <section className="tx-hero">
          {party ? <MerchantBadge name={party}>{hero}</MerchantBadge> :
            <><TxIcon kind={item.kind} pending={item.pending} category={categoryLook(L, item)} />{hero}</>}
        </section>}
        {entry.receiptRef && <DriveReceipt key={entry.receiptRef} reference={entry.receiptRef} />}
        {entry.receipt && <details className="card mb-3 p-4"><summary>View receipt</summary><img className="mt-2 w-full" src={entry.receipt} alt="Receipt" /></details>}
        {entry.excludeBudget && <p>Excluded from budgets</p>}
        <dl className="tx-card divide-y divide-line">
          {rows.map(([k, v],i) => (
            <div key={i} className="flex justify-between gap-3 py-3">
              <dt className="muted">{k}</dt>
              <dd className="tnum min-w-0 text-right font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {atMerchant && acct && (
          <section className="tx-card" aria-labelledby="at-merchant">
            <div className="flex flex-wrap justify-between gap-1 pt-3.5">
              <h3 id="at-merchant" className="text-[15px] font-semibold">At {shownName(entry)}</h3>
              <span className="muted text-[13px]">{fmt.date(month.start, 'short')} – {fmt.date(month.end, month.start.slice(0,7)===month.end.slice(0,7)?'day':'short')}</span>
            </div>
            <dl className="tnum grid grid-cols-3 gap-1 pb-4 pt-2.5">
              <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">{atMerchant.count === 1 ? 'visit' : 'visits'}</dt><dd className="text-[min(20px,5cqi)] font-bold">{atMerchant.count}</dd></div>
              <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">total</dt><dd className="text-[min(20px,5cqi)] font-bold">{fmt.money(atMerchant.totalMinor, acct.currencyCode)}</dd></div>
              <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">each</dt><dd className="text-[min(20px,5cqi)] font-bold">{fmt.money(atMerchant.averageMinor, acct.currencyCode)}</dd></div>
            </dl>
            {atMerchant.count>1 && <details className="purchase-breakdown mt-2">
              <summary className="cursor-pointer py-3 font-medium">Compare visits</summary>
              {expenseCharges(L.state,acct.currencyCode,month.end).filter(c=>c.date>=month.start && c.merchant.toLocaleLowerCase()===shownName(entry).toLocaleLowerCase())
                .sort((a,b)=>b.date.localeCompare(a.date)).map(c=><button key={c.entryId} className="flex min-h-11 w-full items-center justify-between"
                  disabled={c.entryId===id} onClick={()=>openSheet({kind:'tx',id:c.entryId})}>
                  {fmt.date(c.date,'short')}{c.entryId===id?' · This visit':''}
                  <strong>{fmt.money(c.netMinor,acct.currencyCode)}{c.netMinor!==c.amountMinor?' after refund':''}</strong>
                </button>)}
            </details>}
          </section>
        )}
        <div className="tx-card tx-tools">
          {quick.canClear && <button type="button" onClick={() => void markCleared()}>Mark as cleared</button>}
          {quick.copy && <TemplateButton id={entry.id} />}
          <HowRecorded lines={lines} />
        </div>
        <button type="button" className="mx-auto block min-h-11 px-3 font-semibold text-bad" onClick={() => void remove(entry, onClose)}>Delete transaction</button>
        <p className="muted text-center text-xs">You can restore it from Recently deleted.</p>
      </div>
    </Sheet>
  );
}
