import { useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { categoryEvidence, type periodInsights } from '@/domain/analytics';
import type { Period } from '@/domain/dates';

type Report = ReturnType<typeof periodInsights>;

function Evidence({ id, period, currency }: { id: string; period: Period; currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const rows = categoryEvidence(L.state, period, currency, id);
  if (!rows.length) return null;
  return (
    <div className="mt-2">
      <p className="muted text-xs">{fmt.date(period.start)} – {fmt.date(period.end)} · category amounts</p>
      {rows.map(({ entry, amount }) => (
        <button key={entry.id} type="button" className="row min-h-11 w-full gap-2 text-left text-sm" onClick={() => openSheet({ kind: 'tx', id: entry.id })}>
          <span className="min-w-0 truncate">{fmt.date(entry.date, 'short')} · {entry.merchant || entry.payer || entry.description || (entry.kind === 'refund' ? 'Refund' : 'View entry')}</span>
          <span className="tnum shrink-0 underline">{fmt.money(amount, currency)}</span>
        </button>
      ))}
    </div>
  );
}

export function PeriodStory({ report, budgets }: { report: Report; budgets: { total: number; over: number; near: number } | null }) {
  const [showDrivers, setShowDrivers] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const L = useLedger();
  const fmt = useFmt();
  const { summary: s, before, current, previous, moves, spending, income } = report;
  const m = (n: number) => fmt.money(n, s.currency);
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Uncategorized';
  const net = s.netCashFlow;
  const headline = current.start > L.today ? 'This period hasn’t started.'
    : !s.entryCount ? 'No posted activity in this period.'
    : s.spending < 0 ? `Refunds exceeded purchases by ${m(-s.spending)}.`
    : !s.income && s.spending ? `${m(s.spending)} spent with no income recorded.`
    : net < 0 ? `Spending exceeded income by ${m(-net)}.`
    : net > 0 ? `Income exceeded spending by ${m(net)}.`
    : s.income ? 'Income and spending were equal.' : 'No net income or spending.';
  const delta = before ? net - before.netCashFlow : 0;
  const biggest = moves[0];
  const lead = spending[0] ?? income[0];
  const note = biggest
    ? `${name(biggest.id)} ${biggest.kind === 'income' ? 'income' : 'net spending'} ${biggest.delta > 0 ? 'rose' : 'fell'} by ${m(Math.abs(biggest.delta))}.`
    : lead && lead.amountMinor > 0 ? `Largest ${spending.length ? 'spending category' : 'income source'} · ${name(lead.categoryId)} ${m(lead.amountMinor)}` : null;
  const categories = [...spending, ...income];
  const breakdown = moves.length ? moves : categories.map(c => ({
    id: c.categoryId, amount: c.amountMinor, old: 0, delta: 0, kind: L.categoriesById.get(c.categoryId)?.type,
  }));
  return (
    <div className="mt-3 space-y-2 text-sm">
      <p className="text-xl font-semibold leading-tight">{headline}</p>
      {before && moves.length > 1 && <p>Net cash flow {delta === 0 ? 'matched the previous period' : `was ${m(Math.abs(delta))} ${delta > 0 ? 'higher' : 'lower'}`}{delta !== 0 ? ' than in the previous period' : ''}.</p>}
      {before && <p className="muted text-xs">{fmt.date(current.start)} – {fmt.date(current.end)} vs {fmt.date(previous.start)} – {fmt.date(previous.end)}</p>}
      {note && <p className="font-medium">{note}</p>}
      {s.refunds > 0 && <p>{m(s.grossSpending)} charged − {m(s.refunds)} refunded = {m(s.spending)} net spending.</p>}
      {breakdown.length > 0 && (
        <button type="button" className="min-h-11 font-semibold underline" aria-expanded={showDrivers} onClick={() => { setExpanded([]); setShowDrivers(v => !v); }}>
          {showDrivers ? 'Hide breakdown' : 'See what drove this'}
        </button>
      )}
      {showDrivers && breakdown.length > 0 && (
        <div className="divide-y divide-line">
          <h2 className="h2 py-2">{moves.length ? 'What changed' : 'Behind the totals'}</h2>
          {before && <p className="py-2">Income {m(before.income)} → {m(s.income)} · Net spending {m(before.spending)} → {m(s.spending)}</p>}
          {budgets && budgets.total > 0 && <p className="py-2">Monthly budgets · {budgets.over} over, {budgets.near} near the limit, {budgets.total - budgets.over - budgets.near} on track</p>}
          {breakdown.map(row => (
            <details key={row.id} className="py-2" onToggle={event => {
              const open = event.currentTarget.open;
              setExpanded(ids => open ? [...ids, row.id] : ids.filter(id => id !== row.id));
            }}>
              <summary className="cursor-pointer py-1">
                <span className="font-semibold">{name(row.id)}</span> · {row.kind === 'income' ? 'income' : 'net spending'}
                <span className="tnum mt-1 block">{moves.length ? `${m(row.old)} → ${m(row.amount)} (${fmt.money(row.delta, s.currency, { signDisplay: 'exceptZero' })})` : m(row.amount)}</span>
              </summary>
              {expanded.includes(row.id) && <Evidence id={row.id} period={current} currency={s.currency} />}
              {expanded.includes(row.id) && before && <Evidence id={row.id} period={previous} currency={s.currency} />}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
