import {parseTags} from '@/domain/tags';
import { useState } from 'react';
import { useLedger } from '@/app/ledger';
import { Card, Sheet, Segmented } from '@/components/ui';
import { CategoryDonut } from '@/components/CategoryDonut';
import { diffDays, type Period } from '@/domain/dates';
import { TxList } from '../transactions/TxList';
import { summarize, type Match } from './reportFilters';

type Bucket = { title: string; amount: number; rows: Set<Match> };
export function ReportResults({
  matches,
  period,
  prior,
  currency,
  group,
  setGroup,
  income,
  setIncome,
  status,
}: {
  matches: Match[];
  period: Period;
  prior?: Period;
  currency: string;
  group: string;
  setGroup: (g: string) => void;
  income: boolean;
  setIncome: (v: boolean) => void;
  status?: string;
}) {
  const L = useLedger();
  const [parents, setParents] = useState(true);
  const [focus, show] = useState<Bucket>();
  const now = summarize(matches, period);
  const before = prior ? summarize(matches, prior) : undefined;
  const money = (amount: number) => L.fmt.money(amount, currency);
  const totals = ['income', 'expense', 'net', 'moved'] as const;
  const names = { income: 'Income', expense: 'Expenses', net: 'Net', moved: 'Transfers' };
  const buckets = new Map<string, Bucket>();
  const add = (id: string, title: string, value: number, row: Match) => {
    const b = buckets.get(id) ?? { title, amount: 0, rows: new Set<Match>() };
    b.amount += value;
    b.rows.add(row);
    buckets.set(id, b);
  };
  const hasIncome = now.list.some((r) => r.income),
    hasSpending = now.list.some((r) => r.expense);
  const incoming = hasIncome && (income || !hasSpending);
  const monthly = diffDays(period.start, period.end) > 90;
  for (const row of now.list) {
    const value = incoming ? row.income : row.expense;
    if (!value) continue;
    const { item } = row;
    if (group === 'Categories') {
      for (const part of row.parts) {
        const id = (parents && L.categoriesById.get(part.id)?.parentCategoryId) || part.id;
        add(id, L.categoriesById.get(id)?.name ?? 'Other', part.amount, row);
      }
    } else if (group === 'Tags') {
      const tags = [...new Set(item.entry.tags?.map((t) => t.toLowerCase()))];
      if (item.lines) {
        for (const part of row.parts) {
          const combined=new Set([...tags,...parseTags(part.tags).map(t=>t.toLowerCase())]);
          if(!combined.size)add('', 'Untagged',part.amount,row);
          for(const tag of combined)add(tag,'#'+tag,part.amount,row);
        }
        continue;
      }
      if (!tags.length) add('', 'Untagged', value, row);
      for (const tag of tags) add(tag, '#' + tag, value, row);
    } else if (group === 'Accounts')
      add(row.account, L.accountsById.get(row.account)?.name ?? 'Other', value, row);
    else if (group === 'Weekday') {
      const label = L.fmt.date(item.date, 'weekdayName');
      add(label, label, value, row);
    } else if (group === 'Trends')
      add(
        monthly ? item.date.slice(0, 7) : item.date,
        L.fmt.date(item.date, monthly ? 'month' : 'short'),
        value,
        row,
      );
    else add(row.merchant, row.merchant, value, row);
  }
  const groups = [...buckets.entries()].sort(([a, x], [b, y]) =>
    group === 'Trends' ? a.localeCompare(b) : y.amount - x.amount,
  );
  const peak = groups.reduce((n, [, b]) => Math.max(n, Math.abs(b.amount)), 1);
  const detail = (title: string, amount: number, rows: Match[]) =>
    show({ title, amount, rows: new Set(rows) });
  const note =
    'Rows show full transactions. Totals count matching splits and exclude transfers from income and spending.';
  return (
    <>
      <Card title="Filtered report">
        <p className="muted text-sm">
          {currency} ·{' '}
          {status === 'pending' ? 'Pending only' : status === 'both' ? 'Includes pending' : 'Posted only'} ·
          through {L.fmt.date(period.end < L.today ? period.end : L.today)}
        </p>
        <div className="my-3 grid grid-cols-2 gap-2">
          {totals.map((k) => (
            <button
              key={k}
              disabled={!now.list.some((r) => (k === 'net' ? r.income || r.expense : r[k]))}
              className="min-w-0 rounded-2xl bg-chip p-3 text-left text-sm"
              onClick={() =>
                detail(
                  names[k],
                  now[k],
                  now.list.filter((r) => (k === 'net' ? r.income || r.expense : r[k])),
                )
              }
            >
              {names[k]}
              <strong
                className={
                  'block break-all text-lg ' +
                  (k === 'expense' ? 'text-expense' : k === 'income' ? 'text-income' : '')
                }
              >
                {money(now[k])}
              </strong>
              {before && <span className="muted block break-all text-xs">vs {money(before[k])}</span>}
            </button>
          ))}
        </div>
        {prior && before && before.list.length > 0 && (
          <button
            className="w-full text-left text-sm text-accent"
            onClick={() => detail('Comparison · net', before.net, before.list)}
          >
            Compare · {L.fmt.date(prior.start)} – {L.fmt.date(prior.end)} · {before.list.length}{' '}
            {before.list.length === 1 ? 'transaction' : 'transactions'} ›
          </button>
        )}
      </Card>
      {(hasIncome || hasSpending) && (
        <Card>
          {hasIncome && hasSpending ? (
            <Segmented
              label="Breakdown"
              value={incoming ? 'in' : 'out'}
              onChange={(v) => setIncome(v === 'in')}
              options={[
                { value: 'out', label: 'Outgoing' },
                { value: 'in', label: 'Incoming' },
              ]}
            />
          ) : (
            <strong>{incoming ? 'Income' : 'Spending'}</strong>
          )}
          <div className="filter-groups">
            {['Categories', 'Merchants', 'Accounts', 'Weekday', 'Tags', 'Trends'].map((g) => (
              <button className="chip" aria-pressed={group === g} key={g} onClick={() => setGroup(g)}>
                {g}
              </button>
            ))}
          </div>
          {group === 'Tags' && <p className="muted text-xs">A transaction can appear under multiple tags.</p>}
          {group === 'Trends' && (
            <p className="muted text-xs">{monthly ? 'Months' : 'Days'} with matching activity</p>
          )}
          {!groups.length ? (
            <p className="muted py-4">No {incoming ? 'income' : 'expenses'} in this selection.</p>
          ) : group === 'Categories' ? (
            <>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={parents} onChange={() => setParents(!parents)} />
                Group subcategories
              </label>
              <CategoryDonut
                compact
                income={incoming}
                key={String(incoming) + String(parents)}
                currency={currency}
                rows={groups.map(([id, b]) => ({
                  id,
                  name: b.title,
                  amountMinor: b.amount,
                  tone: L.toneOf(id),
                  iconKey: L.categoriesById.get(id)?.iconKey,
                }))}
                onOpen={(id) => show(buckets.get(id))}
              />
            </>
          ) : (
            groups.map(([id, b]) => (
              <button className="block w-full py-3 text-left" key={id} onClick={() => show(b)}>
                <span className="row">
                  <span className="truncate">{b.title}</span>
                  <strong>{money(b.amount)}</strong>
                </span>
                <span className="mt-2 block h-1.5 rounded-full bg-chip">
                  <span
                    className="block h-full rounded-full bg-accent"
                    style={{ width: (Math.abs(b.amount) * 100) / peak + '%' }}
                  />
                </span>
              </button>
            ))
          )}
        </Card>
      )}
      <Card title={'Transactions · ' + now.list.length}>
        {!now.list.length ? (
          <p>No matches. Try a wider period or remove a filter.</p>
        ) : (
          <>
            <p className="muted text-xs">{note}</p>
            <TxList hideDailyNet items={now.list.map((r) => r.item)} />
          </>
        )}
      </Card>
      {focus && (
        <Sheet open title={focus.title} onClose={() => show(undefined)}>
          <strong>
            {money(focus.amount)} · {focus.rows.size} {focus.rows.size === 1 ? 'transaction' : 'transactions'}
          </strong>
          <p className="muted text-xs">{note}</p>
          <TxList hideDailyNet items={[...focus.rows].map((r) => r.item)} />
        </Sheet>
      )}
    </>
  );
}
