import { useRef, useId, useEffect, useState, type ReactNode, type KeyboardEvent } from 'react';
import { AmountText } from '@/components/HeroAmount';
import { useFmt } from '@/app/ledger';
export function Big({ value, base, suffix = '' }: { value: number; base: string; suffix?: string }) {
  const fmt = useFmt();
  const [progress, set] = useState(1);
  useEffect(() => {
    if (
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'reduce'
    )
      return;
    const start = performance.now();
    let frame = requestAnimationFrame(step);
    function step(time: number) {
      const p = Math.max(0, Math.min(1, (time - start) / 800));
      set(1 - (1 - p) ** 3);
      if (p < 1) frame = requestAnimationFrame(step);
    }
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <b className="big">
      <AmountText text={fmt.money(Math.round(value * progress), base)} currency={base} />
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
type Point = { label: string; value: number; detail: string; open: (() => void) | undefined; pace?: number };
export function Line({ points, color = 'var(--v)' }: { points: Point[]; color?: string }) {
  const gradient = useId();
  const [active, select] = useState<number>();
  const drag = useRef<{ x: number; index: number; moved: boolean } | null>(null);
  const focus = active === undefined ? undefined : points[active];
  if (!points.length) return <p>No history yet</p>;
  const values = points.flatMap((p) => [p.value, p.pace ?? p.value]);
  const lo = Math.min(...values),
    span = Math.max(...values) - lo;
  const x = (i: number) => (points.length === 1 ? 160 : (i * 320) / (points.length - 1));
  const y = (n: number) => (span ? 110 - ((n - lo) / span) * 95 : 60);
  const path = (pace = false) =>
    'M' + points.map((p, i) => x(i) + ' ' + y(pace ? (p.pace ?? 0) : p.value)).join(' L');
  return (
    <>
      <div className="ana-trace">
        {focus && <output>{focus.detail}</output>}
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
          {points.map((p, i) => (
            <g key={i} {...tap(p.detail, p.open)}>
              <rect
                x={x(i) - Math.min(22, 158 / points.length)}
                y={0}
                height={118}
                width={Math.min(44, 316 / points.length)}
                fill="transparent"
              />
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={points.length > 12 ? 0 : 3}
                fill={color}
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
export function Bars({ points }: { points: (Point & { out: number })[] }) {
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
          <g key={i} {...tap(p.detail, p.open)}>
            <rect x={i * slot} width={slot} height="130" fill="transparent" />
            {[p.value, p.out].map((v, k) => (
              <rect
                key={k}
                display={hidden === k ? 'none' : undefined}
                x={slot * (i + 0.5) + (hidden === undefined ? -16 + k * 18 : -7)}
                y={10 + (hi - Math.max(v, 0)) * scale}
                width="14"
                height={Math.abs(v) * scale}
                rx="4"
                fill={k ? '#ff8a75' : '#4fe0a0'}
              />
            ))}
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
export function Donut({ rows, total }: { rows: Slice[]; total: string }) {
  const sum = rows.reduce((n, r) => n + r.amount, 0);
  const offsets = [0];
  for (const row of rows) offsets.push(offsets[offsets.length - 1]! + row.amount / sum);
  return (
    <svg viewBox="0 0 320 180">
      {rows.map((r, i) => {
        const p = (r.amount / sum) * 100,
          start = offsets[i]! * 100;
        const width = p - Math.min(p * 0.1, 0.8);
        return (
          <circle
            key={i}
            cx="160"
            cy="90"
            r="70"
            fill="none"
            stroke={r.color}
            strokeWidth="24"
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
export function Flow({ rows }: { rows: Slice[] }) {
  const sum = rows.reduce((n, r) => n + r.amount, 0);
  if (!sum) return <p>No spending or savings yet.</p>;
  const offsets = [0];
  for (const row of rows) offsets.push(offsets[offsets.length - 1]! + row.amount / sum);
  // Reserve a readable label slot for small amounts without changing ribbon widths.
  const slots = [0];
  for (const row of rows) slots.push(slots[slots.length - 1]! + Math.max(31, (160 * row.amount) / sum + 5));
  const height = Math.max(190, slots[rows.length]!);
  return (
    <svg viewBox={'0 0 320 ' + height}>
      {rows.map((r, i) => {
        const h = (r.amount / sum) * 160,
          y1 = (height - 160) / 2 + offsets[i]! * 160,
          y2 = (height - slots[rows.length]! + slots[i]! + slots[i + 1]!) / 2,
          end = h;
        return (
          <g key={i} {...tap(r.name + ' ' + r.money, r.open)}>
            <path
              d={`M8 ${y1} C110 ${y1} 110 ${y2 - end / 2} 210 ${y2 - end / 2} v${end} C110 ${y2 + end / 2} 110 ${y1 + h} 8 ${y1 + h}Z`}
              fill={r.color}
              opacity=".55"
            />
            <rect x="210" y={y2 - end / 2} width="5" height={end} fill={r.color} />
            <rect x="215" y={y2 - 16} width="105" height="32" fill="transparent" />
            <text x="222" y={y2 - 2}>
              {r.name.length > 16 ? r.name.slice(0, 15) + '…' : r.name}
            </text>
            <text x="222" y={y2 + 11} style={{ fill: 'var(--ink)' }}>
              {r.money}
            </text>
          </g>
        );
      })}
      <rect x="2" y={(height - 160) / 2} width="6" height="160" fill="var(--ink)" />
    </svg>
  );
}
