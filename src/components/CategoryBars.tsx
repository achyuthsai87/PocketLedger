import { CategoryGlyph } from './categoryIcons';
import { useFmt } from '@/app/ledger';

export interface CategoryBarRow { id: string; iconKey?: string; name: string; amountMinor: number }

/**
 * Horizontal bars, amount at the end of each row. A negative amount (refunds
 * larger than purchases in that category for the period) is drawn as a bar
 * of the same length rule in a different colour, with its minus sign and a
 * "net refund" label, so it is never shown as zero. Percentages are shares of
 * the positive total only, and refunds don't get one.
 */
export function CategoryBars({ rows, currency, emptyText, negativeLabel = 'Net refund' }: { rows: CategoryBarRow[]; currency: string; emptyText: string; negativeLabel?: string }) {
  const fmt = useFmt();
  if (!rows.length) return <p className="muted py-4 text-sm">{emptyText}</p>;
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.amountMinor)));
  const positiveTotal = rows.reduce((a, r) => a + Math.max(r.amountMinor, 0), 0);
  const hasNegative = rows.some((r) => r.amountMinor < 0);
  return (
    <>
      <ul className="flex flex-col gap-3">
        {rows.map((r) => {
          const negative = r.amountMinor < 0;
          return (
            <li key={r.id}>
              <div className="row mb-1 text-[15px]">
                <span className="truncate">{r.iconKey && <CategoryGlyph iconKey={r.iconKey} className="mr-1.5 inline size-4" />}{r.name}{negative ? <span className="ml-1.5 text-xs font-normal text-transfer">{negativeLabel}</span> : null}</span>
                <span className="tnum font-semibold">{fmt.money(r.amountMinor, currency)}<span className="muted ml-1.5 text-xs font-normal">{!negative && positiveTotal > 0 ? fmt.pct(r.amountMinor / positiveTotal) : ''}</span></span>
              </div>
              <div className="h-2 rounded-r bg-transparent" aria-hidden>
                <div className={`h-full rounded-r ${negative ? 'bg-transfer' : 'bg-expense'}`} style={{ width: `${(Math.abs(r.amountMinor) / max) * 100}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      {hasNegative && <p className="muted mt-3 text-[12px]">A “{negativeLabel.toLowerCase()}” means more was refunded in that category than was spent in it during this period. Shares are of the positive amounts only.</p>}
    </>
  );
}
