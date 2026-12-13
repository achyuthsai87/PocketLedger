import { useFmt } from '@/app/ledger';

/** Horizontal bars, one hue, amount at the end of each row. */
export function CategoryBars({ rows, currency, emptyText }: { rows: { id: string; name: string; amountMinor: number }[]; currency: string; emptyText: string }) {
  const fmt = useFmt();
  const max = Math.max(1, ...rows.map((r) => r.amountMinor));
  const total = rows.reduce((a, r) => a + r.amountMinor, 0);
  if (!rows.length) return <p className="muted py-4 text-sm">{emptyText}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.id}>
          <div className="row mb-1 text-[15px]">
            <span className="truncate">{r.name}</span>
            <span className="tnum font-semibold">{fmt.money(r.amountMinor, currency)}<span className="muted ml-1.5 text-xs font-normal">{total > 0 && r.amountMinor > 0 ? fmt.pct(r.amountMinor / total) : ''}</span></span>
          </div>
          <div className="h-2 rounded-r bg-transparent">
            <div className="h-full rounded-r bg-expense" style={{ width: `${Math.max(0, (r.amountMinor / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
