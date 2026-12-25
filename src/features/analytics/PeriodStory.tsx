import { useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { categoryEvidence, type periodInsights } from '@/domain/analytics';
import { shownName } from '@/domain/merchants';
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
          <span className="min-w-0 truncate">{fmt.date(entry.date, 'short')} · {shownName(entry) || (entry.kind === 'refund' ? 'Refund' : 'View entry')}</span>
          <span className="tnum shrink-0 underline">{fmt.money(amount, currency)}</span>
        </button>
      ))}
    </div>
  );
}

/** One sentence for the period's net result. */
export function periodHeadline(report: Report, today: string, m: (n: number) => string): string {
  const { summary: s, current } = report;
  const net = s.netCashFlow;
  return current.start > today ? 'This period hasn’t started.'
    : !s.entryCount ? 'No posted activity in this period.'
    : s.spending < 0 ? `Refunds exceeded purchases by ${m(-s.spending)}.`
    : !s.income && s.spending ? `${m(s.spending)} spent with no income recorded.`
    : net < 0 ? `Spending exceeded income by ${m(-net)}.`
    : net > 0 ? `Income exceeded spending by ${m(net)}.`
    : s.income ? 'Income and spending were equal.' : 'No net income or spending.';
}

/** Category-by-category changes, each opening the entries behind it. */
export function Drivers({ report, budgets }: { report: Report; budgets: { total: number; over: number; near: number } | null }) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const L = useLedger();
  const fmt = useFmt();
  const { summary: s, before, current, previous, moves, spending, income } = report;
  const m = (n: number) => fmt.money(n, s.currency);
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Uncategorized';
  const categories = [...spending, ...income];
  const breakdown = moves.length ? moves : categories.map(c => ({
    id: c.categoryId, amount: c.amountMinor, old: 0, delta: 0, kind: L.categoriesById.get(c.categoryId)?.type,
  }));
  return (
    <div className="divide-y divide-line text-sm">
      {before && <p className="py-2">Income {m(before.income)} → {m(s.income)} · Net spending {m(before.spending)} → {m(s.spending)}</p>}
      {before && <p className="muted py-2 text-xs">{fmt.date(current.start)} – {fmt.date(current.end)} vs {fmt.date(previous.start)} – {fmt.date(previous.end)}</p>}
      {s.refunds > 0 && <p className="py-2">{m(s.grossSpending)} charged − {m(s.refunds)} refunded = {m(s.spending)} net spending.</p>}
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
  );
}
