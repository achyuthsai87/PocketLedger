import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { diffDays } from '@/domain/dates';
import { accountHistory } from '@/domain/accountHistory';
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
    try {
      return accountHistory(state, id, start, end, liability);
    } catch (error) {
      if (error instanceof Error && error.name === 'MoneyError') return null;
      throw error;
    }
  }, [state, id, start, end, liability]);
  if (!points) return <Card>Balance history can’t be displayed accurately for this period.</Card>;
  const last = points.length - 1;
  const active = points[cursor ?? last] ?? points[last];
  if (!active) return <Card>No balance history in this period.</Card>;
  const values = points.map((p) => p.value);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const y = (v: number) => 88 - 84 * (v - low) / (high - low || 1);
  const x = (i: number) => last ? 320 * i / last : 160;
  const line = points.map((p,i) => (i ? 'L' : 'M') + x(i) + ' ' + y(p.value)).join(' ');
  const first = points[0]!.value;
  const delta = active.change;
  const money = (v: number) => fmt.money(v, currency);
  const label = (date: string) => fmt.date(date, days > 330 ? 'medium' : 'short');
  return (
    <section className="account-chart">
      <div>
        <b>{delta === 0 ? 'No change' : (delta > 0 ? 'Up ' : 'Down ') + money(Math.abs(delta))}</b>
        <small>{label(start)} – {label(active.date)}</small>
      </div>
      <div className="relative">
        <svg viewBox="0 0 320 90" role="img" aria-label={(liability ? 'Debt history' : 'Balance history') + ' from ' + money(first) + ' to ' + money(points[last]!.value)}>
          {last > 0 && <>
            <path d={line + 'L320 ' + y(0) + 'H0Z'} fill="#7c5cf022" />
            <path d={line} stroke="#7c5cf0" strokeWidth="3" fill="none" />
          </>}
          <path d={'M0 ' + y(0) + 'H320'} stroke="#8886" />
          {(cursor !== undefined || !last) && <circle cx={x(cursor ?? last)} cy={y(active.value)} r="4" fill="var(--v)" />}
        </svg>
        {last > 0 && <input type="range" className="absolute inset-0 h-full w-full cursor-crosshair opacity-0 focus-visible:opacity-40"
          aria-label="Inspect balance history" aria-valuetext={fmt.date(active.date) + ' ' + money(active.value)}
          min={0} max={last} value={cursor ?? last} onChange={e=>setCursor(+e.target.value)} />}
      </div>
      <div><small>Scale starts at {money(low)}</small><small>{money(first)} → {money(active.value)}</small></div>
    </section>
  );
}
