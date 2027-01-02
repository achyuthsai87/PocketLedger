import { useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown } from 'lucide-react';
import { useFmt } from '@/app/ledger';
import { DailyAmount } from '@/components/DailyAmount';
import { HeroAmount } from '@/components/HeroAmount';
import { type Commitment, type SafeToSpend } from '@/domain/safeToSpend';
import { diffDays } from '@/domain/dates';

type Marker = { at: number; kind: 'coming' | 'today' | 'overdue'; labels: string[] };

/** Commitments drawn as ticks between today and the last day covered. Same-day items share one marker. */
function markers(r: SafeToSpend): Marker[] {
  const span = Math.max(1, diffDays(r.asOf, r.period.end));
  const byDay = new Map<string, Marker>();
  for (const c of r.commitments) {
    if (c.date > r.period.end || c.optional) continue;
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
  coming: 'border-[2.5px] border-[#ff9f0a] bg-card',
  today: 'bg-[#ff9f0a]',
  overdue: 'border-[2.5px] border-[#ff453a] bg-[#ff453a]/40',
};

function Runway({ r, end, payday }: { r: SafeToSpend; end: string; payday: boolean }) {
  const list = markers(r);
  const urgent = list.find((m) => m.at === 0 && m.kind !== 'coming');
  return (
    <div className="mt-6" aria-hidden>
      <div className="relative mx-2.5 h-5">
        <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-[var(--hero-track)]" />
        {list.filter((m) => m !== urgent).map((m, i) => (
          <span key={i} className={`absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full ${MARK[m.kind]}`} style={{ left: `${m.at * 100}%` }} />
        ))}
        <span className="absolute left-0 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-btn" style={urgent ? { background: urgent.kind === 'overdue' ? '#ff453a' : '#ff9f0a' } : undefined} />
        <span className={`absolute left-full top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full ${payday ? 'bg-[#30d158]' : 'border-[2.5px] border-btn bg-card'}`} />
      </div>
      <div className="mt-1.5 flex justify-between text-[13px] font-semibold text-ink">
        <span>{urgent ? (urgent.kind === 'overdue' ? 'Today · overdue' : 'Today · due') : 'Today'}</span>
        <span>{end}</span>
      </div>
    </div>
  );
}

function summary(r: SafeToSpend, commitments: Commitment[], m: (n: number) => string, endShort: string, late: string | null) {
  if (late) return { tone: 'warn', text: `Pay due ${late} isn’t recorded yet, so it isn’t counted` };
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
  if (r.status === 'none') return (
    <section className="hero" aria-labelledby="sts-title">
      <div className="relative z-[1]">
        <h2 id="sts-title" className="text-[17px] font-semibold">Safe to spend</h2>
        <p className="mt-2 text-[15px]">Add a checking or cash account in {r.currency} to see what’s available after bills. Savings and credit limits are excluded.</p>
        <Link className="mt-3 inline-flex min-h-11 items-center rounded-full bg-chip px-4 text-sm font-semibold" to="/accounts">Manage accounts</Link>
      </div>
    </section>
  );
  const m = (n: number) => fmt.money(n, r.currency);
  const short = r.status === 'short';
  const cushion = r.status === 'cushion';
  // What's held back: a statement's optional remainder is listed on Home but isn't part of the figure.
  const inMonth = r.commitments.filter((c) => c.date <= r.period.end && !c.afterPayday && !c.optional);
  const overdue = inMonth.filter((c) => c.overdue).length;
  // A payment with no known amount isn't held back, so the figure can't be called on track.
  const unknown = inMonth.some((c) => c.amountMinor === null);
  const endShort = fmt.date(r.period.end, 'short');
  const until = r.payday ? 'payday' : endShort;
  const line = summary(r, inMonth, m, r.payday ? 'payday' : endShort, r.latePayday ? fmt.date(r.latePayday, 'short') : null);
  const amount = short || cushion ? `−${m(r.shortfallMinor)}` : m(r.restOfMonthMinor);
  return (
    <section className={`hero cash-hero ${short ? 'short' : ''}`} aria-labelledby="sts-title">
      <div className="relative z-[1]">
        <button type="button" aria-expanded={open} aria-controls="sts-working" aria-label="How it’s calculated" onClick={() => setOpen(v => !v)} className="absolute inset-0 z-10 w-full rounded-xl" style={open ? {height:44} : undefined} />
        <div className="flex items-center justify-between gap-2">
          <ChevronDown className={`order-last size-4 shrink-0 ${open ? 'rotate-180' : ''}`} aria-hidden />
          <h2 id="sts-title" className="mr-auto text-[15px] font-semibold text-ink">Safe to spend</h2>
          {short ? <span className="hero-chip bad">Short</span>
            : cushion ? <span className="hero-chip warn">Using cushion</span>
            : overdue ? <span className="hero-chip bad">{overdue} overdue</span>
            : unknown ? <span className="hero-chip warn">Amount missing</span>
              : <span className="hero-chip good">On track</span>}
        </div>
        <HeroAmount text={amount} currency={r.currency} className="text-ink [--hero-size:29px] [--cents-size:18px] my-1" />
        <p className="text-sm text-ink">
          {short
            ? <>Planned payments before {until} are more than your checking and cash.</>
            : cushion
              ? <>Payments before {until} need {m(r.shortfallMinor)} of your {m(r.cushionMinor)} cushion.</>
              : <DailyAmount kind="cash" result={r} until={until} />}
        </p>
        {r.payday && !open && <span className="muted text-xs">Payday {endShort}</span>}
        {r.restOfMonthMinor > 0 && r.spendableMinor > 0 && m(0) !== '••••' && <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-chip" role="meter" aria-label="Share of available cash safe to spend" aria-valuemin={0} aria-valuemax={r.spendableMinor} aria-valuenow={Math.max(0,r.restOfMonthMinor)}>
          <div className="h-full rounded-full bg-accent" style={{width:Math.min(100,Math.max(0,100*r.restOfMonthMinor/r.spendableMinor))+'%'}} />
        </div>}
        {line && (line.tone === 'bad' || r.latePayday || open) && (
          <p className="mt-3 flex items-start gap-2 text-[15px] text-ink">
            <span className={`mt-1 size-3 flex-none rounded-full border-2 ${line.tone === 'bad' ? 'border-[#ff453a] bg-[#ff453a]' : 'border-[#ff9f0a]'}`} aria-hidden />
            {line.text}
          </p>
        )}
        {open && <>
          <Runway r={r} end={r.payday ? `Payday ${endShort}` : r.pastMonthEnd ? endShort : `Month end ${endShort}`} payday={!!r.payday} />
          <Working r={r} m={m} short={short} />
        </>}
      </div>
    </section>
  );
}

function Working({ r, m, short }: { r: SafeToSpend; m: (n: number) => string; short: boolean }) {
  const later = r.commitments.filter((c) => c.afterPayday);
  const fmt = useFmt();
  return (
    <div id="sts-working" className="pt-2 text-[15px] text-ink">
      <dl className="tnum space-y-1.5">
        <div className="flex justify-between gap-3"><dt>Checking and cash</dt><dd>{m(r.spendableMinor)}</dd></div>
        {r.lines.map((l) => (
          <div key={l.key}>
            <div className="flex justify-between gap-3"><dt>− {l.label}</dt><dd>{m(l.amountMinor)}</dd></div>
            {l.items.length > 0 && (
              <ul className="ml-3 text-[13px] text-ink2">
                {l.items.slice(0, 6).map((it, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate">{it.label}{it.date ? ` · ${fmt.date(it.date, 'short')}` : ''}</span><span>{it.amountMinor === null ? 'amount unknown' : m(it.amountMinor)}</span></li>)}
                {l.items.length > 6 && <li>and {l.items.length - 6} more</li>}
              </ul>
            )}
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-line pt-1.5 font-semibold text-ink"><dt>= Safe to spend{r.payday ? ` until payday, ${fmt.date(r.payday, 'short')}` : ''}</dt><dd>{r.restOfMonthMinor < 0 ? `−${m(-r.restOfMonthMinor)}` : m(r.restOfMonthMinor)}</dd></div>
      </dl>
      {!short && r.discretionaryBudgetMinor > 0 && (
        <p className="mt-3 text-[13px]">
          Your budgets for extras have {m(r.discretionaryBudgetMinor)} left. That isn’t held back, so you can spend it; if you also want to keep to those budgets, {r.cautiousRestMinor > 0 ? `plan on ${m(r.cautiousRestMinor)}` : 'you’d have nothing left'}.
        </p>
      )}
      {later.length > 0 && (
        <p className="mt-3 text-[13px]">After payday, not held back now: {later.slice(0, 4).map((c) => `${c.label} ${c.amountMinor === null ? '' : m(c.amountMinor) + ' '}on ${fmt.date(c.date, 'short')}`).join(', ')}{later.length > 4 ? ` and ${later.length - 4} more` : ''}.</p>
      )}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[13px] text-ink2">
        {r.payday ? <li>Runs to your next payday. Payments due on payday itself are held back, because the pay may come later that day. Your pay is never counted before you record it.</li> : <li>Runs to the end of the month, and always at least two weeks ahead. Set your payday in You → Money settings to run it to payday instead.</li>}
        <li>Each obligation is subtracted once. Transfers between your own accounts are not spending, and paying a card isn’t either: its recent purchases are held back when you make them.</li>
        {r.limitations.map((t) => <li key={t}>{fmt.text(t)}</li>)}
      </ul>
      <p className="mt-2 text-[13px] text-ink2">This is an estimate from what you’ve recorded. <Link to="/budget" className="text-ink underline">Budgets</Link> and <Link to="/recurring" className="text-ink underline">recurring bills</Link> make it more accurate.</p>
    </div>
  );
}
