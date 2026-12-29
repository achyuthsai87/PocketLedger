import { MerchantBadge } from '../activity/MerchantBadge';
import { DriveReceipt } from './DriveReceipt';
import { TemplateButton } from '../home/Dashboard';
import { useDeleteEntry } from './useDeleteEntry';
import { Check, CheckCircle2, Copy, Pencil, Trash2, Undo2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Sheet, StatusBadge, TxIcon, kindLabel } from '@/components/ui';
import { categoryLook } from './TxList';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { accountLine, categoryLines, LINE_CLASS_LABEL, ledgerName, lineClass, sumsByCurrency, transferParts } from '@/domain/journal';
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
    <details className="mt-3 rounded-[20px] bg-card">
      <summary className="cursor-pointer px-4 py-3 text-[15px] font-medium">How it’s recorded</summary>
      <div className="px-3 pb-3">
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
  const entry = L.state.entries.find((e) => e.id === id);
  if (!entry || entry.deletedAt || entry.kind === 'opening') return <Sheet open onClose={onClose} title="Entry"><p className="muted">This entry no longer exists.</p></Sheet>;
  const lines = L.state.postings.filter((p) => p.entryId === entry.id);
  const item = buildItems(L).find((i) => i.entry.id === id);
  const refunds = L.state.entries.filter((e) => e.refundOfId === entry.id && !e.deletedAt && e.status !== 'void');
  const original = entry.refundOfId ? L.state.entries.find((e) => e.id === entry.refundOfId) : undefined;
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
    if (cats.length === 1) rows.push(['Category', cat(cats[0]?.ledgerId)]);
    if (cats.length > 1) for (const c of cats) rows.push([`Part · ${cat(c.ledgerId)}`, fmt.money(c.amountMinor, c.currencyCode)]);
    if (shownName(entry)) rows.push([entry.kind === 'income' ? 'Payer' : 'Merchant', shownName(entry)]);
    if (original) rows.push(['Refund of', `${shownName(original) || cat(categoryLines(L.state.postings.filter((p) => p.entryId === original.id))[0]?.ledgerId)} · ${fmt.date(original.date)}`]);
    if (refunds.length) {
      const refunded = refunds.reduce((a, r) => a + Math.abs(accountLine(L.state.postings.filter((p) => p.entryId === r.id))?.amountMinor ?? 0), 0);
      rows.push(['Refunded so far', fmt.money(refunded, acct.currencyCode)]);
    }
  }
  rows.push(['Date', fmt.date(entry.date, 'long')]);
  if (entry.transactionTime) rows.push(['Time', displayClockTime(entry.transactionTime,L.settings.locale)]);
  rows.push(['Status', entry.status === 'pending' ? 'Pending (not in balances yet)' : 'Posted']);
  if (entry.tags?.length) rows.push(['Tags', entry.tags.join(', ')]);
  if (entry.notes) rows.push(['Notes', entry.notes]);
  rows.push(['Added', fmt.time(entry.createdAt)]);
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
  const where = acct ? acc(acct.ledgerId) : entry.kind === 'transfer' ? 'Transfer' : '';
  return (
    <Sheet open onClose={onClose} title={item ? kindLabel(item.kind) : 'Entry'}
      footer={
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary flex-1" onClick={() => openSheet({ kind: 'entry', editId: entry.id })}><Pencil className="size-4" aria-hidden />Edit</button>
            {quick.canClear && <button type="button" className="btn flex-1" onClick={() => void markCleared()}><Check className="size-4" aria-hidden />Mark as cleared</button>}
            {quick.copy && <button type="button" className="btn flex-1" onClick={() => quick.copy && openSheet(quick.copy)}><Copy className="size-4" aria-hidden />Copy</button>}
            {quick.refund && <button type="button" className="btn flex-1" onClick={() => quick.refund && openSheet(quick.refund)}><Undo2 className="size-4" aria-hidden />Record refund</button>}
          </div>
          <button type="button" className="btn btn-danger w-full" onClick={() => void remove(entry, onClose)}><Trash2 className="size-4" aria-hidden />Delete transaction</button>
          <p className="muted text-center text-xs">You can restore it from Recently deleted.</p>
        </div>
      }>
      {item && (
        <div className="mb-5 flex flex-col items-center gap-1.5 text-center">
          <TxIcon kind={item.kind} pending={item.pending} category={categoryLook(L, item)} />
          <p className="mt-1 max-w-full [overflow-wrap:anywhere] text-[17px] font-semibold">{item.title}</p>
          <p className="tnum text-[40px] leading-tight font-extrabold tracking-tight">{item.sign}{fmt.money(item.amountMinor, item.currency)}</p>
          <p className="muted text-sm">{fmt.date(entry.date, 'short')}{where && ` · ${where}`}</p>
          <StatusBadge tone={entry.status === 'pending' ? 'warn' : 'good'}>{entry.status === 'pending' ? 'Pending' : 'Posted'}</StatusBadge>
        </div>
      )}
      {quick.copy && <TemplateButton id={entry.id} />}
      {entry.receiptRef && <DriveReceipt key={entry.receiptRef} reference={entry.receiptRef} />}
      {entry.receipt && <details className="card mb-3 p-4"><summary>View receipt</summary><img className="mt-2 w-full" src={entry.receipt} alt="Receipt" /></details>}
      {entry.excludeBudget && <p>Excluded from budgets</p>}
      <dl className="divide-y divide-line rounded-[20px] bg-card">
        {rows.map(([k, v]) => (
          <div key={k + v} className="flex justify-between gap-4 px-4 py-3 text-[15px]">
            <dt className="muted">{k}</dt>
            <dd className="tnum text-right font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {atMerchant && acct && (
        <section className="mt-5" aria-labelledby="at-merchant">
          <div className="row mb-2 px-1">
            <h3 id="at-merchant" className="text-[17px] font-bold">At {shownName(entry)}</h3>
            <span className="muted text-[13px]">{fmt.date(month.start, 'short')} – {fmt.date(month.end, 'short')}</span>
          </div>
          <dl className="tnum grid grid-cols-3 rounded-[20px] bg-card px-2 py-3 text-center">
            <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">{atMerchant.count === 1 ? 'visit' : 'visits'}</dt><dd className="truncate text-[20px] font-bold">{atMerchant.count}</dd></div>
            <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">total</dt><dd className="truncate text-[20px] font-bold">{fmt.money(atMerchant.totalMinor, acct.currencyCode)}</dd></div>
            <div className="flex min-w-0 flex-col-reverse"><dt className="muted text-xs">each</dt><dd className="truncate text-[20px] font-bold">{fmt.money(atMerchant.averageMinor, acct.currencyCode)}</dd></div>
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
      {(entry.merchant || entry.payer) && <MerchantBadge name={entry.merchant||entry.payer||''}/>}
      <HowRecorded lines={lines} />
    </Sheet>
  );
}
