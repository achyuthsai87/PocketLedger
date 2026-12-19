import { useFmt } from '@/app/ledger';

/** A month-and-day square for a dated row; late and today replace the month. */
export function DateTile({ date, tone }: { date: string; tone: 'late' | 'today' | 'plain' }) {
  const fmt = useFmt();
  const cls = tone === 'late' ? 'bg-bad-t text-bad' : tone === 'today' ? 'bg-warn-t text-warn' : 'bg-chip text-ink';
  return (
    <span className={`flex size-[50px] flex-none flex-col items-center justify-center rounded-2xl leading-none ${cls}`} aria-hidden>
      <span className="text-[11px] font-bold uppercase tracking-wide">{tone === 'late' ? 'Late' : tone === 'today' ? 'Today' : fmt.date(date, 'monthShort')}</span>
      <span className="tnum mt-0.5 text-[22px] font-bold">{fmt.date(date, 'day')}</span>
    </span>
  );
}
