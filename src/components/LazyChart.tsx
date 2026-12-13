import { lazy, Suspense } from 'react';
import type { FlowPoint } from './charts';

// Recharts is the largest dependency; load it only when a chart is on screen.
const CashFlowChartImpl = lazy(() => import('./charts').then((m) => ({ default: m.CashFlowChart })));

export function CashFlowChart(props: { data: FlowPoint[]; currency: string }) {
  return (
    <Suspense fallback={<div className="h-56 animate-pulse rounded-xl bg-chip" aria-label="Loading chart" />}>
      <CashFlowChartImpl {...props} />
    </Suspense>
  );
}
