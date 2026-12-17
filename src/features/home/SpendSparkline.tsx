import type { SpendingByDay } from '@/domain/monthStory';

/**
 * This month's running spending (solid, ending in a dot at today) over last month's by the same day (dashed).
 * Decorative: the tile states the amount and the change in words.
 */
export function SpendSparkline({ s }: { s: SpendingByDay }) {
  const W = 120, H = 34, PAD = 3;
  if (s.current.length < 2 && !s.previous.length) return null;
  const top = Math.max(...s.current, ...s.previous, 1);
  const x = (i: number) => (s.days > 1 ? (i / (s.days - 1)) * W : 0);
  const y = (v: number) => H - PAD - (Math.max(v, 0) / top) * (H - 2 * PAD);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = s.current.length - 1;
  return (
    <div className="relative mt-2 h-[34px]" aria-hidden data-sparkline>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
        {s.previous.length > 1 && <path d={path(s.previous)} fill="none" stroke="var(--ink2)" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        {s.current.length > 1 && <path d={path(s.current)} fill="none" stroke="var(--focus)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
      </svg>
      {last >= 0 && <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--focus)]" style={{ left: `${(x(last) / W) * 100}%`, top: `${(y(s.current[last]!) / H) * 100}%` }} />}
    </div>
  );
}
