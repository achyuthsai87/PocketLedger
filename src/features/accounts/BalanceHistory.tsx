import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { addDays, diffDays } from '@/domain/dates';
import { isCounted } from '@/domain/journal';
import { ACCOUNT_TYPES } from '@/domain/types';
import { Card } from '@/components/ui';

export function BalanceHistory({ id, start, end }: { id: string; start: string; end: string }) {
  const { state, fmt, accountsById } = useLedger();
  const account = accountsById.get(id)!;
  const currency = account.currencyCode;
  const liability = ACCOUNT_TYPES[account.accountType].liability;
  const [cursor, setCursor] = useState<number>();
  const days = diffDays(start, end);
  const points = useMemo(() => {
    if (days < 0) return [];
    const entries = new Map(state.entries.filter((e) => isCounted(e) && e.date <= end).map((e) => [e.id, e.date]));
    // Carry the opening balance and every earlier posting into the first closing balance.
    const steps = Math.min(days, 365);
    const deltas = Array<number>(steps + 1).fill(0);
    for (const line of state.postings) {
      if (line.ledgerKind !== 'account' || line.ledgerId !== id) continue;
      const date = entries.get(line.entryId);
      if (!date) continue;
      const index = date <= start ? 0 : Math.ceil((diffDays(start, date) * steps) / days);
      deltas[index] = (deltas[index] ?? 0) + line.amountMinor;
    }
    let balance = 0;
    return deltas.map((v, i) => ({
      date: addDays(start, Math.floor((i * days) / (steps || 1))),
      value: (balance += v) * (liability ? -1 : 1),
    }));
  }, [state, id, start, end, days, liability]);
  const last = points.length - 1;
  const active = points[cursor ?? last] ?? points[last];
  if (!active) return <Card>No balance history in this period.</Card>;
  const values = points.map((p) => p.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const flat = low === high;
  const span = high - low || 1;
  const x = (i: number) => 72 + (240 * i) / (last || 1);
  const y = (v: number) => (flat ? 73 : 129 - (112 * (v - low)) / span);
  const ticks = flat ? [low] : Array.from(new Set([0, 1, 2, 3, 4].map((i) => Math.round(low + (span * i) / 4))));
  const labels = ticks.map((v) => fmt.money(v, currency, { compact: true }));
  const distinct = new Set(labels).size === ticks.length;
  const title = liability ? (active.value < 0 ? 'In credit' : 'Owed') : 'Balance';
  const amount = fmt.money(liability ? Math.abs(active.value) : active.value, currency);
  const label = (i: number) => fmt.date(points[i]!.date, days > 330 ? 'medium' : 'short');
  return (
    <Card className="!py-3">
      <div className="flex flex-wrap justify-between gap-1 text-sm">
        <span className="muted">
          {title} · {fmt.date(active.date, 'short')}
        </span>
        <strong className="tnum">{amount}</strong>
      </div>
      <div className="relative">
        <svg
          className="w-full max-h-60"
          viewBox="0 0 320 158"
          role="img"
          aria-label={
            (liability ? 'Debt history from ' : 'Balance history from ') + label(0) + ' to ' + label(last)
          }
        >
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1="72" x2="312" y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray="2 5" />
              <text
                x="65"
                y={y(v) + 4}
                textAnchor="end"
                fontSize="10"
                textLength={!distinct || (flat && fmt.money(v, currency).length > 10) ? 62 : undefined}
                lengthAdjust="spacingAndGlyphs"
                fill="var(--ink2)"
              >
                {flat ? fmt.money(v, currency) : distinct ? labels[i] : fmt.money(v, currency)}
              </text>
            </g>
          ))}
          {last>0 && <polygon fill="var(--focus)" opacity=".09" points={'72,132 '+points.map((p,i)=>x(i)+','+y(p.value)).join(' ')+' 312,132'}/>}
          {last>0 && <line x1={x(cursor??last)} x2={x(cursor??last)} y1={12} y2={132} stroke="var(--focus)" strokeDasharray="3 3"/>}
          <polyline
            points={last ? points.map((p, i) => x(i) + ',' + y(p.value)).join(' ') : '72,73 312,73'}
            fill="none"
            stroke="var(--focus)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <circle cx={last ? x(cursor ?? last) : 192} cy={y(active.value)} r="4" fill="var(--focus)" />
          <text x="72" y="150" fontSize="11" fill="var(--ink2)">
            {label(0)}
          </text>
          {last > 0 && (
            <text x="312" y="150" textAnchor="end" fontSize="11" fill="var(--ink2)">
              {label(last)}
            </text>
          )}
        </svg>
        {last > 0 && (
          <input
            type="range"
            className="absolute inset-y-0 left-[22%] h-full w-[76%] cursor-crosshair opacity-0 focus-visible:opacity-40"
            aria-label="Inspect balance history"
            aria-valuetext={fmt.date(active.date) + ' ' + title + ' ' + amount}
            min={0}
            max={last}
            value={cursor ?? last}
            onChange={(e) => setCursor(+e.target.value)}
          />
        )}
      </div>
    </Card>
  );
}
