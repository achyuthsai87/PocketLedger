import { PiggyBank } from 'lucide-react';
import { Card, EmptyState, Page } from '@/components/ui';

/** Budgets and savings goals are Release 1.1; this tab holds their place in navigation. */
export function Budget() {
  return (
    <Page title="Budget">
      <Card>
        <EmptyState icon={<PiggyBank className="size-6" aria-hidden />} title="Budgets and goals come next">
          The next release adds monthly budgets per category and savings goals here. They’ll use the same ledger as everything else, so refunds,
          transfers and card payments will be counted exactly as they are on Home. Nothing on this tab is active yet.
        </EmptyState>
      </Card>
    </Page>
  );
}
