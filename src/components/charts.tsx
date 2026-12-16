import { useReducedMotion } from 'motion/react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useFmt, useLedger } from '@/app/ledger';
import { currencyExponent, toDecimalString } from '@/domain/money';

export interface FlowPoint {
  label: string;
  fullLabel: string;
  income: number;
  spending: number;
}

/** Income vs spending columns, one hue per series, with a table fallback. */
export function CashFlowChart({ data, currency }: { data: FlowPoint[]; currency: string }) {
  const fmt = useFmt();
  const { settings } = useLedger();
  const reduce = useReducedMotion() || settings.reducedMotion === 'reduce';
  const toMajor = (minor: number) => Number(toDecimalString(minor, currency));
  // Spending is plotted as it is: a month where refunds exceed purchases has negative net spending and its bar points down.
  const rows = data.map((d) => ({ ...d, inc: toMajor(d.income), spd: toMajor(d.spending) }));
  const empty = data.every((d) => !d.income && !d.spending);
  const hasRefundMonth = data.some((d) => d.spending < 0);
  return (
    <div>
      <div className="mb-2 flex gap-4 text-[13px] text-ink2" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-income" />Income</span>
        <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-expense" />Spending</span>
        {hasRefundMonth && <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-transfer" />Net refund (more refunded than spent)</span>}
      </div>
      {empty ? (
        <p className="muted py-8 text-center text-sm">No income or spending recorded in these months yet.</p>
      ) : (
        <div className="h-48" role="img" aria-label={`Income and spending by month: ${data.map((d) => `${d.fullLabel} income ${fmt.money(d.income, currency)}, ${d.spending < 0 ? 'net refund' : 'spending'} ${fmt.money(Math.abs(d.spending), currency)}`).join('; ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barGap={2} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--line)' }} tick={{ fill: 'var(--ink2)', fontSize: 13 }} />
              <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: 'var(--ink2)', fontSize: 12 }} tickFormatter={(v: number) => fmt.money(Math.round(v * 10 ** currencyExponent(currency)), currency, { compact: true })} />
              <Tooltip cursor={{ fill: 'var(--chip)' }} contentStyle={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)' }}
                formatter={(_v, name, item) => name === 'inc' ? [fmt.money(item.payload.income, currency), 'Income'] : item.payload.spending < 0 ? [fmt.money(-item.payload.spending, currency), 'Net refund'] : [fmt.money(item.payload.spending, currency), 'Spending']}
                labelFormatter={(_l, p) => p?.[0]?.payload?.fullLabel ?? ''} />
              <Bar dataKey="inc" fill="var(--income)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={!reduce} animationDuration={450} />
              <ReferenceLine y={0} stroke="var(--line)" />
              <Bar dataKey="spd" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={!reduce} animationDuration={450}>
                {rows.map((r) => <Cell key={r.fullLabel} fill={r.spending < 0 ? 'var(--transfer)' : 'var(--expense)'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      <details className="mt-2">
        <summary className="muted min-h-11 cursor-pointer py-2 text-sm">Show as a table</summary>
        <div className="overflow-x-auto">
          <table className="tnum w-full text-sm">
            <thead><tr className="muted text-left"><th className="py-1 font-medium">Month</th><th className="py-1 text-right font-medium">Income</th><th className="py-1 text-right font-medium">Spending</th><th className="py-1 text-right font-medium">Net</th></tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.fullLabel} className="border-t border-line"><td className="py-1.5">{d.fullLabel}</td><td className="text-right">{fmt.money(d.income, currency)}</td><td className="text-right">{fmt.money(d.spending, currency)}{d.spending < 0 ? <span className="muted block text-[11px]">net refund</span> : null}</td><td className="text-right">{fmt.money(d.income - d.spending, currency)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}


export interface TrendPoint {
  label: string;
  fullLabel: string;
  value: number;
}

/** One series over time (net worth, debt owed). Single series: no legend; a table view is always available. */
export function TrendChart({ data, currency, name, color = 'var(--income)' }: { data: TrendPoint[]; currency: string; name: string; color?: string }) {
  const fmt = useFmt();
  const { settings } = useLedger();
  const reduce = useReducedMotion() || settings.reducedMotion === 'reduce';
  const rows = data.map((d) => ({ ...d, major: Number(toDecimalString(d.value, currency)) }));
  const first = data[0];
  const last = data[data.length - 1];
  const change = first && last ? last.value - first.value : 0;
  return (
    <div>
      {first && last && data.length > 1 && (
        <p className="muted mb-2 text-[13px]" role="status">
          {name} {change === 0 ? 'unchanged' : `${change > 0 ? 'up' : 'down'} ${fmt.money(Math.abs(change), currency)}`} since {first.fullLabel}.
        </p>
      )}
      <div className="h-48" role="img" aria-label={`${name} by month: ${data.map((d) => `${d.fullLabel} ${fmt.money(d.value, currency)}`).join('; ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--line)" />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--line)' }} tick={{ fill: 'var(--ink2)', fontSize: 13 }} interval="preserveStartEnd" minTickGap={16} />
            <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: 'var(--ink2)', fontSize: 12 }} tickFormatter={(v: number) => fmt.money(Math.round(v * 10 ** currencyExponent(currency)), currency, { compact: true })} />
            <Tooltip cursor={{ stroke: 'var(--line)' }} contentStyle={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)' }}
              formatter={(_v, _n, item) => [fmt.money(item.payload.value, currency), name]}
              labelFormatter={(_l, p) => p?.[0]?.payload?.fullLabel ?? ''} />
            <Area type="monotone" dataKey="major" stroke={color} strokeWidth={2} fill={color} fillOpacity={0.12} dot={{ r: 3, fill: color, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={!reduce} animationDuration={450} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2">
        <summary className="muted min-h-11 cursor-pointer py-2 text-sm">Show as a table</summary>
        <div className="overflow-x-auto">
          <table className="tnum w-full text-sm">
            <thead><tr className="muted text-left"><th className="py-1 font-medium">Month end</th><th className="py-1 text-right font-medium">{name}</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.fullLabel} className="border-t border-line"><td className="py-1.5">{d.fullLabel}</td><td className="text-right">{fmt.money(d.value, currency)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
