import { motion } from 'motion/react';
import { useFmt } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { TxIcon, kindLabel } from '@/components/ui';
import type { ActivityItem } from './items';

export function TxRow({ item }: { item: ActivityItem }) {
  const fmt = useFmt();
  const { openSheet } = useUI();
  return (
    <button type="button" onClick={() => openSheet({ kind: 'tx', id: item.entry.id })}
      className="flex min-h-[64px] w-full items-center gap-3 border-t border-line px-3 py-2 text-left first:border-t-0 active:bg-chip lg:hover:bg-chip">
      <TxIcon kind={item.kind} pending={item.pending} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[15px] font-semibold">{item.title}</span>
        <span className="muted truncate text-[13px]">{item.pending ? 'Pending · ' : ''}{item.subtitle || kindLabel(item.kind)}</span>
      </span>
      <span className={`tnum whitespace-nowrap font-semibold ${item.pending ? 'text-ink2' : ''}`}>
        <span className="sr-only">{kindLabel(item.kind)}: </span>{item.sign}{fmt.money(item.amountMinor, item.currency)}
      </span>
    </button>
  );
}

/** Rows grouped under date headings. */
export function TxList({ items, limit }: { items: ActivityItem[]; limit?: number }) {
  const fmt = useFmt();
  const shown = limit ? items.slice(0, limit) : items;
  const groups: [string, ActivityItem[]][] = [];
  for (const it of shown) {
    const last = groups[groups.length - 1];
    if (last && last[0] === it.date) last[1].push(it);
    else groups.push([it.date, [it]]);
  }
  return (
    <div className="flex flex-col gap-1">
      {groups.map(([date, list]) => (
        <motion.section key={date} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15 }}>
          <h3 className="muted px-2 pb-1 pt-3 text-[13px] font-semibold">{fmt.date(date, 'weekday')}</h3>
          <div className="overflow-hidden rounded-2xl border border-line bg-card">{list.map((it) => <TxRow key={it.key} item={it} />)}</div>
        </motion.section>
      ))}
    </div>
  );
}
