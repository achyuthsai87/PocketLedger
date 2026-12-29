import { useAction } from '@/app/useAction';
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeftRight, CalendarClock, Plus } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, HeaderAdd, IconTile, Page, SectionTitle, StatusBadge } from '@/components/ui';
import { DateTile } from '@/components/DateTile';
import { HeroAmount } from '@/components/HeroAmount';
import { categoryIcon } from '@/features/transactions/EntryPickers';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import { confirmOccurrence, skipOccurrence, unskipOccurrence } from '@/data/recurring';
import { paymentListed, payInFull, payInFullNote, upcomingPayments } from '@/domain/debt';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import { dueOccurrences, FREQUENCY_LABEL, monthlyEquivalent, nextOccurrence, upcomingOccurrences, type Occurrence } from '@/domain/recurring';
import { ValidationError } from '@/domain/validation';
import { nextPayday, readPaySchedule } from '@/domain/payday';
import { REMINDER_LABEL, REMINDER_TONE } from '@/features/home/Home';
import { RuleSheet } from './RuleSheet';
import { SubscriptionsCard } from './SubscriptionsCard';
import { BillSuggestionsCard } from './BillSuggestions';

const KIND_WORD = { expense: 'Bill', income: 'Income', transfer: 'Transfer' } as const;

/** Bills, subscriptions and regular income: confirm what's due, see what's coming, manage the rules. */
export function Recurring() {
  const L = useLedger();
  const fmt = useFmt();
  const [subscription, setSubscription] = useState(false);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const due = useMemo(() => dueOccurrences(L.recurring, L.today), [L.recurring, L.today]);
  const coming = useMemo(() => {
    const own = upcomingOccurrences(L.recurring, L.today, 30).map((o) => ({ key: `${o.rule.id}-${o.date}`, date: o.date, name: o.rule.name, amount: o.rule.amountMinor, currency: L.accountsById.get(o.rule.accountId)?.currencyCode ?? L.base, sub: KIND_WORD[o.rule.kind], to: undefined as string | undefined, tag: null as null | { tone: 'good' | 'warn' | 'bad' | 'neutral'; text: string } }));
    const debts = upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 30).filter(paymentListed).map((p) => ({ key: `d-${p.accountId}-${p.dueDate}-${p.statementId ?? ''}`, date: p.dueDate, name: L.accountsById.get(p.accountId)?.name ?? 'Debt', amount: p.amountMinor, currency: p.currency, sub: payInFull(p) ? payInFullNote(L.accountsById.get(p.accountId)) : p.label === 'installment' ? 'Loan installment' : p.source === 'estimate' ? 'Estimated card minimum' : 'Card minimum', to: `/accounts/${p.accountId}`, tag: { tone: REMINDER_TONE[p.status], text: REMINDER_LABEL[p.status] } }));
    return [...own, ...debts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
  }, [L.recurring, L.state, L.today, L.settings.reminderLeadDays, L.accountsById, L.base]);
  const schedule = readPaySchedule(L.settings.payday);
  const payday = schedule ? nextPayday(schedule, L.today) : null;
  const add = <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New recurring</button>;
  const monthly = L.recurring.filter((r) => !r.isPaused && r.kind === 'expense' && (L.accountsById.get(r.accountId)?.currencyCode ?? L.base) === L.base).reduce((s, r) => s + monthlyEquivalent(r.amountMinor, r.frequency), 0);

  return (
    <Page title="Bills & recurring" back="/more" action={<HeaderAdd onClick={() => setEditing('new')} />}>
      {L.recurring.length === 0 && coming.length === 0 ? (
        <Card><EmptyState icon={<CalendarClock className="size-6" aria-hidden />} title="Nothing recurring yet" action={add}>Add rent, subscriptions or your paycheck. When one comes due you confirm it and it becomes a normal transaction. Nothing is recorded on its own.</EmptyState></Card>
      ) : null}

      {L.recurring.length > 0 && (
        <section className="hero" aria-labelledby="bills-hero">
          <div className="relative z-[1]">
            <p id="bills-hero" className="text-[13px] font-semibold text-hero-muted">Bills and subscriptions, every month</p>
            <HeroAmount text={fmt.money(monthly, L.base)} currency={L.base} />
            <p className="mt-1 text-[13px] text-hero-muted">About this much a month, with weekly and yearly bills spread out. Paused rules and income aren’t counted.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="hero-chip">{L.recurring.filter((r) => !r.isPaused).length} active</span>
              {coming.length > 0 && <span className="hero-chip">{coming.length} in the next 30 days</span>}
              {due.length > 0 && <span className={`hero-chip ${due.some((o) => o.daysUntil < 0) ? 'bad' : 'warn'}`}>{due.length} to confirm</span>}
            </div>
          </div>
        </section>
      )}

      {due.length > 0 && (
        <>
          <SectionTitle title={`Due now (${due.length})`} />
          <ul className="card divide-y divide-line px-4 py-1">{due.map((o) => <DueRow key={`${o.rule.id}-${o.date}`} o={o} />)}</ul>
        </>
      )}

      {(coming.length > 0 || L.recurring.length > 0) && (
        <>
        {(payday ? [
          { title: 'Before payday', aside: `Payday ${fmt.date(payday, 'short')}`, rows: coming.filter((c) => c.date <= payday), empty: 'Nothing due before payday.' },
          { title: 'After payday', aside: 'Next 30 days', rows: coming.filter((c) => c.date > payday), empty: '' },
        ] : [{ title: 'Coming up', aside: 'Next 30 days', rows: coming, empty: 'Nothing due in the next 30 days.' }]).filter((g) => g.rows.length || g.empty).map((g, gi, all) => (
          <Fragment key={g.title}>
        <SectionTitle title={g.title} aside={g.aside} />
        <div className="card px-4 py-1">
          {g.rows.length ? (
            <ul className="divide-y divide-line">
              {g.rows.map((c) => {
                const body = (
                  <>
                    <DateTile date={c.date} tone={c.tag?.tone === 'bad' ? 'late' : c.date === L.today ? 'today' : 'plain'} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{c.name}</span><span className="muted block text-[13px]">{fmt.date(c.date, 'weekday')} · {c.sub}</span></span>
                    <span className="flex flex-col items-end gap-1">{c.amount !== null && <span className="tnum font-semibold">{fmt.money(c.amount, c.currency)}</span>}{c.tag && <StatusBadge tone={c.tag.tone}>{c.tag.text}</StatusBadge>}</span>
                  </>
                );
                return <li key={c.key}>{c.to ? <Link to={c.to} className="flex min-h-[68px] items-center gap-3 py-2 active:opacity-70">{body}</Link> : <div className="flex min-h-[68px] items-center gap-3 py-2">{body}</div>}</li>;
              })}
            </ul>
          ) : <p className="muted py-3 text-sm">{g.empty}</p>}
          {gi === all.length - 1 && <p className="muted border-t border-line py-2.5 text-[12px]">Includes card and loan payments from your statements and loan schedules.{payday ? ' Safe to spend holds back what is due up to and including payday; the pay covers what comes after.' : ''}</p>}
        </div>
          </Fragment>
        ))}
        </>
      )}

      {L.recurring.length > 0 && (
        <>
        <SectionTitle title="Your rules" aside={monthly > 0 ? <span className="tnum">≈ {fmt.money(monthly, L.base)} a month in bills</span> : undefined} />
          <ul className="card divide-y divide-line px-4 py-1">
            {L.recurring.map((r) => {
              const next = nextOccurrence(r, L.today);
              const cur = L.accountsById.get(r.accountId)?.currencyCode ?? L.base;
              const Icon = r.kind === 'transfer' ? ArrowLeftRight : categoryIcon(r.categoryId ? L.categoriesById.get(r.categoryId)?.iconKey : null);
              return (
                <li key={r.id}>
                  <button type="button" className="flex w-full min-h-[64px] items-center gap-3.5 py-2 text-left active:opacity-70" onClick={() => setEditing(r.id)} aria-label={`Edit recurring: ${r.name}`}>
                    <IconTile tone={r.isPaused ? 'neutral' : r.kind === 'income' ? 'good' : 'accent'}><Icon className="size-5" aria-hidden /></IconTile>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.name}</span><span className="muted block text-[13px]">{KIND_WORD[r.kind]} · {FREQUENCY_LABEL[r.frequency].toLowerCase()}{r.isPaused ? ' · paused' : next ? ` · next ${fmt.date(next, 'short')}` : ' · ended'}</span></span>
                    <span className="tnum font-semibold">{fmt.money(r.amountMinor, cur)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <BillSuggestionsCard />
      <SubscriptionsCard onOpen={setEditing} />
      <button className="btn" onClick={()=>setSubscription(true)}>Add subscription</button>
      {subscription && <RuleSheet subscription onClose={()=>setSubscription(false)}/>}
      {editing && <RuleSheet id={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Page>
  );
}

function DueRow({ o }: { o: Occurrence }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const { rule } = o;
  const currency = L.accountsById.get(rule.accountId)?.currencyCode ?? L.base;
  const [changing, setChanging] = useState(false);
  const [amount, setAmount] = useState(toInputString(rule.amountMinor, currency));
  const [error, setError] = useState('');
  const { busy, run } = useAction();
  const word = o.daysUntil === 0 ? 'Due today' : `${-o.daysUntil} day${o.daysUntil === -1 ? '' : 's'} overdue`;

  async function record() {
    setError('');
    try {
      let amountMinor: number | undefined;
      if (changing) {
        const r = parseMoneyInput(amount, currency, L.settings.locale);
        if (!r.ok) throw new ValidationError({ amountMinor: parseMoneyMessage(r.error, currency) });
        amountMinor = r.minor;
      }
      await confirmOccurrence(getDb(), rule.id, o.date, { amountMinor });
      toast(`${rule.name} recorded`);
    } catch (e) {
      setError(e instanceof ValidationError ? e.message : 'That didn’t save. Nothing was changed.');
    }
  }
  async function skip() {
    await skipOccurrence(getDb(), rule.id, o.date);
    toast(`${rule.name} skipped`, { action: { label: 'Undo', run: () => unskipOccurrence(getDb(), rule.id, o.date) } });
  }
  return (
    <li className="space-y-2 py-3">
      <div className="row">
        <span className="min-w-0"><span className="block truncate font-semibold">{rule.name}</span><span className="muted block text-[13px]">{fmt.date(o.date, 'weekday')} · {L.accountsById.get(rule.accountId)?.name}{rule.toAccountId ? ` → ${L.accountsById.get(rule.toAccountId)?.name}` : ''}</span></span>
        <span className="flex flex-col items-end gap-1"><span className="tnum font-semibold">{fmt.money(rule.amountMinor, currency)}</span><StatusBadge tone={o.daysUntil < 0 ? 'bad' : 'warn'}>{word}</StatusBadge></span>
      </div>
      {changing && <MoneyField label={`Amount for ${rule.name}`} id={`amt-${rule.id}-${o.date}`} value={amount} onChange={setAmount} currency={currency} />}
      {error && <p role="alert" className="text-[13px] text-bad">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary flex-1" onClick={() => void run(record)} disabled={busy} aria-label={`Record ${rule.name} for ${fmt.date(o.date)}`}>{rule.kind === 'income' ? 'Record income' : rule.kind === 'transfer' ? 'Record transfer' : 'Record payment'}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setChanging((v) => !v)} aria-expanded={changing}>{changing ? 'Usual amount' : 'Change amount'}</button>
        <button type="button" className="btn btn-ghost" onClick={() => void run(skip)} disabled={busy} aria-label={`Skip ${rule.name} for ${fmt.date(o.date)}`}>Skip</button>
      </div>
    </li>
  );
}
