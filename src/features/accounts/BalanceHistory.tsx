import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { addDays, diffDays } from '@/domain/dates';
import { isCounted } from '@/domain/journal';
import { currencyExponent } from '@/domain/money';
import { Card } from '@/components/ui';

export function BalanceHistory({ id, start, end }: { id: string; start: string; end: string }) {
  const { state, fmt, accountsById } = useLedger();
  const currency = accountsById.get(id)!.currencyCode;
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
      value: (balance += v),
    }));
  }, [state, id, start, end, days]);
  const last = points.length - 1;
  const active = points[cursor ?? last] ?? points[last];
  if (!active) return <Card>No balance history in this period.</Card>;
  const values = points.map((p) => p.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 10 ** currencyExponent(currency);
  const x = (i: number) => 72 + (240 * i) / (last || 1);
  const y = (v: number) => 129 - (112 * (v - low)) / span;
  const money = (v: number) => fmt.money(v, currency, { compact: true });
  const label = (i: number) => fmt.date(points[i]!.date, days > 330 ? 'medium' : 'short');
  return (
    <Card className="!py-3">
      <div className="flex flex-wrap justify-between gap-1 text-sm">
        <span className="muted">Balance · {fmt.date(active.date, 'short')}</span>
        <strong className="tnum">{fmt.money(active.value, currency)}</strong>
      </div>
      <div className="relative">
        <svg
          className="w-full max-h-60"
          viewBox="0 0 320 158"
          role="img"
          aria-label={'Balance history from ' + label(0) + ' to ' + label(last)}
        >
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}>
              <line
                x1="72"
                x2="312"
                y1={129 - i * 28}
                y2={129 - i * 28}
                stroke="var(--line)"
                strokeDasharray="2 5"
              />
              <text x="65" y={133 - i * 28} textAnchor="end" fontSize="10" fill="var(--ink2)">
                {money(Math.round(low + (span * i) / 4))}
              </text>
            </g>
          ))}
          <polyline
            points={last ? points.map((p, i) => x(i) + ',' + y(p.value)).join(' ') : '72,129 312,129'}
            fill="none"
            stroke="var(--focus)"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <circle cx={x(cursor ?? last)} cy={y(active.value)} r="4" fill="var(--focus)" />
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
            aria-valuetext={fmt.date(active.date) + ' ' + fmt.money(active.value, currency)}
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
