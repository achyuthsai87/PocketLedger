import { Outlook } from './Outlook';
import { useMemo, useState } from 'react';
import { useSessionState, rememberView } from '@/app/sessionState';
import { Link, useLocation, useNavigate } from 'react-router';
import { useLedger } from '@/app/ledger';
import { Sheet } from '@/components/ui';
import { throughToday, type periodInsights } from '@/domain/analytics';
import { addDays, dayOfWeek, diffDays, lastMonths, type Period } from '@/domain/dates';
import { wealthHistory } from '@/domain/history';
import { balancesByAccount } from '@/domain/ledger';
import { ACCOUNT_TYPES } from '@/domain/types';
import { cashFlowSeries } from '@/domain/reports';
import { budgetDays, budgetProgress } from '@/domain/budgets';
import { activityItems } from '../transactions/items';
import { TxList } from '../transactions/TxList';
import { matchReport, type Match } from './reportFilters';
import { accountIcon } from '../transactions/EntryPickers';
import { Big, Card, Line, Bars, Donut } from './Charts';

const colors = ['#9b7cff', '#5fb4ff', '#ff8a75', '#4fe0a0', '#f5c86a', '#ed86bb'];
function within(rows: Match[], p: Period) {
  return rows.filter((r) => r.item.date >= p.start && r.item.date <= p.end);
}
function Row({
  icon: Icon,
  name,
  value,
  sub,
  open,
  color,
}: {
  icon?: ReturnType<typeof accountIcon>;
  name: string;
  value: string;
  sub?: string;
  open: (() => void) | undefined;
  color?: string;
}) {
  return (
    <button className="ana-item" disabled={!open} onClick={open}>
      <span>
        {Icon && <Icon aria-hidden className="account-symbol" />}
        {color && !Icon && <span style={{ color }}>● </span>}
        {name}
        <small>{sub}</small>
      </span>
      <b>
        {value}
        {open && ' ›'}
      </b>
    </button>
  );
}
type Props = {
  view: string;
  base: string;
  period: Period;
  report: ReturnType<typeof periodInsights>;
  onWorth: () => void;
};
export function Dashboard({ view, base, period, report, onWorth }: Props) {
  const L = useLedger(),
    { state, fmt, prefs } = L;
  const { current, summary: s, previous, before } = report;
  const navigate = useNavigate();
  const [detail, set] = useState<{
    title: string;
    rows: Match[];
    summary?: string;
    categories?: Set<string>;
    compare?: boolean;
  }>();
  const scope = 'analytics.' + base + '.';
  const [spendView, setSpendView] = useSessionState<string>(scope + 'spending', 'Categories');
  const [metric, setMetric] = useSessionState<'netWorth' | 'assets' | 'liabilities'>(
    scope + 'metric',
    'netWorth',
  );
  const [windowMonths, setWindowMonths] = useSessionState<number>(scope + 'months', 6);
  const [category, setCategory] = useSessionState<string>(scope + 'category.' + period.end, '');
  const [page, change] = useSessionState<number>(scope + 'page.' + period.start + period.end, 0);
  const route = useLocation();
  const [snapshotDate, inspect] = useSessionState<string>(scope + 'snapshot.' + route.key, '');
  const open = (title: string, rows: Match[], summary?: string, categories?: Set<string>, compare = false) =>
    rows.length || summary ? () => set({ title, rows, summary, categories, compare }) : undefined;
  const m = (v: number) => fmt.money(v, base);
  const day = (date: string) => fmt.date(date, 'short');
  const month = (date: string) => fmt.date(date, 'monthShort');
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Uncategorized';
  const asOf = current.end;
  const all = useMemo(
    () => matchReport(L.state, activityItems(L), {}, base, L.settings.locale, asOf),
    [L, base, asOf],
  );
  const rows = within(all, current),
    expenses = rows.filter((r) => r.expense);
  const days = diffDays(current.start, asOf) + 1;
  const months = useMemo(() => lastMonths(6, asOf, prefs).map((p) => throughToday(p, asOf)), [asOf, prefs]);
  const history = useMemo(() => wealthHistory(state, months, base, asOf), [state, months, base, asOf]);
  const latest = history.at(-1);
  const snapshot = view === 'worth' ? history.find((p) => p.asOf === snapshotDate) : undefined;
  const balances = balancesByAccount(state, { asOf });
  const accounts = L.state.accounts.filter((a) => a.currencyCode === base && balances.get(a.id) != null);
  const debts = accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability);
  const accountRows = (owed: boolean) =>
    accounts
      .filter((a) => ACCOUNT_TYPES[a.accountType].liability === owed)
      .map((a) => (
        <Row
          key={a.id}
          name={a.name}
          value={m((balances.get(a.id) ?? 0) * (owed ? -1 : 1))}
          icon={accountIcon(a)}
          open={() => navigate('/accounts/' + encodeURIComponent(a.id))}
        />
      ));

  const metrics = { netWorth: 'Net worth', assets: 'Assets', liabilities: 'Liabilities' } as const;
  const worth = (
    <Card hero title={metrics[metric] + ' · ' + fmt.date(asOf)}>
      {!latest ? (
        <p>No balances yet.</p>
      ) : (
        <>
          <Big value={latest[metric]} base={base} />
          {history.length > 1 ? (
            <>
              <div className="ana-choice" role="group" aria-label="Balance history">
                {(['netWorth', 'assets', 'liabilities'] as const).map((key) => (
                  <button key={key} aria-pressed={key === metric} onClick={() => setMetric(key)}>
                    {metrics[key]}
                  </button>
                ))}
              </div>
              <Line
                color={metric === 'assets' ? 'var(--g)' : metric === 'liabilities' ? 'var(--r)' : 'var(--v)'}
                points={history.map((p) => {
                  const title = fmt.date(p.asOf) + ' · ' + m(p[metric]);
                  return {
                    label: month(p.asOf),
                    detail: title,
                    value: p[metric],
                    open: () => inspect(p.asOf),
                  };
                })}
              />
              <p className="mut mt-3">
                {metrics[metric]}{' '}
                {latest[metric] === history[0]![metric]
                  ? 'unchanged'
                  : (latest[metric] > history[0]![metric] ? 'up ' : 'down ') +
                    m(Math.abs(latest[metric] - history[0]![metric]))}{' '}
                since {month(history[0]!.asOf)}
              </p>
            </>
          ) : (
            <div className="worth-snapshot">
              <span className="ana-ratio" aria-hidden="true">
                <i style={{ flex: Math.abs(latest.assets) }} />
                <i style={{ flex: Math.abs(latest.liabilities) }} />
              </span>
              <span>
                <small>Assets</small>
                <strong>{m(latest.assets)}</strong>
              </span>
              <span>
                <small>Liabilities</small>
                <strong>{m(latest.liabilities)}</strong>
              </span>
              <span className="mut">History starts this month</span>
            </div>
          )}
        </>
      )}
    </Card>
  );
  const cats = report.spending.map((c, i) => ({
    id: c.categoryId,
    name: name(c.categoryId),
    amount: c.amountMinor,
    money: m(c.amountMinor),
    color: colors[i % colors.length]!,
    open: open(
      name(c.categoryId),
      expenses.filter((r) => r.parts.some((p) => p.id === c.categoryId)),
      m(c.amountMinor) + ' · ' + day(current.start) + ' – ' + day(asOf),
      new Set([c.categoryId]),
    ),
  }));
  const positive = cats.filter((c) => c.amount > 0);
  const sum = positive.reduce((n, r) => n + r.amount, 0);
  const moves = report.moves.filter((c) => c.kind === 'expense');
  const changes = moves.map((c) => (
    <Row
      key={c.id}
      name={name(c.id)}
      value={(c.delta > 0 ? '▲ ' : '▼ ') + m(Math.abs(c.delta))}
      color={c.delta > 0 ? 'var(--r)' : 'var(--g)'}
      sub={m(c.old) + ' → ' + m(c.amount)}
      open={open(
        name(c.id),
        all.filter(
          (r) =>
            (r.item.date >= current.start ||
              (r.item.date >= previous.start && r.item.date <= previous.end)) &&
            r.parts.some((p) => p.id === c.id),
        ),
        m(c.old) + ' → ' + m(c.amount),
        new Set([c.id]),
        true,
      )}
    />
  ));
  const daily = new Map<string, number>(),
    merchants = new Map<string, number>(),
    spent = new Set<string>();
  for (const r of expenses) {
    const d = r.item.date;
    daily.set(d, (daily.get(d) ?? 0) + r.expense);
    if (r.expense > 0) spent.add(d);
    merchants.set(r.merchant, (merchants.get(r.merchant) ?? 0) + r.expense);
  }
  const series = useMemo(() => {
    const data = cashFlowSeries(state, months, base);
    const first = data.findIndex((p) => p.income || p.spending);
    return first < 0 ? [] : data.slice(first);
  }, [state, months, base]);
  const points = series.map((p) => {
    const activity = within(all, p.period);
    return {
      label: month(p.period.start),
      value: p.income,
      out: p.spending,
      bars: ['Income', 'Spending'].map((name, i) => {
        const title = name + ' · ' + fmt.date(p.period.start, 'month');
        const amount = m(i ? p.spending : p.income);
        return {
          detail: title + ' · ' + amount,
          open: open(
            title,
            activity.filter((r) => (i ? r.expense : r.income)),
            amount,
          ),
        };
      }),
    };
  });
  function balanceSheet(point: (typeof history)[number]) {
    const values = balancesByAccount(state, { asOf: point.asOf });
    return (
      <Sheet open title={'Net worth · ' + fmt.date(point.asOf)} done onClose={() => inspect('')}>
        <strong className="text-2xl">{m(point.netWorth)}</strong>
        {[false, true].map((owed) => {
          const group = state.accounts.filter(
            (a) =>
              a.currencyCode === base &&
              values.get(a.id) != null &&
              ACCOUNT_TYPES[a.accountType].liability === owed,
          );
          if (!group.length) return null;
          return (
            <section key={String(owed)} className="mt-4">
              <h3 className="font-semibold">
                {owed ? 'Liabilities' : 'Assets'} · {m(owed ? point.liabilities : point.assets)}
              </h3>
              {group.map((a) => (
                <button
                  key={a.id}
                  className="flex w-full justify-between gap-2 py-3 text-left"
                  onClick={() => navigate('/accounts/' + encodeURIComponent(a.id))}
                >
                  <span>{a.name}</span>
                  <b>{m((values.get(a.id) ?? 0) * (owed ? -1 : 1))} ›</b>
                </button>
              ))}
            </section>
          );
        })}
      </Sheet>
    );
  }
  function overview() {
    const rate = s.savingsRate == null ? '' : Math.round(s.savingsRate * 100) + '%';
    return (
      <>
        <Card
          hero
          title={
            s.netCashFlow < 0
              ? 'Spending exceeded income'
              : s.netCashFlow > 0
                ? rate
                  ? 'You kept ' + rate + ' of your income'
                  : 'Net cash flow'
                : 'Net cash flow'
          }
        >
          <div className="ana-result">
            <Big value={s.netCashFlow} base={base} />
          </div>
          <div className="spread mut">
            <button
              disabled={!s.income && !rows.some((r) => r.income)}
              onClick={open(
                'Income',
                rows.filter((r) => r.income),
              )}
            >
              In {m(s.income)}
            </button>
            <button disabled={!expenses.length} onClick={open('Spending', expenses)}>
              Out {m(s.spending)}
            </button>
          </div>

          {points.length > 0 && (
            <>
              <div className="mut mt-4">
                Monthly income and spending · {points[0]!.label}
                {points.length > 1 ? ' – ' + points.at(-1)!.label : ''}
              </div>
              <Bars points={points} />
            </>
          )}
        </Card>
        {positive.length > 0 && (
          <Card title="Largest expenses by category">
            {positive.slice(0, 3).map((c, i) => (
              <Row key={i} name={c.name} value={c.money} open={c.open} />
            ))}
          </Card>
        )}
        {latest && (
          <button className="panel spread w-full" aria-label="Open net worth" onClick={onWorth}>
            <span>Net worth</span>
            <b>{m(latest.netWorth)} ›</b>
          </button>
        )}
      </>
    );
  }
  function spending() {
    const b =
      period.kind === 'month' &&
      L.plans.budgets.find(
        (b) => b.currencyCode === base && b.period === 'monthly' && !b.categoryId && !b.rules,
      );
    const budget = b ? budgetProgress(b, state, period, undefined, L.today) : null;
    const length = diffDays(period.start, period.end) + 1;
    const pace = budget ? Math.round((budget.amountMinor * days) / length) - budget.spentMinor : 0;
    const tracked = budget ? expenses.filter((r) => !r.item.entry.excludeBudget) : expenses;
    const dates = [...(budget ? budgetDays(state, budget, L.today) : daily)].sort(([a], [b]) =>
      a.localeCompare(b),
    );
    const max = Math.max(1, ...daily.values());
    const offset = page * 35;
    return (
      <>
        <div className="ana-choice" role="group" aria-label="Spending view">
          {['Categories', 'Pace', 'Calendar'].map((label) => (
            <button key={label} aria-pressed={label === spendView} onClick={() => setSpendView(label)}>
              {label}
            </button>
          ))}
        </div>
        {spendView === 'Pace' ? (
          <Card
            title={!budget ? 'Spending to date' : pace >= 0 ? 'You’re on track' : 'Spending is ahead of pace'}
          >
            <Big
              base={base}
              value={budget ? Math.abs(budget.remainingMinor) : s.spending}
              suffix={budget ? (budget.remainingMinor < 0 ? ' over' : ' left') : ''}
            />
            {budget && (
              <p>
                {m(budget.spentMinor)} spent of {m(budget.amountMinor)} · {m(Math.abs(pace))}{' '}
                {pace >= 0 ? 'under' : 'over'} pace
              </p>
            )}
            <Line
              color="var(--g)"
              points={Array.from({ length: Math.min(days, 6) + 1 }, (_, i) => {
                const n = Math.round((i * days) / Math.min(days, 6)),
                  date = addDays(current.start, n - 1);
                const value = dates.reduce((v, [d, a]) => (d <= date ? v + a : v), 0);
                const detail = (n ? day(date) : 'Start') + ' · ' + m(value);
                return {
                  label: n ? (length > 31 ? day(date) : date.slice(-2)) : 'Start',
                  detail,
                  value,
                  pace: budget ? (budget.amountMinor * n) / length : undefined,
                  open: open(
                    detail,
                    tracked.filter((r) => r.item.date <= date),
                  ),
                };
              })}
            />
            {budget ? (
              <>
                <p className="mut">The dashed line shows an even pace through your budget.</p>
                {days < length && budget.remainingMinor > 0 && (
                  <p>
                    {m(Math.floor(budget.remainingMinor / (length - days)))} per day left before upcoming
                    bills.
                  </p>
                )}
              </>
            ) : (
              period.kind === 'month' && (
                <Link to="/budget" onClick={() => rememberView('budget.tab', 'budgets')}>
                  Review budgets ›
                </Link>
              )
            )}
          </Card>
        ) : spendView === 'Categories' ? (
          <Card
            title={
              positive.length
                ? positive[0]!.name + ' · ' + Math.round((positive[0]!.amount / sum) * 100) + '% of spending'
                : 'Spending by category'
            }
          >
            {sum > 0 && (
              <Donut
                selected={positive.findIndex((c) => detail?.categories?.has(c.id))}
                rows={positive}
                total={m(sum)}
              />
            )}
            {sum !== s.spending && <p>After credits · {m(s.spending)}</p>}
            {cats.map((c, i) => (
              <Row
                key={i}
                {...c}
                value={c.money}
                sub={
                  c.amount < 0
                    ? 'Net credit'
                    : sum
                      ? Math.round((c.amount / sum) * 100) + '% of spending'
                      : ''
                }
              />
            ))}
            {!cats.length && 'No spending yet.'}
          </Card>
        ) : (
          <Card title="Daily spending">
            {length > 35 && (
              <div className="spread">
                <button disabled={!page} onClick={() => change(page - 1)}>
                  ‹ Previous
                </button>
                {day(addDays(current.start, offset))}
                <button disabled={offset + 35 >= length} onClick={() => change(page + 1)}>
                  Next ›
                </button>
              </div>
            )}
            <div className="heat">
              {[...'SMTWTFS'].map((d, i) => (
                <span key={i}>{d}</span>
              ))}
              {Array.from({ length: Math.min(35, length - offset) }, (_, i) => {
                const date = addDays(current.start, offset + i),
                  amount = daily.get(date) ?? 0,
                  title = fmt.date(date) + ' · ' + m(amount);
                return (
                  <button
                    key={date}
                    aria-label={title}
                    disabled={date > asOf || !daily.has(date)}
                    style={{
                      gridColumn: i === 0 ? dayOfWeek(date) + 1 : undefined,
                      background: 'rgba(155,124,255,' + (0.07 + (0.8 * Math.max(0, amount)) / max) + ')',
                    }}
                    onClick={open(
                      title,
                      expenses.filter((r) => r.item.date === date),
                    )}
                  >
                    {Number(date.slice(-2))}
                  </button>
                );
              })}
            </div>
          </Card>
        )}
        {merchants.size > 0 && (
          <details className="panel">
            <summary>Top merchants</summary>
            {[...merchants]
              .sort((a, b) => b[1] - a[1])
              .slice(0, 5)
              .map(([n, v]) => (
                <Row
                  key={n}
                  name={n}
                  value={m(v)}
                  open={open(
                    n,
                    expenses.filter((r) => r.merchant === n),
                    m(v) + ' · ' + day(current.start) + ' – ' + day(asOf),
                  )}
                />
              ))}
          </details>
        )}
      </>
    );
  }
  function trends() {
    const groups = months.map((p) => within(all, p).filter((r) => r.expense));
    const options = [
      ...new Set(groups.flatMap((rs) => rs.flatMap((r) => r.parts.map((part) => part.id)))),
    ].sort((a, b) => name(a).localeCompare(name(b)));
    const data = groups.map((rs, i) => {
      const period = months[i]!;
      const items = category ? rs.filter((r) => r.parts.some((p) => p.id === category)) : rs;
      const value = items.reduce(
        (v, r) =>
          v +
          (category ? r.parts.filter((p) => p.id === category).reduce((n, p) => n + p.amount, 0) : r.expense),
        0,
      );
      const detail = fmt.date(period.start, 'month') + ' · ' + m(value);
      return {
        label: month(period.start),
        value,
        detail,
        open: open(detail, items, undefined, category ? new Set([category]) : undefined),
      };
    });
    const first = groups.findIndex((rs) => rs.length);
    const visible = first < 0 ? [] : data.slice(first).slice(-windowMonths);
    const last = visible.at(-1);
    const highest = visible.reduce<typeof last>(
      (best, p) => (!best || best.value < p.value ? p : best),
      undefined,
    );
    return (
      <>
        <Card hero title={category ? name(category) : 'Monthly spending'}>
          {last && <Big value={last.value} base={base} />}
          <div className="ana-choice" role="group" aria-label="Trend period">
            {[3, 6].map((n) => (
              <button key={n} aria-pressed={windowMonths === n} onClick={() => setWindowMonths(n)}>
                {n} months
              </button>
            ))}
          </div>
          <select
            className="input w-full"
            aria-label="Trend category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {options.map((id) => (
              <option key={id} value={id}>
                {name(id)}
              </option>
            ))}
          </select>
          {visible.length > 1 ? <Line points={visible} /> : !last ? <p>No spending in this range.</p> : null}
          {last && (
            <p className="mut mt-3">
              Through {day(asOf)}
              {highest &&
                visible.length > 1 &&
                highest.value > 0 &&
                ' · Peak in ' + highest.label + ' at ' + m(highest.value)}
            </p>
          )}
        </Card>
        {visible.length > 0 && (
          <Card title="Monthly totals">
            {[...visible].reverse().map((p) => (
              <Row key={p.label} name={p.label} value={m(p.value)} open={p.open} />
            ))}
          </Card>
        )}
        {!category && changes.length > 0 && (
          <Card title={'Category changes vs ' + day(previous.start) + ' – ' + day(previous.end)}>
            {changes}
          </Card>
        )}
      </>
    );
  }
  function insights() {
    const diff = s.spending - (before?.spending ?? 0);
    const pct = before && before.spending > 0 ? Math.round((Math.abs(diff) * 100) / before.spending) : 0;
    const peaks = [...daily]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const peak = peaks[0];
    const watch = moves.findIndex((c) => c.delta > 0);
    return (
      <>
        {current.start <= L.today && period.end >= L.today && <Outlook base={base} />}

        {peak && (
          <Row
            name={'Highest spending · ' + day(peak[0])}
            value={m(peak[1])}
            open={open(
              day(peak[0]),
              expenses.filter((r) => r.item.date === peak[0]),
            )}
          />
        )}
        <Card title="What changed">
          {before ? (
            <Row
              name={
                diff === 0
                  ? 'Spending was unchanged'
                  : (diff > 0 ? 'Spending rose' : 'Spending fell') + (pct ? ' ' + pct + '%' : '')
              }
              value={m(Math.abs(diff))}
              sub={'Compared with ' + day(previous.start) + ' – ' + day(previous.end)}
              open={open(
                'Spending comparison',
                expenses.concat(within(all, previous).filter((r) => r.expense)),
                m(before.spending) + ' → ' + m(s.spending),
                undefined,
                true,
              )}
            />
          ) : (
            'Waiting for a comparable period.'
          )}
        </Card>
        {watch >= 0 && <Card title="Spending increase">{changes[watch]}</Card>}
        {debts.some((a) => (balances.get(a.id) ?? 0) < 0) && (
          <Card title="Outstanding balances">{accountRows(true)}</Card>
        )}
        <div className="two">
          <Card title="Average day">
            <Big value={Math.round(s.spending / days)} base={base} />
          </Card>
          <Card title="No-spend days">
            <b className="big">{days - spent.size}</b>
          </Card>
        </div>
      </>
    );
  }
  return (
    <div className="analysis-view" data-inspecting={!!detail || !!snapshot}>
      {days <= 0 ? (
        <Card title="Future period">Choose a period with posted activity.</Card>
      ) : view === 'overview' ? (
        overview()
      ) : view === 'spending' ? (
        spending()
      ) : view === 'trends' ? (
        trends()
      ) : view === 'worth' ? (
        <>
          {worth}
          {accounts.length > debts.length && (
            <Card title={'Assets · ' + m(latest?.assets ?? 0)}>{accountRows(false)}</Card>
          )}
          {!!debts.length && (
            <Card title={'Liabilities · ' + m(latest?.liabilities ?? 0)}>{accountRows(true)}</Card>
          )}
        </>
      ) : (
        insights()
      )}
      {snapshot && balanceSheet(snapshot)}
      {detail && (
        <Sheet open title={detail.title} onClose={() => set(undefined)} done>
          {detail.summary && <strong>{detail.summary}</strong>}
          {detail.categories && detail.rows.some((r) => r.parts.length > 1) && (
            <p className="muted text-sm">
              Split purchases show only the matching portion. Open a purchase for the full amount.
            </p>
          )}
          {(detail.compare ? [current, previous] : [null]).map((range) => {
            const list = range ? within(detail.rows, range) : detail.rows;
            const items = list.map(({ item, parts }) => {
              if (!detail.categories) return item;
              const portion = parts
                .filter((p) => detail.categories?.has(p.id))
                .reduce((n, p) => n + p.amount, 0);
              return {
                ...item,
                lines: item.lines?.filter(line=>detail.categories?.has(line.categoryId)),
                amountMinor: Math.abs(portion),
                sign: portion < 0 ? ('+' as const) : ('−' as const),
              };
            });
            return (
              <div key={range?.start ?? 'all'}>
                {range && (
                  <h3 className="mt-4 font-semibold">
                    {fmt.date(range.start)} – {fmt.date(range.end)}
                  </h3>
                )}
                {items.length ? (
                  <TxList hideDailyNet items={items} />
                ) : (
                  <p className="muted text-sm">
                    {range
                      ? 'No spending in this period.'
                      : 'Balances carried forward with no activity this month.'}
                  </p>
                )}
              </div>
            );
          })}
        </Sheet>
      )}
    </div>
  );
}
