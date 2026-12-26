import { useId } from 'react';
import type { SpendingByDay } from '@/domain/monthStory';

/** Daily net expenses through today. Refunds can take a day below the baseline. */
export function SpendSparkline({ s }: { s: SpendingByDay }) {
  const id = useId();
  const daily = s.current.map((total, i) => total - (s.current[i - 1] ?? 0));
  const low = Math.min(0, ...daily);
  const high = Math.max(0, ...daily);
  const y = (value: number) => 76 - 70 * (value - low) / (high - low || 1);
  const points = daily.map((value, i) => [daily.length === 1 ? 150 : i * 300 / (daily.length - 1), y(value)] as const);
  const last = points.at(-1);
  if (!last) return null;
  const path = points.map(([x, v], i) => (i ? 'L' : 'M') + x + ',' + v).join(' ');
  return <div className="relative h-24" aria-hidden data-sparkline>
    <svg viewBox="0 0 300 82" preserveAspectRatio="none" className="h-full w-full overflow-visible text-accent">
      <defs><linearGradient id={id} x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".24" />
        <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
      </linearGradient></defs>
      <path d={`M0,${y(0)}H300`} stroke="var(--line)" />
      {daily.length > 1 && <>
        <path d={`${path} L300,${y(0)} H0 Z`} fill={`url(#${id})`} />
        <path d={path} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </>}
    </svg>
    <span className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" style={{left:last[0]/3+'%',top:last[1]*100/82+'%'}} />
  </div>;
}
