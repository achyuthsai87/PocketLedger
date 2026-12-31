import { useRef, useId, useLayoutEffect, useState, type ReactNode, type KeyboardEvent } from 'react';
import { AmountText } from '@/components/HeroAmount';
import { useFmt } from '@/app/ledger';
function reduced() {
  return (
    matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'reduce'
  );
}

// Interpolate the rendered positions, even when the new period has a different
// scale or sample count. A second change starts at the visible frame.
function useTween(values: number[], duration: number) {
  const signature = JSON.stringify(values);
  const [frame, paint] = useState(values);
  const last = useRef(values);
  useLayoutEffect(() => {
    const target = JSON.parse(signature) as number[];
    const origin = last.current;
    if (JSON.stringify(origin) === signature) return;
    const start = performance.now();
    let raf = 0;
    function tick(now: number) {
      const t = reduced() ? 1 : Math.min(1, Math.max(0, (now - start) / duration));
      last.current =
        t === 1
          ? target
          : target.map((v, i) => {
              const pos = (i * (origin.length - 1)) / Math.max(1, target.length - 1);
              const left = Math.floor(pos);
              const a = origin[left] ?? v;
              const from = a + ((origin[left + 1] ?? a) - a) * (pos - left);
              return v + (from - v) * (1 - t) ** 3;
            });
      paint(last.current);
      if (t < 1) raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [signature, duration]);
  return frame;
}
export function Big({ value, base, suffix = '' }: { value: number; base: string; suffix?: string }) {
  const fmt = useFmt();
  const [shown] = useTween([value], 300);
  return (
    <b className="big">
      <AmountText text={fmt.money(Math.round(shown ?? value), base)} currency={base} />
      {suffix}
    </b>
  );
}
export function Card({
  title,
  children,
  hero = false,
}: {
  title: ReactNode;
  children: ReactNode;
  hero?: boolean;
}) {
  return (
    <section className={hero ? 'panel hero' : 'panel'}>
      <div className="mut">{title}</div>
      {children}
    </section>
  );
}
function tap(label: string, open: (() => void) | undefined) {
  if (!open) return { role: 'img', 'aria-label': label };
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    onClick: open,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    },
  };
}
type Point = {
  label: string;
  value: number;
  detail: string;
  open: (() => void) | undefined;
  marker?: boolean;
  pace?: number;
};
export function Line({ points, color = 'var(--v)' }: { points: Point[]; color?: string }) {
  const gradient = useId();
  const [active, select] = useState<number>();
  const drag = useRef<{ x: number; index: number; moved: boolean } | null>(null);
  const focus = active === undefined ? undefined : points[active];

  const values = points.flatMap((p) => [p.value, p.pace ?? p.value]);
  const lo = Math.min(...values),
    span = Math.max(...values) - lo;
  const x = (i: number) => (points.length === 1 ? 160 : (i * 320) / (points.length - 1));
  const y = (n: number) => (span ? 110 - ((n - lo) / span) * 95 : 60);
  const heights = useTween(
    points.map((p) => y(p.value)),
    340,
  );
  const lineY = (i: number) =>
    active === undefined ? (heights[i] ?? y(points[i]!.value)) : y(points[i]!.value);
  if (!points.length) return <p>No history yet</p>;
  const markers = points.flatMap((p, i) => (p.marker ? [i] : []));
  const hitWidth = (i: number) =>
    points[i]?.marker
      ? Math.min(28, ...markers.filter((j) => j !== i).map((j) => Math.abs(x(i) - x(j))))
      : Math.min(44, 316 / points.length);
  const path = (pace = false) =>
    'M' + points.map((p, i) => x(i) + ' ' + (pace ? y(p.pace ?? 0) : lineY(i))).join(' L');
  return (
    <>
      <div className="ana-trace">
        {focus && (
          <output style={{ left: x(active!) / 3.2 + '%', translate: '-' + x(active!) / 3.2 + '% -40%' }}>
            {focus.detail}
          </output>
        )}
        <svg
          viewBox="0 0 320 118"
          style={{ touchAction: 'pan-y pinch-zoom' }}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, index: -1, moved: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || !e.buttons) return;
            if (!d.moved && Math.abs(e.clientX - d.x) < 5) return;
            d.moved = true;
            const box = e.currentTarget.getBoundingClientRect();
            const index = Math.round(
              Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * (points.length - 1),
            );
            if (d.index === index) return;
            d.index = index;
            select(index);
            try {
              navigator.vibrate?.(6);
            } catch {
              /* Optional device feedback. */
            }
          }}
          onClickCapture={(e) => {
            if (e.detail && drag.current?.moved) e.stopPropagation();
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
            select(undefined);
          }}
          onPointerUp={() => select(undefined)}
          onPointerLeave={() => select(undefined)}
        >
          <defs>
            <linearGradient id={gradient} x2="0" y2="1">
              <stop stopColor={color} stopOpacity=".34" />
              <stop offset="1" stopColor={color} stopOpacity=".015" />
            </linearGradient>
          </defs>
          {[15, 62, 110].map((v) => (
            <path key={v} d={'M0 ' + v + 'h320'} stroke="var(--al)" strokeDasharray="3 5" />
          ))}
          {lo < 0 && lo + span > 0 && <path d={'M0 ' + y(0) + 'h320'} stroke="var(--mute)" />}
          {points.length > 1 && (
            <>
              <path d={path() + ' L320 118 L0 118Z'} fill={`url(#${gradient})`} />
              {points[0]?.pace !== undefined && (
                <path d={path(true)} fill="none" stroke="var(--mute)" strokeDasharray="4 4" />
              )}
              <path d={path()} fill="none" stroke={color} strokeWidth="3" pathLength="1" />
            </>
          )}
          {points
            .map((p, i) => ({ p, i }))
            .sort((a, b) => Number(!!a.p.marker) - Number(!!b.p.marker))
            .map(({ p, i }) => (
              <g key={i} {...tap(p.detail, p.open)}>
                <rect x={x(i) - hitWidth(i) / 2} y={0} height={118} width={hitWidth(i)} fill="transparent" />
                <circle
                  cx={x(i)}
                  cy={lineY(i)}
                  r={p.marker ? 5 : points.length > 12 ? 0 : 3}
                  fill={p.marker ? 'var(--r)' : color}
                  stroke="var(--ac)"
                  strokeWidth="1.5"
                />
              </g>
            ))}
          {focus && active !== undefined && (
            <g className="ana-cursor" pointerEvents="none">
              <path d={'M' + x(active) + ' 0v118'} stroke={color} strokeDasharray="3 3" />
              <circle
                cx={x(active)}
                cy={y(focus.value)}
                r="5"
                fill={color}
                stroke="var(--ac)"
                strokeWidth="2"
              />
            </g>
          )}
        </svg>
      </div>
      <div className="spread mut">{points.map((p, i) => p.label && <span key={i}>{p.label}</span>)}</div>
    </>
  );
}
export function Bars({
  points,
}: {
  points: {
    label: string;
    value: number;
    out: number;
    bars: { detail: string; open: (() => void) | undefined }[];
  }[];
}) {
  const [hidden, hide] = useState<number>();
  const slot = 320 / points.length;
  const vals = points.flatMap((p) => [p.value, p.out].filter((_, i) => hidden !== i));
  const lo = Math.min(0, ...vals),
    hi = Math.max(0, ...vals),
    scale = 100 / (hi - lo || 1);
  return (
    <>
      <div className="ana-legend">
        {['Income', 'Spending'].map((label, i) => (
          <button key={label} aria-pressed={hidden !== i} onClick={() => hide(hidden === i ? undefined : i)}>
            <i style={{ background: i ? '#ff8a75' : '#4fe0a0' }} />
            {label}
          </button>
        ))}
      </div>
      <svg viewBox="0 0 320 130">
        {points.map((p, i) => (
          <g key={i}>
            {[p.value, p.out].map((v, k) => {
              const bar = p.bars[k];
              if (!bar || !v || hidden === k) return null;
              const center = slot * (i + 0.5);
              const left = hidden === undefined ? center + (k ? 2 : -16) : center - 7;
              return (
                <g key={k} {...tap(bar.detail, bar.open)}>
                  <rect
                    x={slot * i + (hidden === undefined ? (k * slot) / 2 : 0)}
                    width={hidden === undefined ? slot / 2 : slot}
                    height={112}
                    fill="transparent"
                  />
                  <rect
                    x={left}
                    y={10 + (hi - Math.max(v, 0)) * scale}
                    width="14"
                    height={Math.abs(v) * scale}
                    rx="4"
                    fill={k ? '#ff8a75' : '#4fe0a0'}
                  />
                </g>
              );
            })}
            <text x={slot * (i + 0.5)} textAnchor="middle" y="126">
              {p.label}
            </text>
          </g>
        ))}
      </svg>
    </>
  );
}
type Slice = { name: string; color: string; amount: number; money: string; open: (() => void) | undefined };
export function Donut({ rows, total, selected }: { rows: Slice[]; total: string; selected: number }) {
  const sum = rows.reduce((n, r) => n + r.amount, 0);
  const offsets = [0];
  for (const row of rows) offsets.push(offsets[offsets.length - 1]! + row.amount / sum);
  return (
    <svg className="ana-donut" viewBox="0 0 320 180">
      {rows.map((r, i) => {
        const p = (r.amount / sum) * 100,
          start = offsets[i]! * 100;
        const width = p - Math.min(p * 0.1, 0.8);
        return (
          <circle
            key={r.name + i}
            cx="160"
            cy="90"
            r="70"
            fill="none"
            stroke={r.color}
            data-picked={selected === i}
            strokeWidth={selected === i ? 31 : 24}
            pathLength="100"
            strokeDasharray={width + ' ' + (100 - width)}
            strokeDashoffset={-start}
            transform="rotate(-90 160 90)"
            {...tap(r.name + ' ' + r.money, r.open)}
          />
        );
      })}
      <text
        x="160"
        y="97"
        textAnchor="middle"
        style={{ fontSize: Math.min(24, 176 / total.length), fill: 'var(--ink)', fontWeight: 700 }}
      >
        {total}
      </text>
    </svg>
  );
}
