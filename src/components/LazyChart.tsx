import { lazy, Suspense } from 'react';
import type { FlowPoint, TrendPoint } from './charts';

// Recharts is the largest dependency; load it only when a chart is on screen.
const CashFlowChartImpl = lazy(() => import('./charts').then((m) => ({ default: m.CashFlowChart })));

const TrendChartImpl = lazy(() => import('./charts').then((m) => ({ default: m.TrendChart })));

export function TrendChart(props: { data: TrendPoint[]; currency: string; name: string; color?: string }) {
  return (
    <Suspense fallback={<div className="h-56 animate-pulse rounded-xl bg-chip" aria-label="Loading chart" />}>
      <TrendChartImpl {...props} />
    </Suspense>
  );
}

export function CashFlowChart(props: { data: FlowPoint[]; currency: string }) {
  return (
    <Suspense fallback={<div className="h-56 animate-pulse rounded-xl bg-chip" aria-label="Loading chart" />}>
      <CashFlowChartImpl {...props} />
    </Suspense>
  );
}
