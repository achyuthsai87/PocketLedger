import { useAction } from '@/app/useAction';
import { useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Archive, ArchiveRestore, LineChart, Pencil, Plus, Receipt, Scale, Trash2, Wallet } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page, Stat, StatusBadge } from '@/components/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { HeroStat } from '@/components/HeroStat';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { cardSnapshot, chargesForDebt, utilizationLevel, UTILIZATION_LABEL, paymentsToDebt, statementProgress, statementsFor, STATEMENT_STATUS_LABEL, type StatementStatus } from '@/domain/debt';
import { periodContaining } from '@/domain/dates';
import { accountHasEntries, linesByEntry } from '@/domain/journal';
import { balanceBreakdown } from '@/domain/ledger';
import { statementCheck } from '@/domain/reconcile';
import { holdingsSummary, unitsText } from '@/domain/holdings';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { formatBasisPoints } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { TxList } from '@/features/transactions/TxList';
import { InterestCard } from './InterestCard';
import { cardOverview } from '@/domain/cardOverview';
import { buildItems } from '@/features/transactions/items';

export const STATUS_TONE: Record<StatementStatus, 'good' | 'warn' | 'bad' | 'neutral'> = { paid: 'good', partially_paid: 'warn', due: 'warn', overdue: 'bad', upcoming: 'neutral' };

export function utilizationTone(u: number | null): 'good' | 'warn' | 'bad' | 'neutral' {
  const level = utilizationLevel(u);
  return level === 'very_high' ? 'bad' : level === 'high' ? 'warn' : 'neutral';
}

export function AccountDetail() {
  const { id = '' } = useParams();
  const L = useLedger();
  const fmt = useFmt();
  const nav = useNavigate();
  const { openSheet, confirm, toast } = useUI();
  const action = useAction();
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
  const ov = meta.liability ? cardOverview(acc, L.state, bal, L.today, L.settings.reminderLeadDays) : null;
  const used = accountHasEntries(acc.id, L.state, { includeDeleted: true });
  const owed = -bal;
  const level = snap ? utilizationLevel(snap.utilization) : null;
  const repaid = d.originalAmountMinor ? Math.max(0, Math.min(1, 1 - owed / d.originalAmountMinor)) : 0;
  const heroAmount = fmt.money(meta.liability ? Math.abs(owed) : bal, cur);
  const isInvestment = meta.cls === 'investment';
  const hs = isInvestment ? holdingsSummary(L.holdings.filter((h) => h.accountId === acc.id), bal) : null;
  const syncBalance = async () => {
    if (!hs || !(await confirm({ title: 'Set the balance to the holdings value?', message: `This records a balance adjustment of ${fmt.money(Math.abs(hs.differenceMinor), cur)} (never income or spending) so the account shows ${fmt.money(hs.valueMinor, cur)}.`, confirmLabel: 'Adjust balance' }))) return;
    await repo.reconcileAccount(getDb(), acc.id, hs.valueMinor, L.today, [], 'Updated to holdings value');
    toast('Balance updated');
  };

  const pay = () => openSheet({ kind: 'entry', init: { mode: 'transfer', toAccountId: acc.id, statementId: statements.find((s) => s.status !== 'paid')?.statement.id } });
  const archive = async () => {
    if (!acc.isArchived && bal !== 0 && !(await confirm({ title: 'Archive with a balance?', message: `${acc.name} still shows ${fmt.money(Math.abs(bal), cur)}. Archived accounts stay in your totals and history but disappear from new entries.`, confirmLabel: 'Archive' }))) return;
    await repo.setAccountArchived(getDb(), acc.id, !acc.isArchived);
    toast(acc.isArchived ? 'Account restored' : 'Account archived');
  };
  const usedByRules = L.recurring.filter((r) => r.accountId === acc.id || r.toAccountId === acc.id);
  const remove = async () => {
    if (usedByRules.length) {
      toast(`Can’t delete: ${usedByRules.length === 1 ? 'a recurring rule uses' : `${usedByRules.length} recurring rules use`} this account (${usedByRules.slice(0, 3).map((r) => `“${r.name}”`).join(', ')}). Edit or delete ${usedByRules.length === 1 ? 'it' : 'them'} under Bills & recurring first.`, { tone: 'error' });
      return;
    }
    if (!(await confirm({ title: 'Delete this account?', message: 'It has no entries other than its opening balance, so nothing else changes.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await repo.deleteAccount(getDb(), acc.id);
      toast('Account deleted');
      nav('/accounts');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t delete the account.', { tone: 'error' });
    }
  };

  return (
    <Page title={acc.name} back="/accounts" action={<button type="button" className="btn btn-ghost px-3" onClick={() => openSheet({ kind: 'account', id: acc.id })} aria-label="Edit account"><Pencil className="size-5" aria-hidden /></button>}>
      <section className="hero" aria-labelledby="account-hero">
        <div className="relative z-[1]">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p id="account-hero" className="text-[13px] font-semibold text-hero-muted">{meta.liability ? (owed >= 0 ? 'Owed now' : 'In credit') : 'Balance'}</p>
            {snap && level && <span className={`hero-chip ${level === 'very_high' ? 'bad' : level === 'high' ? 'warn' : 'good'}`}>{UTILIZATION_LABEL[level]}</span>}
          </div>
          <HeroAmount text={heroAmount} currency={cur} className="mt-1" />
          <p className="mt-2 text-[14px] text-hero-muted">{meta.label}{acc.institutionLabel ? ` · ${acc.institutionLabel}` : ''}{d.last4 ? ` · •••• ${d.last4}` : ''}{acc.isArchived ? ' · Archived' : ''}</p>
          {snap && (
            <>
              <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Card utilization" aria-valuemin={0} aria-valuemax={100} aria-valuenow={snap.utilization === null ? undefined : Math.round(Math.min(snap.utilization, 1) * 100)}>
                <div className={`h-full rounded-full ${level === 'very_high' ? 'bg-[#ff8a80]' : level === 'high' ? 'bg-[#f2b867]' : 'bg-hero-muted'}`} style={{ width: `${Math.min(Math.max(snap.utilization ?? 0, 0), 1) * 100}%` }} />
              </div>
              <div className="mt-2 flex justify-between gap-2 text-[12px] text-hero-muted">
                <span>Card utilization <strong className="tnum text-white">{snap.utilization === null ? 'Unavailable' : fmt.pct(snap.utilization)}</strong></span>
                {snap.limitMinor !== null && <span className="tnum whitespace-nowrap">of {fmt.money(snap.limitMinor, cur)} limit</span>}
              </div>
            </>
          )}
          {meta.liability && !isCard && d.originalAmountMinor ? (
            <>
              <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Loan repaid" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(repaid * 100)}>
                <div className="h-full rounded-full bg-[#6ad3a4]" style={{ width: `${repaid * 100}%` }} />
              </div>
              <p className="mt-2 text-[12px] text-hero-muted">Repaid <strong className="tnum text-white">{fmt.pct(repaid)}</strong> of {fmt.money(d.originalAmountMinor, cur)}</p>
            </>
          ) : null}
          {(avail !== bal || snap) && (
            <div className="mt-3">
              {avail !== bal && <HeroStat label="Including pending" value={fmt.money(meta.liability ? -avail : avail, cur)} />}
              {snap && <HeroStat label="Available credit" value={snap.availableMinor === null ? 'Set a credit limit' : fmt.money(snap.availableMinor, cur)} />}
            </div>
          )}
          {snap && <p className="mt-2 text-[12px] text-hero-muted">{snap.utilization === null ? 'Add a credit limit to see utilization.' : 'Balance ÷ credit limit for this card. It is not a credit score.'}</p>}
        </div>
      </section>
      <div className="flex flex-wrap gap-2">
        {meta.liability && <button type="button" className="btn btn-primary" onClick={pay} disabled={acc.isArchived}><Wallet className="size-4" aria-hidden />Record payment</button>}
        {isCard && <button type="button" className="btn" onClick={() => openSheet({ kind: 'statement', accountId: acc.id })}><Receipt className="size-4" aria-hidden />Add statement</button>}
        <button type="button" className="btn" onClick={() => openSheet({ kind: 'adjust', accountId: acc.id })}><Scale className="size-4" aria-hidden />Reconcile</button>
      </div>

      {meta.liability && (
        <Card title="Debt details">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            <Stat label="APR" value={d.aprBp != null ? formatBasisPoints(d.aprBp, L.settings.locale) : 'Not set'} />
            <Stat label={isCard ? 'Usual minimum' : 'Minimum payment'} value={d.minimumPaymentMinor != null ? fmt.money(d.minimumPaymentMinor, cur) : 'Not set'} />
            <Stat label="Interest paid this year" value={fmt.money(chargesYear?.interestMinor ?? 0, cur)} />
            <Stat label="Interest paid (all time)" value={fmt.money(charges?.interestMinor ?? 0, cur)} />
            {(charges?.feesMinor ?? 0) > 0 && <Stat label="Fees paid (all time)" value={fmt.money(charges?.feesMinor ?? 0, cur)} />}
            <Stat label="Last payment" value={lastPayment ? fmt.money(lastPayment.amountMinor, lastPayment.currencyCode) : 'None yet'} sub={lastPayment ? fmt.date(lastPayment.entry.date) : undefined} />
            {isCard && ov?.statementBalanceMinor != null && <Stat label="Statement balance" value={fmt.money(ov.statementBalanceMinor, cur)} sub={ov.statementDate ? `as of ${fmt.date(ov.statementDate)} · not the same as what you owe now` : undefined} />}
            {ov?.nextDueDate && <Stat label={ov.minimumPaymentMinor === 0 && isCard ? (ov.dueIsEstimate ? 'Estimated minimum met' : 'Statement due · minimum met') : 'Next payment due'} value={fmt.date(ov.nextDueDate)} sub={ov.dueIsEstimate ? 'estimated from the usual due day' : undefined} />}
            {isCard && ov?.nextClosingDate && <Stat label="Next statement closes" value={fmt.date(ov.nextClosingDate)} sub="from the usual closing day" />}
            {isCard && d.statementCloseDay && <Stat label="Cycle closes" value={`Day ${d.statementCloseDay}`} />}
            {isCard && d.paymentDueDay && <Stat label="Payment due" value={`Day ${d.paymentDueDay}`} />}
            {!isCard && d.nextPaymentDate && <Stat label="Next payment" value={fmt.date(d.nextPaymentDate)} sub={d.paymentFrequency ?? undefined} />}
            {!isCard && d.expectedEndDate && <Stat label="Expected end" value={fmt.date(d.expectedEndDate)} />}
          </div>
          {d.notes && <p className="muted mt-3 text-sm">{d.notes}</p>}
        </Card>
      )}

      {meta.liability && <InterestCard key={acc.id} account={acc} />}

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
                    {p.remainingMinor > 0 && (
                      <span className="muted text-[13px]">
                        {p.remainingMinimumMinor > 0 ? `${fmt.money(p.remainingMinimumMinor, cur)} minimum remaining`
                          : p.daysUntilDue >= 0 ? 'Minimum met. Paying the full statement balance by the due date may help avoid purchase interest.'
                          : 'No minimum remaining.'}
                      </span>
                    )}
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

      {isInvestment && hs && (
        <Card title="Holdings" action={<button type="button" className="btn btn-ghost -my-1" onClick={() => openSheet({ kind: 'holding', accountId: acc.id })}><Plus className="size-4" aria-hidden />Add holding</button>}>
          {hs.lines.length ? (
            <>
              <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
                <Stat label="Worth now" value={fmt.money(hs.valueMinor, cur)} sub={hs.oldestValueDate ? `Oldest value ${fmt.date(hs.oldestValueDate)}` : undefined} />
                <Stat label="Total paid" value={fmt.money(hs.costMinor, cur)} />
                <Stat label="Gain or loss" value={fmt.money(hs.gainMinor, cur, { signDisplay: 'exceptZero' })} sub={hs.gainPct === null ? undefined : fmt.pct(hs.gainPct, 1)} tone={hs.gainMinor < 0 ? 'bad' : undefined} />
              </div>
              <ul className="mt-3 flex flex-col divide-y divide-line border-t border-line">
                {hs.lines.map((l) => (
                  <li key={l.holding.id}>
                    <button type="button" className="row min-h-14 w-full py-2 text-left" onClick={() => openSheet({ kind: 'holding', accountId: acc.id, id: l.holding.id })} aria-label={`Edit ${l.holding.name}`}>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{l.holding.name}{l.holding.symbol ? ` · ${l.holding.symbol}` : ''}</span>
                        <span className="muted block text-[13px]">{unitsText(l.holding.unitsMicro)} units{l.share !== null ? ` · ${fmt.pct(l.share, 0)} of holdings` : ''} · as of {fmt.date(l.holding.valueDate)}{l.holding.sip ? ` · SIP ${fmt.money(l.holding.sip.amountMinor, cur)} ${FREQUENCY_LABEL[l.holding.sip.frequency].toLowerCase()}` : ''}</span>
                      </span>
                      <span className="tnum flex flex-col items-end">
                        <span className="font-semibold">{fmt.money(l.holding.valueMinor, cur)}</span>
                        <span className={`text-[13px] ${l.gainMinor < 0 ? 'text-bad' : 'muted'}`}>{fmt.money(l.gainMinor, cur, { signDisplay: 'exceptZero' })}{l.gainPct === null ? '' : ` (${fmt.pct(l.gainPct, 1)})`}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {hs.differenceMinor !== 0 ? (
                <div className="mt-3 rounded-xl bg-chip px-3 py-2 text-sm">
                  <p>Your holdings add up to {fmt.money(hs.valueMinor, cur)}, but this account’s recorded balance is {fmt.money(bal, cur)} ({fmt.money(Math.abs(hs.differenceMinor), cur)} {hs.differenceMinor > 0 ? 'higher' : 'lower'}). Net worth uses the recorded balance.</p>
                  <button type="button" className="btn mt-2" disabled={action.busy} onClick={() => void action.run(syncBalance)}>Set balance to {fmt.money(hs.valueMinor, cur)}</button>
                </div>
              ) : <p className="muted mt-3 text-[13px]">Holdings match the account’s recorded balance.</p>}
            </>
          ) : (
            <EmptyState icon={<LineChart className="size-6" aria-hidden />} title="No holdings yet">List what this account holds (units, what you paid, what it’s worth) to see gain or loss. Money you put in or take out is still recorded as transfers.</EmptyState>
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
        <button type="button" className="btn" disabled={action.busy} onClick={() => void action.run(archive)}>{acc.isArchived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}{acc.isArchived ? 'Unarchive' : 'Archive'}</button>
        {!used && <button type="button" className="btn btn-danger" disabled={action.busy} onClick={() => void action.run(remove)}><Trash2 className="size-4" aria-hidden />Delete account</button>}
      </div>
    </Page>
  );
}
