import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { HeroAmount } from '@/components/HeroAmount';
import { safeToSpend, type Commitment, type SafeToSpend } from '@/domain/safeToSpend';
import { diffDays } from '@/domain/dates';

export function useSafeToSpend(): SafeToSpend {
  const L = useLedger();
  return useMemo(() => safeToSpend({
    state: L.state, recurring: L.recurring, budgets: L.plans.budgets, goals: L.plans.goals, contributions: L.plans.contributions,
    today: L.today, currency: L.base, prefs: L.prefs, leadDays: L.settings.reminderLeadDays,
  }), [L.state, L.recurring, L.plans, L.today, L.base, L.prefs, L.settings.reminderLeadDays]);
}

type Marker = { at: number; kind: 'coming' | 'today' | 'overdue'; labels: string[] };

/** Commitments drawn as ticks between today and the end of the month. Same-day items share one marker. */
function markers(r: SafeToSpend): Marker[] {
  const span = Math.max(1, diffDays(r.asOf, r.period.end));
  const byDay = new Map<string, Marker>();
  for (const c of r.commitments) {
    if (c.date > r.period.end) continue;
    const day = c.overdue ? r.asOf : c.date;
    const kind: Marker['kind'] = c.overdue ? 'overdue' : diffDays(r.asOf, c.date) <= 0 ? 'today' : 'coming';
    const m = byDay.get(day) ?? { at: Math.min(1, Math.max(0, diffDays(r.asOf, day) / span)), kind, labels: [] };
    if (kind === 'overdue' || (kind === 'today' && m.kind === 'coming')) m.kind = kind;
    m.labels.push(c.label);
    byDay.set(day, m);
  }
  return [...byDay.values()];
}

const MARK: Record<Marker['kind'], string> = {
  coming: 'border-[2.5px] border-[#f2b867] bg-[#3f3356]',
  today: 'bg-[#f2b867]',
  overdue: 'border-[2.5px] border-[#ff8a80] bg-[#ff8a80]/40',
};

function Runway({ r, end }: { r: SafeToSpend; end: string }) {
  const list = markers(r);
  const urgent = list.find((m) => m.at === 0 && m.kind !== 'coming');
  return (
    <div className="mt-6" aria-hidden>
      <div className="relative mx-2.5 h-5">
        <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-[var(--hero-track)]" />
        {list.filter((m) => m !== urgent).map((m, i) => (
          <span key={i} className={`absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full ${MARK[m.kind]}`} style={{ left: `${m.at * 100}%` }} />
        ))}
        <span className="absolute left-0 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#d8cdf3]" style={urgent ? { background: urgent.kind === 'overdue' ? '#ff8a80' : '#f2b867' } : undefined} />
        <span className="absolute left-full top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-[#d8cdf3] bg-[#4c3d63]" />
      </div>
      <div className="mt-1.5 flex justify-between text-[13px] font-semibold text-white/85">
        <span>{urgent ? (urgent.kind === 'overdue' ? 'Today · overdue' : 'Today · due') : 'Today'}</span>
        <span>{end}</span>
      </div>
    </div>
  );
}

function summary(r: SafeToSpend, commitments: Commitment[], m: (n: number) => string, endShort: string) {
  const overdue = commitments.filter((c) => c.overdue);
  if (overdue.length) return { tone: 'bad', text: overdue.length === 1 ? `${overdue[0]!.label} is overdue · already set aside` : `${overdue.length} payments are overdue · already set aside` };
  const n = commitments.length;
  if (!n) return null;
  return { tone: 'warn', text: `${n} ${n === 1 ? 'payment' : 'payments'} before ${endShort} · ${m(r.reservedMinor)} reserved` };
}

/** The plum answer card: how much is free after everything already planned, with the working one tap away. */
export function SafeToSpendCard({ r }: { r: SafeToSpend }) {
  const fmt = useFmt();
  const [open, setOpen] = useState(false);
  if (r.status === 'none') return null;
  const m = (n: number) => fmt.money(n, r.currency);
  const short = r.status === 'short';
  const inMonth = r.commitments.filter((c) => c.date <= r.period.end);
  const overdue = inMonth.filter((c) => c.overdue).length;
  const endShort = fmt.date(r.period.end, 'short');
  const line = summary(r, inMonth, m, endShort);
  const amount = short ? `−${m(r.shortfallMinor)}` : m(r.restOfMonthMinor);
  return (
    <section className={`hero ${short ? 'short' : ''}`} aria-labelledby="sts-title">
      <div className="relative z-[1]">
        <div className="flex items-center justify-between gap-3">
          <h2 id="sts-title" className="text-[17px] font-semibold text-white/90">Safe to spend</h2>
          {short ? <span className="hero-chip bad">Short</span>
            : overdue ? <span className="hero-chip bad">{overdue} overdue</span>
              : <span className="hero-chip good">On track</span>}
        </div>
        <HeroAmount text={amount} currency={r.currency} className="mt-3 text-white" />
        <p className="mt-3 text-[17px] text-white/85">
          {short
            ? <>Planned payments before {endShort} are more than your checking and cash.</>
            : <>About <strong className="font-semibold text-white">{m(r.perDayMinor)} a day</strong> until {endShort}</>}
        </p>
        <Runway r={r} end={`Month end ${endShort}`} />
        {line && (
          <p className="mt-3 flex items-start gap-2 text-[14px] text-white/85">
            <span className={`mt-1 size-3 flex-none rounded-full border-2 ${line.tone === 'bad' ? 'border-[#ff8a80] bg-[#ff8a80]' : 'border-[#f2b867]'}`} aria-hidden />
            {line.text}
          </p>
        )}
        <button type="button" aria-expanded={open} aria-controls="sts-working" onClick={() => setOpen((v) => !v)}
          className="mt-4 flex min-h-11 w-full items-center justify-between border-t border-white/15 pt-3 text-left text-[17px] font-medium text-white/90">
          How it’s calculated<ChevronDown className={`size-5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {open && <Working r={r} m={m} short={short} />}
      </div>
    </section>
  );
}

function Working({ r, m, short }: { r: SafeToSpend; m: (n: number) => string; short: boolean }) {
  const fmt = useFmt();
  return (
    <div id="sts-working" className="pt-2 text-[14px] text-white/85">
      <dl className="tnum space-y-1.5">
        <div className="flex justify-between gap-3"><dt>Checking and cash</dt><dd>{m(r.spendableMinor)}</dd></div>
        {r.lines.map((l) => (
          <div key={l.key}>
            <div className="flex justify-between gap-3"><dt>− {l.label}</dt><dd>{m(l.amountMinor)}</dd></div>
            {l.items.length > 0 && (
              <ul className="ml-3 text-[13px] text-white/70">
                {l.items.slice(0, 6).map((it, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate">{it.label}{it.date ? ` · ${fmt.date(it.date, 'short')}` : ''}</span><span>{it.amountMinor === null ? 'amount unknown' : m(it.amountMinor)}</span></li>)}
                {l.items.length > 6 && <li>and {l.items.length - 6} more</li>}
              </ul>
            )}
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-white/15 pt-1.5 font-semibold text-white"><dt>= Safe to spend</dt><dd>{short ? `−${m(r.shortfallMinor)}` : m(r.restOfMonthMinor)}</dd></div>
      </dl>
      {!short && r.discretionaryBudgetMinor > 0 && (
        <p className="mt-3 text-[13px]">
          Your budgets for extras have {m(r.discretionaryBudgetMinor)} left. That isn’t held back, so you can spend it; if you also want to keep to those budgets, {r.cautiousRestMinor > 0 ? `plan on ${m(r.cautiousRestMinor)}` : 'you’d have nothing left'}.
        </p>
      )}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-white/70">
        <li>Each obligation is subtracted once. Transfers between your own accounts are not spending, and a card is only counted when it is paid.</li>
        {r.limitations.map((t) => <li key={t}>{t}</li>)}
      </ul>
      <p className="mt-2 text-[13px] text-white/70">This is an estimate from what you’ve recorded. <Link to="/budget" className="text-white underline">Budgets</Link> and <Link to="/recurring" className="text-white underline">recurring bills</Link> make it more accurate.</p>
    </div>
  );
}
