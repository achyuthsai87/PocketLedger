import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Archive, ArchiveRestore, Pencil, Receipt, Scale, Trash2, Wallet } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page, ProgressBar, Stat, StatusBadge } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { cardSnapshot, chargesForDebt, paymentsToDebt, statementProgress, statementsFor, STATEMENT_STATUS_LABEL, type StatementStatus } from '@/domain/debt';
import { periodContaining } from '@/domain/dates';
import { accountHasEntries, linesByEntry } from '@/domain/journal';
import { balanceBreakdown } from '@/domain/ledger';
import { statementCheck } from '@/domain/reconcile';
import { formatBasisPoints } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { TxList } from '@/features/transactions/TxList';
import { buildItems } from '@/features/transactions/items';

export const STATUS_TONE: Record<StatementStatus, 'good' | 'warn' | 'bad' | 'neutral'> = { paid: 'good', partially_paid: 'warn', due: 'warn', overdue: 'bad', upcoming: 'neutral' };

export function utilizationTone(u: number | null): 'good' | 'warn' | 'bad' | 'neutral' {
  if (u === null) return 'neutral';
  return u >= 0.9 ? 'bad' : u >= 0.5 ? 'warn' : 'neutral';
}

export function AccountDetail() {
  const { id = '' } = useParams();
  const L = useLedger();
  const fmt = useFmt();
  const nav = useNavigate();
  const { openSheet, confirm, toast } = useUI();
  const acc = L.accountsById.get(id);
  const items = useMemo(() => (acc ? buildItems(L, { accountId: acc.id }) : []), [L, acc]);
  if (!acc) return <Page title="Account" back="/accounts"><Card><p className="muted">This account no longer exists.</p></Card></Page>;

  const meta = ACCOUNT_TYPES[acc.accountType];
  const cur = acc.currencyCode;
  const bal = L.balances.get(acc.id) ?? 0;
  const avail = L.available.get(acc.id) ?? bal;
  const br = balanceBreakdown(acc, L.state);
  const isCard = acc.accountType === 'credit_card';
  const snap = isCard ? cardSnapshot(acc, bal, L.today) : null;
  const lines = isCard ? linesByEntry(L.state.postings) : undefined;
  const statements = isCard ? statementsFor(acc.id, L.state.statements).map((s) => statementProgress(s, L.state, L.today, L.settings.reminderLeadDays, lines)) : [];
  const latest = statements[0];
  const charges = meta.liability ? chargesForDebt(acc, L.state) : null;
  const chargesYear = meta.liability ? chargesForDebt(acc, L.state, periodContaining('year', L.today)) : null;
  const payments = meta.liability ? paymentsToDebt(acc.id, L.state) : [];
  const lastPayment = payments.find((p) => p.entry.status === 'posted');
  const d = acc.debt ?? {};
  const used = accountHasEntries(acc.id, L.state, { includeDeleted: true });
  const owed = -bal;

  const pay = () => openSheet({ kind: 'entry', init: { mode: 'transfer', toAccountId: acc.id, statementId: statements.find((s) => s.status !== 'paid')?.statement.id } });
  const archive = async () => {
    if (!acc.isArchived && bal !== 0 && !(await confirm({ title: 'Archive with a balance?', message: `${acc.name} still shows ${fmt.money(Math.abs(bal), cur)}. Archived accounts stay in your totals and history but disappear from new entries.`, confirmLabel: 'Archive' }))) return;
    await repo.setAccountArchived(getDb(), acc.id, !acc.isArchived);
    toast(acc.isArchived ? 'Account restored' : 'Account archived');
  };
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this account?', message: 'It has no entries other than its opening balance, so nothing else changes.', confirmLabel: 'Delete', danger: true }))) return;
    await repo.deleteAccount(getDb(), acc.id);
    toast('Account deleted');
    nav('/accounts');
  };

  return (
    <Page title={acc.name} back="/accounts" action={<button type="button" className="btn btn-ghost px-3" onClick={() => openSheet({ kind: 'account', id: acc.id })} aria-label="Edit account"><Pencil className="size-5" aria-hidden /></button>}>
      <Card>
        <p className="muted text-sm">{meta.label}{acc.institutionLabel ? ` · ${acc.institutionLabel}` : ''}{d.last4 ? ` · •••• ${d.last4}` : ''}{acc.isArchived ? ' · Archived' : ''}</p>
        <p className="muted mt-3 text-sm">{meta.liability ? (owed >= 0 ? 'Current balance owed' : 'In credit') : 'Balance'}</p>
        <p className="tnum text-[38px] font-bold leading-tight tracking-tight">{fmt.money(meta.liability ? Math.abs(owed) : bal, cur)}</p>
        {avail !== bal && <p className="muted text-[13px]">Including pending: {fmt.money(meta.liability ? -avail : avail, cur)}</p>}
        {snap && (
          <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
            <div className="grid grid-cols-2 gap-3">
              <Stat label="Credit limit" value={snap.limitMinor === null ? 'Not set' : fmt.money(snap.limitMinor, cur)} />
              <Stat label="Available credit" value={snap.availableMinor === null ? '—' : fmt.money(snap.availableMinor, cur)} tone={snap.availableMinor !== null && snap.availableMinor < 0 ? 'bad' : undefined} />
            </div>
            <div>
              <div className="row mb-1 text-sm"><span>Card utilization</span><span className="tnum font-semibold">{snap.utilization === null ? 'Unavailable' : fmt.pct(snap.utilization)}</span></div>
              <ProgressBar value={snap.utilization} tone={utilizationTone(snap.utilization)} label="Card utilization" />
              <p className="muted mt-1 text-[12px]">{snap.utilization === null ? 'Add a credit limit to see utilization.' : 'Balance ÷ credit limit for this card. It is not a credit score.'}</p>
            </div>
          </div>
        )}
        {meta.liability && !isCard && d.originalAmountMinor ? (
          <div className="mt-4 border-t border-line pt-4">
            <div className="row mb-1 text-sm"><span>Repaid of {fmt.money(d.originalAmountMinor, cur)}</span><span className="tnum font-semibold">{fmt.pct(Math.max(0, Math.min(1, 1 - owed / d.originalAmountMinor)))}</span></div>
            <ProgressBar tone="good" value={1 - owed / d.originalAmountMinor} label="Loan repaid" />
          </div>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {meta.liability && <button type="button" className="btn btn-primary" onClick={pay} disabled={acc.isArchived}><Wallet className="size-4" aria-hidden />Record payment</button>}
          {isCard && <button type="button" className="btn" onClick={() => openSheet({ kind: 'statement', accountId: acc.id })}><Receipt className="size-4" aria-hidden />Add statement</button>}
          <button type="button" className="btn" onClick={() => openSheet({ kind: 'adjust', accountId: acc.id })}><Scale className="size-4" aria-hidden />Reconcile</button>
        </div>
      </Card>

      {meta.liability && (
        <Card title="Debt details">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Stat label="APR" value={d.aprBp != null ? formatBasisPoints(d.aprBp, L.settings.locale) : 'Not set'} />
            <Stat label={isCard ? 'Usual minimum' : 'Minimum payment'} value={d.minimumPaymentMinor != null ? fmt.money(d.minimumPaymentMinor, cur) : 'Not set'} />
            <Stat label="Interest paid this year" value={fmt.money(chargesYear?.interestMinor ?? 0, cur)} />
            <Stat label="Interest paid (all time)" value={fmt.money(charges?.interestMinor ?? 0, cur)} />
            {(charges?.feesMinor ?? 0) > 0 && <Stat label="Fees paid (all time)" value={fmt.money(charges?.feesMinor ?? 0, cur)} />}
            <Stat label="Last payment" value={lastPayment ? fmt.money(lastPayment.amountMinor, lastPayment.currencyCode) : 'None yet'} sub={lastPayment ? fmt.date(lastPayment.entry.date) : undefined} />
            {isCard && d.statementCloseDay && <Stat label="Cycle closes" value={`Day ${d.statementCloseDay}`} />}
            {isCard && d.paymentDueDay && <Stat label="Payment due" value={`Day ${d.paymentDueDay}`} />}
            {!isCard && d.nextPaymentDate && <Stat label="Next payment" value={fmt.date(d.nextPaymentDate)} sub={d.paymentFrequency ?? undefined} />}
            {!isCard && d.expectedEndDate && <Stat label="Expected end" value={fmt.date(d.expectedEndDate)} />}
          </div>
          {d.notes && <p className="muted mt-3 text-sm">{d.notes}</p>}
        </Card>
      )}

      {isCard && (
        <Card title="Statements">
          {latest ? (
            <ul className="flex flex-col divide-y divide-line">
              {statements.map((p) => (
                <li key={p.statement.id}>
                  <button type="button" className="flex w-full flex-col gap-2 py-3 text-left" onClick={() => openSheet({ kind: 'statement', accountId: acc.id, id: p.statement.id })}>
                    <span className="row w-full">
                      <span className="font-semibold">Closed {fmt.date(p.statement.statementDate)}</span>
                      <StatusBadge tone={STATUS_TONE[p.status]}>{STATEMENT_STATUS_LABEL[p.status]}</StatusBadge>
                    </span>
                    {(() => {
                      const c = statementCheck(acc, p.statement, L.state);
                      const open = c.interest.missingMinor > 0 || c.fees.missingMinor > 0;
                      return (
                        <span className="muted text-[13px]">
                          {c.status === 'matches' ? 'Matches your records' : `Differs from your records by ${fmt.money(Math.abs(c.differenceMinor), cur)}`}{open ? ' · interest or fees not recorded' : ''}
                        </span>
                      );
                    })()}
                    <span className="grid w-full grid-cols-3 gap-2 text-sm">
                      <span><span className="muted block text-[12px]">Statement</span><span className="tnum">{fmt.money(p.statement.statementBalanceMinor, cur)}</span></span>
                      <span><span className="muted block text-[12px]">Minimum</span><span className="tnum">{fmt.money(p.statement.minimumPaymentMinor, cur)}</span></span>
                      <span><span className="muted block text-[12px]">Due</span>{fmt.date(p.statement.dueDate, 'short')}</span>
                      <span><span className="muted block text-[12px]">Paid</span><span className="tnum">{fmt.money(p.paidMinor, cur)}</span></span>
                      <span><span className="muted block text-[12px]">Remaining</span><span className="tnum">{fmt.money(p.remainingMinor, cur)}</span></span>
                      <span><span className="muted block text-[12px]">Payments</span>{p.payments.length}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Receipt className="size-6" aria-hidden />} title="No statements yet">Add your latest statement to track the statement balance, minimum payment and due date separately from what you owe now.</EmptyState>
          )}
        </Card>
      )}

      <Card title="How this balance is calculated">
        <dl className="tnum flex flex-col gap-1.5 text-[15px]">
          {([['Opening balance', br.opening, `on ${fmt.date(acc.openingDate)}`], ['Income', br.income], ['Spending', br.spending], ['Refunds', br.refunds], ['Transfers in', br.transfersIn], ['Transfers out', br.transfersOut], ['Adjustments', br.adjustments]] as [string, number, string?][]).filter(([, v], i) => i === 0 || v !== 0).map(([k, v, note]) => (
            <div key={k} className="row"><dt className="muted">{k}{note ? <span className="text-[12px]"> {note}</span> : null}</dt><dd>{fmt.money(meta.liability ? -v : v, cur, { signDisplay: k === 'Opening balance' ? 'auto' : 'exceptZero' })}</dd></div>
          ))}
          <div className="row border-t border-line pt-2 font-semibold"><dt>{meta.liability ? 'Owed now' : 'Balance'}</dt><dd>{fmt.money(meta.liability ? owed : bal, cur)}</dd></div>
        </dl>
        {meta.liability && <p className="muted mt-2 text-[12px]">Shown as amounts owed: purchases, interest and fees add to it; payments and refunds reduce it.</p>}
      </Card>

      <Card title="Activity">
        {items.length ? <TxList items={items} /> : <p className="muted text-sm">No entries for this account yet.</p>}
      </Card>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => void archive()}>{acc.isArchived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}{acc.isArchived ? 'Unarchive' : 'Archive'}</button>
        {!used && <button type="button" className="btn btn-danger" onClick={() => void remove()}><Trash2 className="size-4" aria-hidden />Delete account</button>}
      </div>
    </Page>
  );
}
