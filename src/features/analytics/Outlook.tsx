import { Sheet } from '@/components/ui';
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
            open: payments.length ? () => select(p.date) : undefined,
          };
        })}
      />
      {bills.length > 0 && (
        <details className="ana-timeline" open={bills.length <= 4}>
          <summary>
            {bills.length} planned outflow{bills.length === 1 ? '' : 's'}
          </summary>
          {bills.map((event, i) => (
            <button type="button" key={i} onClick={() => select(event.date)}>
              <small>{date(event.date)}</small>
              <span>{event.label}</span>
              <b>
                {event.estimated ? '≈ ' : ''}
                {money(event.amountMinor!)} ›
              </b>
            </button>
          ))}
        </details>
      )}
      {selected && (
        <Sheet open title={'Payments · ' + fmt.date(selected)} done onClose={() => select('')}>
          {bills
            .filter((e) => e.date === selected)
            .map((event, i) => (
              <section key={i} className="py-3">
                <h3 className="font-semibold">{event.label}</h3>
                <strong className="text-2xl">{money(event.amountMinor!)}</strong>
                <p>
                  {event.estimated ? 'Estimated' : 'Scheduled'}
                  {event.overdue ? ' · Overdue' : ''}
                </p>
                {event.note && <p>{event.note}</p>}
              </section>
            ))}
          {points
            .filter((p) => p.date === selected)
            .map((p) => (
              <p key={p.date}>Projected end-of-day cash · {money(p.balanceMinor)}</p>
            ))}
        </Sheet>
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
