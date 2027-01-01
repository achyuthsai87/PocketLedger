import { useMemo, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useSessionState } from '@/app/sessionState';
import { Card, Sheet } from '@/components/ui';
import { CategoryDonut } from '@/components/CategoryDonut';
import { PeriodPicker, usePeriod } from '@/components/PeriodPicker';
import { periodSummary, categoryTotals } from '@/domain/reports';
import { throughToday } from '@/domain/analytics';
import { isCounted } from '@/domain/journal';
import { activityItems, type ActivityItem } from '../transactions/items';
import { TxList } from '../transactions/TxList';
import { shiftPeriod } from '@/domain/dates';
import { useTools, updateTools } from '@/app/deviceTools';

type Group = { title: string; amount: number; items: ActivityItem[] };
export function Explore({ slot, currency }: { slot: string; currency: string }) {
  const L = useLedger();
  const key = slot + '.' + currency;
  const { period, setPeriod } = usePeriod(`account.${key}`);
  const tools = useTools();
  const ids = tools.filters?.[key] ?? [];
  const accounts = L.state.accounts.filter((a) => a.currencyCode === currency);
  const selected = accounts.filter((a) => !ids.length || ids.includes(a.id));
  const [focus, setFocus] = useState<Group>();
  const [group, setGroup] = useSessionState<string>('group.' + key, 'Categories');
  const [parents, setParents] = useState(true);
  const money = (n: number) => L.fmt.money(n, currency);
  const items = useMemo(() => activityItems(L), [L]);
  const scope = new Set(selected.map((a) => a.id));
  // Only the source account carries transfer interest and fees.
  const eligible = items.filter((i) => scope.has(i.accountIds[0]!) && isCounted(i.entry) && i.date <= L.today);
  const state = { ...L.state, entries: eligible.map((i) => i.entry) };
  const current = throughToday(period, L.today);
  const summary = periodSummary(state, current, currency);
  const previous = shiftPeriod(period, -1, L.prefs);
  const prior = periodSummary(state, throughToday(previous, L.today), currency);
  const here = eligible.filter((i) => i.date >= period.start && i.date <= period.end);
  const parent = (id: string) => (parents ? L.categoriesById.get(id)?.parentCategoryId || id : id);
  const sums = new Map<string, number>();
  for (const c of categoryTotals(state, current, currency, 'expense')) {
    const id = parent(c.categoryId);
    sums.set(id, (sums.get(id) ?? 0) + c.amountMinor);
  }
  const rows = [...sums].map(([id, amountMinor]) => ({
    id,
    amountMinor,
    name: L.categoriesById.get(id)?.name ?? 'Other',
    iconKey: L.categoriesById.get(id)?.iconKey,
    tone: L.toneOf(id),
  }));
  const expenses = here.filter((i) => i.kind === 'expense' || i.kind === 'refund' || i.extrasMinor > 0);
  const groups = new Map<string, Group>();
  for (const i of expenses) {
    const title =
      group === 'Weekday'
        ? new Intl.DateTimeFormat(L.settings.locale, { weekday: 'long', timeZone: 'UTC' }).format(
            new Date(i.date + 'T00:00:00Z'),
          )
        : group === 'Accounts'
          ? (L.accountsById.get(i.accountIds[0]!)?.name ?? 'Other')
          : i.entry.merchant || 'No merchant';
    const k = group === 'Accounts' ? i.accountIds[0]! : title;
    const row = groups.get(k) ?? { title, amount: 0, items: [] };
    row.amount += i.kind === 'refund' ? -i.amountMinor : i.extrasMinor || i.amountMinor;
    row.items.push(i);
    groups.set(k, row);
  }
  const peak = Math.max(1, ...[...groups.values()].map((g) => Math.abs(g.amount)));
  const balance = selected.reduce((sum, a) => sum + (L.balances.get(a.id) ?? 0), 0);
  return (
    <Card title={slot === 'Analytics' ? 'Explore spending' : slot}>
      <PeriodPicker period={period} onChange={setPeriod} />
      <details className="my-2">
        <summary className="cursor-pointer py-2 font-semibold text-accent">
          {ids.length ? selected.length + ' selected accounts' : 'All accounts'} · {currency}
        </summary>
        <button className="btn" onClick={() => updateTools({ filters: { ...tools.filters, [key]: [] } })}>
          Use all
        </button>
        {accounts.map((a) => (
          <label key={a.id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={ids.includes(a.id)}
              onChange={() =>
                updateTools({
                  filters: {
                    ...tools.filters,
                    [key]: ids.includes(a.id) ? ids.filter((x) => x !== a.id) : [...ids, a.id],
                  },
                })
              }
            />
            {a.name}
          </label>
        ))}
      </details>
      <p className="muted text-sm">Current balance · {money(balance)}</p>
      <div className="my-3 grid grid-cols-2 gap-2">
        {['Income', 'Expenses'].map((title, i) => (
          <button
            key={title}
            className="rounded-xl bg-chip p-3 text-left"
            onClick={() =>
              setFocus({
                title,
                amount: i ? summary.spending : summary.income,
                items: i ? expenses : here.filter((x) => x.kind === 'income'),
              })
            }
          >
            {title}
            <strong className="block break-all">{money(i ? summary.spending : summary.income)}</strong>
          </button>
        ))}
      </div>
      <p className="muted text-sm">Previous period · {money(prior.spending)} spent</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {['Categories', 'Merchants', 'Weekday', 'Accounts'].map((x) => (
          <button key={x} className="chip" aria-pressed={group === x} onClick={() => setGroup(x)}>
            {x}
          </button>
        ))}
      </div>
      {!expenses.length ? (
        <p className="muted py-3">No spending for this selection.</p>
      ) : group === 'Categories' ? (
        <>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={parents} onChange={() => setParents(!parents)} />
            Group subcategories
          </label>
          <CategoryDonut
            compact
            rows={rows}
            currency={currency}
            onOpen={(id) =>
              setFocus({
                title: L.categoriesById.get(id)?.name ?? 'Category',
                amount: sums.get(id) ?? 0,
                items: expenses.filter((i) => i.categoryIds.some((c) => parent(c) === id)),
              })
            }
          />
        </>
      ) : (
        [...groups.values()]
          .sort((a, b) => b.amount - a.amount)
          .map((g, i) => (
            <button key={i} className="block w-full py-3" onClick={() => setFocus(g)}>
              <span className="row">
                <span>{g.title}</span>
                <strong>{money(g.amount)}</strong>
              </span>
              <span
                className="mt-2 block h-1 rounded-full bg-accent"
                style={{ width: (100 * Math.abs(g.amount)) / peak + '%' }}
              />
            </button>
          ))
      )}
      {focus && (
        <Sheet open title={focus.title} onClose={() => setFocus(undefined)}>
          <p className="mb-2">
            {money(focus.amount)} · {focus.items.length} entries
          </p>
          <p className="muted text-sm">Rows show the full transaction, including split purchases and transfers.</p>
          <TxList items={focus.items} />
        </Sheet>
      )}
    </Card>
  );
}
