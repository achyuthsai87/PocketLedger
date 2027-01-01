import { addMinor } from '@/domain/money';
import { AmountText } from '@/components/HeroAmount';
import { TabHeading } from "@/components/ui";
import { useLedger } from '@/app/ledger';
import { addDays, periodContaining, type Period } from '@/domain/dates';
import { listTotals, type ActivityItem } from '../transactions/items';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export function ActivityHeader({
  items,
  matches,
  from,
  to,
  monthly,
  type,
  day,
  pickDay,
  change,
  select,
  selecting,
  filters,
}: {
  items: ActivityItem[];
  matches: ActivityItem[];
  from: string;
  to: string;
  monthly: boolean;
  type: string;
  day: string;
  pickDay: (d: string) => void;
  change: (p: Period) => void;
  select: () => void;
  selecting: boolean;
  filters: () => void;
}) {
  const { today, fmt, prefs, base } = useLedger();
  const end = to && to < today ? to : from > today ? to || addDays(from, 13) : today;
  const dates = Array.from({ length: 14 }, (_, i) => addDays(end, i - 13)).filter((d) => !from || d >= from);
  const label =
    monthly && prefs.monthStartDay === 1
      ? fmt.date(from, 'month')
      : from || to
        ? (from ? fmt.date(from, 'short') : 'Start') + ' – ' + (to ? fmt.date(to, 'short') : 'Today')
        : 'All time';
  const currencies = [...new Set(items.map((i) => i.currency))];
  const caption =
    type === 'income'
      ? 'Received'
      : type === 'spending'
        ? 'Spent'
        : type === 'transfers'
          ? 'Moved'
          : type === 'refunds'
            ? 'Refunded'
            : type === 'pending'
              ? 'Pending'
              : 'Net';
  const metric = (rows: ActivityItem[], bar = false) => {
    const totals = listTotals(rows, today);
    if (!totals) return 0;
    const { inMinor, spentMinor, movedMinor } = totals;
    switch (type) {
      case 'income':
        return inMinor;
      case 'transfers':
        return movedMinor;
      case 'refunds':
        return -spentMinor;
      case 'spending':
        return bar ? spentMinor : -spentMinor;
      default:
        return bar ? Math.max(0, spentMinor) : addMinor(inMinor, -spentMinor);
    }
  };
  const counts = type === 'pending' || new Set(matches.map((i) => i.currency)).size > 1;
  const bars = dates.map((date) => {
    const rows = matches.filter((i) => i.date === date);
    return { date, empty: !rows.length, value: counts ? rows.length : metric(rows, true) };
  });
  const max = Math.max(1, ...bars.map((b) => b.value));
  const shift = (next: boolean) =>
    change(
      periodContaining(
        'month',
        addDays(
          next
            ? to || periodContaining('month', today, prefs).end
            : from || periodContaining('month', today, prefs).start,
          next ? 1 : -1,
        ),
        prefs,
      ),
    );
  return (
    <section className="activity-hero">
      <header>
        <TabHeading title="Activity">
          <button disabled={!items.length && !selecting} onClick={select}>
            {selecting ? 'Done' : 'Select'}
          </button>
        </TabHeading>
      </header>
      <div className="activity-month">
        <button aria-label="Previous month" onClick={() => shift(false)}>
          <ChevronLeft />
        </button>
        <button aria-haspopup="dialog" onClick={filters}>
          {label}
        </button>
        <button aria-label="Next month" onClick={() => shift(true)}>
          <ChevronRight />
        </button>
      </div>
      <div className="activity-total" aria-live="polite">
        {type === 'pending' ? (
          <b>{items.length} pending</b>
        ) : (
          (currencies.length ? currencies : [matches[0]?.currency || base]).map((c) => (
            <b key={c + type + from + day}>
              {currencies.length > 1 ? c + ' ' : ''}
              <AmountText text={fmt.money(metric(items.filter((i) => i.currency === c)), c)} currency={c} />
            </b>
          ))
        )}
        <span>
          {type !== 'pending' &&
            caption +
              (day
                ? ' on ' + fmt.date(day, 'short')
                : monthly && from <= today && to >= today
                  ? ' this month'
                  : '') +
              ' · '}
          {items.length} transaction{items.length === 1 ? '' : 's'}
          {type !== 'pending' && items.some((i) => i.pending || i.date > today) ? ' · Posted totals' : ''}
        </span>
      </div>
      {dates.length > 0 && <p className="text-center text-xs text-white/80">
        {counts ? 'Transactions' : type === 'all' ? 'Spending' : caption} · {fmt.date(dates[0]!, 'short')}
        {dates.length > 1 && ' – ' + fmt.date(end, 'short')}
      </p>}
      <div
        className="activity-bars"
        role="group"
        aria-label={counts ? 'Daily transactions' : 'Daily ' + (type === 'all' ? 'spending' : caption)}
      >
        {bars.map(({ date, value, empty }) => (
          <button
            key={date}
            disabled={empty && date !== day}
            aria-pressed={day === date}
            aria-label={
              fmt.date(date) +
              ', ' +
              (counts
                ? value + ' transactions'
                : (type === 'all' ? 'Spent' : caption) + ' ' + fmt.money(value, matches[0]?.currency || base))
            }
            onClick={() => pickDay(day === date ? '' : date)}
          >
            <i style={{ height: (64 * value) / max + 'px' }} />
            {Number(date.slice(-2))}
          </button>
        ))}
      </div>
    </section>
  );
}
