import { useMemo, useState } from 'react';
import { useSafeToSpendInput } from '@/app/useSafeToSpend';
import { useFmt } from '@/app/ledger';
import { cashForecast } from '@/domain/cashForecast';
import { Card, Line } from './Charts';

export function Outlook({ base }: { base: string }) {
  const [selected, select] = useState('');
  const input = useSafeToSpendInput();
  const fmt = useFmt();
  const forecast = useMemo(() => cashForecast(input), [input]);
  if (forecast.status === 'none' || base !== forecast.currency) return null;
  const { lowest, points, events, limitations } = forecast;
  const money = (v: number) => fmt.money(v, base);
  const date = (d: string) => fmt.date(d, 'short');
  const bills = events.filter((e) => !e.optional && (e.amountMinor ?? 0) < 0);
  return (
    <Card hero title="Projected checking and cash">
      <strong className="ana-lead">
        Low of {money(lowest.balanceMinor)} on {date(lowest.date)}
      </strong>
      <Line
        color={lowest.balanceMinor < 0 ? 'var(--r)' : 'var(--v)'}
        points={points.map((p, i) => {
          const payments = bills.filter((e) => e.date === p.date);
          return {
            label: i === 0 ? 'Today' : i === points.length - 1 ? date(p.date) : '',
            value: p.balanceMinor,
            detail: date(p.date) + ' · ' + money(p.balanceMinor),
            marker: payments.length > 0,
            open: payments.length ? () => select(selected === p.date ? '' : p.date) : undefined,
          };
        })}
      />
      {bills.length > 0 && (
        <details className="ana-timeline" open={!!selected || bills.length <= 4}>
          <summary>
            {selected
              ? 'Payments · ' + date(selected)
              : bills.length + ' planned outflow' + (bills.length === 1 ? '' : 's')}
          </summary>
          {selected && (
            <button className="mut" onClick={() => select('')}>
              Show all dates
            </button>
          )}
          {bills
            .filter((e) => !selected || e.date === selected)
            .map((event, i) => (
              <div key={i}>
                <small>{date(event.date)}</small>
                <span>{event.label}</span>
                <b>
                  {event.estimated ? '≈ ' : ''}
                  {money(event.amountMinor!)}
                </b>
              </div>
            ))}
        </details>
      )}
      {limitations.length > 0 && (
        <details className="mut">
          <summary>Forecast assumptions</summary>
          {limitations.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </details>
      )}
    </Card>
  );
}
