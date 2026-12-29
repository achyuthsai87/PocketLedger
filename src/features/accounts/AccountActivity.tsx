import { useMemo, useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { Card, Sheet, Segmented } from '@/components/ui';
import { CategoryDonut } from '@/components/CategoryDonut';
import { PeriodPicker, usePeriod } from '@/components/PeriodPicker';
import { categoryTotals, periodSummary } from '@/domain/reports';
import { throughToday } from '@/domain/analytics';
import { isCounted } from '@/domain/journal';
import { TxList } from '../transactions/TxList';
import { BalanceHistory } from './BalanceHistory';
import { addDays, customPeriod } from '@/domain/dates';
import { useSessionState } from '@/app/sessionState';
import { rowFlow, type ActivityItem } from '../transactions/items';

export function AccountActivity({ id, currency, items }: { id: string; currency: string; items: ActivityItem[] }) {
  const L = useLedger();
  const activityTitle = useRef<HTMLSpanElement>(null);
  const { period: chosen, setPeriod } = usePeriod(`account.${id}`);
  const [lifetime, setLifetime] = useSessionState<boolean>('account.' + id + '.lifetime', true);
  const [direction, setDirection] = useState<'expense' | 'income'>('expense');
  const opening = L.accountsById.get(id)!.openingDate;
  const period = lifetime ? customPeriod(opening, L.today) : chosen;
  const hidden = L.fmt.money(0, currency) === '••••';
  const [all, setAll] = useState(false);
  const [category, setCategory] = useState('');
  const selected = items.filter((i) => i.date >= period.start && i.date <= period.end);
  const activity = all || lifetime ? items : selected;
  const { summary, rows } = useMemo(() => {
    // Transfers appear on both accounts. Only the payer incurs the fee or interest.
    const entries = items.filter((i) => i.entry.kind !== 'transfer' || i.accountIds[0] === id).map((i) => i.entry);
    const ids = new Set(entries.map((e) => e.id));
    const state = { ...L.state, entries, postings: L.state.postings.filter((p) => ids.has(p.entryId)) };
    const window = throughToday(period, L.today);
    return {
      summary: periodSummary(state, window, currency),
      rows: categoryTotals(state, window, currency, direction).map(({ categoryId, amountMinor }) => ({
        id: categoryId,
        amountMinor,
        tone: L.toneOf(categoryId),
        name: L.categoriesById.get(categoryId)?.name ?? 'Uncategorized',
        iconKey: L.categoriesById.get(categoryId)?.iconKey,
      })),
    };
  }, [L, items, id, currency, period, direction]);
  const range = id + ':' + period.start + ':' + period.end;
  const flows = selected.filter((i) => i.date <= L.today && isCounted(i.entry) && i.accountIds[0] === id);
  const max = Math.max(1, Math.abs(summary.spending), summary.income);
  const start = period.start < opening ? opening : period.start;
  const end = period.end > L.today ? L.today : period.end;
  return (
    <>
      <div className="flex flex-col gap-3" role="region" aria-label="Account analytics">
      <div className="rounded-2xl bg-accent/15 p-1.5">
        <PeriodPicker
          period={period}
          lifetime={lifetime}
          onLifetime={() => {
            setLifetime(true);
            setAll(false);
          }}
          onChange={(next) => {
            setLifetime(false);
            setPeriod(next);
            setAll(false);
          }}
        />
      </div>
      <div className="lens-tabs" role="group" aria-label="Balance history range">
        {[7,30,90,365].map(days=>{
          const from=addDays(L.today,1-days);
          return <button key={days} aria-pressed={!lifetime && period.start===from && period.end===L.today}
            onClick={()=>{setLifetime(false);setPeriod(customPeriod(from,L.today));setAll(false);setCategory('');}}>
            {days===365?'1Y':days+'D'}
          </button>;
        })}
        <button aria-pressed={lifetime} onClick={()=>{setLifetime(true);setAll(false);setCategory('');}}>All</button>
      </div>
      {!hidden && <BalanceHistory key={range} id={id} start={start} end={end} />}
      <Card className="!py-2">
        {(['expense', 'income'] as const).map((kind) => {
          const expense = kind === 'expense';
          const count = flows.filter((i) => (expense ? rowFlow(i).spentMinor : rowFlow(i).inMinor)).length;
          const amount = expense ? summary.spending : summary.income;
          return (
            <button
              key={kind}
              className="flex min-h-11 w-full items-center gap-2 text-left font-semibold"
              onClick={() => setDirection(kind)}
            >
              {expense ? 'Expense' : 'Income'} <span className="muted text-sm font-normal">(×{count})</span>
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-chip">
                {!hidden && (
                  <span
                    className={'block h-full rounded-full ' + (expense ? 'bg-bad' : 'bg-income')}
                    style={{ width: (Math.abs(amount) * 100) / max + '%' }}
                  />
                )}
              </span>
              <span
                className={'tnum max-w-[55%] break-words text-right ' + (expense ? 'text-bad' : 'text-income')}
              >
                {L.fmt.money(amount, currency)}
              </span>
            </button>
          );
        })}
      </Card>

      <Segmented
        label="Category breakdown"
        value={direction}
        onChange={setDirection}
        options={[
          {
            value: 'expense',
            label: (
              <>
                <span className="text-bad" aria-hidden>
                  ▾
                </span>
                Outgoing
              </>
            ),
          },
          {
            value: 'income',
            label: (
              <>
                <span className="text-income" aria-hidden>
                  ▴
                </span>
                Incoming
              </>
            ),
          },
        ]}
      />
      <Card>
        {!hidden && !rows.some((r) => r.amountMinor > 0) && (
          <div className="mx-auto my-2 grid size-40 place-items-center rounded-full border-[25px] border-chip text-sm font-semibold">
            {L.fmt.money(0, currency)}
          </div>
        )}
        {hidden ? (
          <p className="muted text-center">Amounts hidden</p>
        ) : rows.length ? (
          <CategoryDonut
            key={range + direction}
            income={direction === 'income'}
            rows={rows}
            currency={currency}
            onOpen={setCategory}
            compact
          />
        ) : (
          <p className="muted py-2 text-center text-sm">
            No {direction === 'income' ? 'income' : 'spending'} in this period.
          </p>
        )}
        <p className="muted mt-2 text-xs">Posted transactions only · excludes money moved between accounts</p>
        <button
          className="min-h-11 w-full text-sm font-semibold text-accent"
          onClick={() => {
            activityTitle.current?.focus({ preventScroll: true });
            activityTitle.current?.scrollIntoView({ block: 'center' });
          }}
        >
          View activity
        </button>
      </Card>
      </div>
      <Card
        title={
          <span ref={activityTitle} tabIndex={-1}>
            Activity
          </span>
        }
        action={
          !lifetime && (
            <button className="min-h-11 text-sm font-semibold text-accent" onClick={() => setAll(!all)}>
              {all ? 'Selected period' : 'All dates'}
            </button>
          )
        }
      >
        <p className="muted text-sm">
          {all || lifetime
            ? 'All dates'
            : L.fmt.date(period.start, 'short') + ' – ' + L.fmt.date(period.end, 'short')}{' '}
          · {activity.length} {activity.length === 1 ? 'transaction' : 'transactions'}
        </p>
        {activity.length ? (
          <TxList hideTime items={activity} pageKey={'account:' + (all ? id : range)} />
        ) : (
          <p className="muted text-sm">
            {items.length ? 'No transactions in this period.' : 'No entries for this account yet.'}
          </p>
        )}
      </Card>
      {category && (
        <Sheet open title={L.categoriesById.get(category)?.name ?? 'Purchases'} onClose={() => setCategory('')}>
          <TxList hideTime
            items={selected.filter(
              (i) =>
                i.date <= L.today &&
                isCounted(i.entry) &&
                i.categoryIds.includes(category) &&
                i.accountIds[0] === id,
            )}
          />
        </Sheet>
      )}
    </>
  );
}
