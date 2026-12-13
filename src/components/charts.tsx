import { useReducedMotion } from 'motion/react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useFmt, useLedger } from '@/app/ledger';
import { toDecimalString } from '@/domain/money';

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
  const rows = data.map((d) => ({ ...d, inc: toMajor(d.income), spd: toMajor(Math.max(d.spending, 0)) }));
  const empty = data.every((d) => !d.income && !d.spending);
  return (
    <div>
      <div className="mb-2 flex gap-4 text-[13px] text-ink2" aria-hidden>
        <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-income" />Income</span>
        <span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-full bg-expense" />Spending</span>
      </div>
      {empty ? (
        <p className="muted py-8 text-center text-sm">No income or spending recorded in these months yet.</p>
      ) : (
        <div className="h-48" role="img" aria-label={`Income and spending by month: ${data.map((d) => `${d.fullLabel} income ${fmt.money(d.income, currency)}, spending ${fmt.money(d.spending, currency)}`).join('; ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barGap={2} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: 'var(--line)' }} tick={{ fill: 'var(--ink2)', fontSize: 13 }} />
              <YAxis width={52} tickLine={false} axisLine={false} tick={{ fill: 'var(--ink2)', fontSize: 12 }} tickFormatter={(v: number) => fmt.money(Math.round(v * 100), currency, { compact: true })} />
              <Tooltip cursor={{ fill: 'var(--chip)' }} contentStyle={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, color: 'var(--ink)' }}
                formatter={(_v, name, item) => [fmt.money(name === 'inc' ? item.payload.income : item.payload.spending, currency), name === 'inc' ? 'Income' : 'Spending']}
                labelFormatter={(_l, p) => p?.[0]?.payload?.fullLabel ?? ''} />
              <Bar dataKey="inc" fill="var(--income)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={!reduce} animationDuration={450} />
              <Bar dataKey="spd" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={14} isAnimationActive={!reduce} animationDuration={450} />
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
                <tr key={d.fullLabel} className="border-t border-line"><td className="py-1.5">{d.fullLabel}</td><td className="text-right">{fmt.money(d.income, currency)}</td><td className="text-right">{fmt.money(d.spending, currency)}</td><td className="text-right">{fmt.money(d.income - d.spending, currency)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

