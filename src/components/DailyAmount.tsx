import { useFmt } from '@/app/ledger';
import type { BudgetTotals } from '@/domain/budgets';
import type { CashForecast } from '@/domain/cashForecast';
import type { SafeToSpend } from '@/domain/safeToSpend';

type Props =
  | { kind: 'cash'; result: SafeToSpend; until: string }
  | { kind: 'budget'; result: BudgetTotals }
  | { kind: 'forecast'; result: CashForecast };

/** Keep each daily figure paired with its source and time window. */
export function DailyAmount(props: Props) {
  const fmt = useFmt();
  const money = (n: number) => fmt.money(n, props.result.currency);
  switch (props.kind) {
    case 'cash':
      return <><span className="sr-only">Your available cash after reserves works out to about </span><strong>{money(props.result.perDayMinor)} a day</strong> until {props.until}</>;
    case 'budget': {
      const { perDayMinor, overall, daysLeft } = props.result;
      if (perDayMinor === null) return null;
      const { billsDue, laterMinor, remainingMinor } = props.result;
      const due = laterMinor ? 'payments still to come' : 'unpaid bills';
      if (billsDue > remainingMinor) return <>{due[0]!.toUpperCase() + due.slice(1)} exceed the remaining budget by {money(billsDue - remainingMinor)}.</>;
      if (billsDue) return <>After reserving {money(billsDue)} for {due}, allow <strong>{money(perDayMinor)} a day</strong>.</>;
      return <>To stay within your {overall ? 'monthly budget' : 'combined category budgets'}, aim for <strong>{money(perDayMinor)} a day</strong> for {daysLeft === 1 ? 'the final day' : `the remaining ${daysLeft} days`}.</>;
    }
    case 'forecast': {
      const { paceMinor, usual } = props.result;
      if (paceMinor === null || !usual) return null;
      const months = usual.months.length;
      const period = months === 1 ? 'last completed month' : `last ${months} completed months`;
      return <>The forecast uses your average everyday spending of <strong>{money(paceMinor)} a day</strong> over the {period}.</>;
    }
  }
}
