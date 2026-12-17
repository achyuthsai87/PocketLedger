import { motion } from 'motion/react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { TxIcon, kindLabel } from '@/components/ui';
import { addDays } from '@/domain/dates';
import { dayNet, type ActivityItem } from './items';

/** Money in is green with a plus, spending is ink with a minus, and moves between your own accounts are gray. */
function amountClass(item: ActivityItem) {
  if (item.pending) return 'text-ink2';
  if (item.kind === 'transfer' || item.kind === 'payment' || item.kind === 'adjustment') return 'text-ink2';
  return item.sign === '+' ? 'text-good' : '';
}

export function TxRow({ item }: { item: ActivityItem }) {
  const fmt = useFmt();
  const { openSheet } = useUI();
  return (
    <button type="button" onClick={() => openSheet({ kind: 'tx', id: item.entry.id })}
      className="flex min-h-[74px] w-full items-center gap-3.5 px-[var(--card-pad)] py-2.5 text-left active:bg-chip lg:hover:bg-chip [&+&]:before:absolute [&+&]:before:inset-x-[var(--card-pad)] [&+&]:before:top-0 [&+&]:before:border-t [&+&]:before:border-line relative">
      <TxIcon kind={item.kind} pending={item.pending} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={`truncate [font:var(--type-row)] ${item.pending ? 'text-ink2' : ''}`}>{item.title}</span>
        <span className="muted truncate text-[14px]">
          {item.pending && <span className="mr-1 rounded-md bg-chip px-1.5 py-px text-[13px] font-semibold text-ink2">Pending</span>}
          {item.kind === 'refund' && <span className="font-semibold text-good">Refund · </span>}
          {item.subtitle || kindLabel(item.kind)}
        </span>
      </span>
      <span className={`tnum whitespace-nowrap [font:var(--type-row)] ${amountClass(item)}`}>
        <span className="sr-only">{kindLabel(item.kind)}: </span>{item.sign}{fmt.money(item.amountMinor, item.currency)}
      </span>
    </button>
  );
}

/** Rows grouped under date headings, each day in its own card with the day's net beside the date. */
export function TxList({ items, limit, dated = true }: { items: ActivityItem[]; limit?: number; dated?: boolean }) {
  const fmt = useFmt();
  const { today } = useLedger();
  const shown = limit ? items.slice(0, limit) : items;
  if (!dated) return <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">{shown.map((it) => <TxRow key={it.key} item={it} />)}</div>;
  const groups: [string, ActivityItem[]][] = [];
  for (const it of shown) {
    const last = groups[groups.length - 1];
    if (last && last[0] === it.date) last[1].push(it);
    else groups.push([it.date, [it]]);
  }
  const yesterday = addDays(today, -1);
  return (
    <div className="flex flex-col gap-1">
      {groups.map(([date, list]) => {
        const net = dayNet(list);
        const relative = date === today ? 'Today' : date === yesterday ? 'Yesterday' : null;
        return (
          <motion.section key={date} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
            <h3 className="flex items-baseline justify-between gap-3 px-1 pb-2 pt-4 text-[15px]">
              <span>{relative ? <><strong className="font-semibold">{relative}</strong><span className="muted"> · {fmt.date(date, 'weekday')}</span></> : <strong className="font-semibold">{fmt.date(date, 'weekday')}</strong>}</span>
              {net && <span className={`tnum ${net.amountMinor > 0 ? 'font-semibold text-good' : 'muted'}`}>{fmt.money(net.amountMinor, net.currency, { signDisplay: 'exceptZero' })}</span>}
            </h3>
            <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">{list.map((it) => <TxRow key={it.key} item={it} />)}</div>
          </motion.section>
        );
      })}
    </div>
  );
}
