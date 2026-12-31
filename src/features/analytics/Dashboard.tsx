import { Outlook } from './Outlook';
import { useMemo, useState } from 'react';
import { rememberView } from '@/app/sessionState';
import { Link, useNavigate } from 'react-router';
import { useLedger } from '@/app/ledger';
import { Sheet } from '@/components/ui';
import { throughToday, type periodInsights } from '@/domain/analytics';
import { addDays, dayOfWeek, diffDays, lastMonths, type Period } from '@/domain/dates';
import { wealthHistory } from '@/domain/history';
import { balancesByAccount, totalsByCurrency } from '@/domain/ledger';
import { ACCOUNT_TYPES } from '@/domain/types';
import { cashFlowSeries } from '@/domain/reports';
import { budgetDays, budgetProgress } from '@/domain/budgets';
import { buildItems } from '../transactions/items';
import { TxList } from '../transactions/TxList';
import { matchReport, type Match } from './reportFilters';
import { accountIcon } from '../transactions/EntryPickers';
import { Big, Card, Line, Bars, Donut, Flow } from './Charts';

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
  width,
}: {
  icon?: ReturnType<typeof accountIcon>;
  name: string;
  value: string;
  sub?: string;
  open: (() => void) | undefined;
  color?: string;
  width?: number;
}) {
  return (
    <button className="ana-item" disabled={!open} onClick={open}>
      <span>
        {Icon && <Icon aria-hidden className="account-symbol" />}
        {color && !Icon && <span style={{ color }}>● </span>}
        {name}
        <small>{sub}</small>
        {width !== undefined && <i style={{ width: width + '%', background: color }} />}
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
  const [page, change] = useState(0);
  const open = (title: string, rows: Match[], summary?: string, categories?: Set<string>, compare = false) =>
    rows.length || summary ? () => set({ title, rows, summary, categories, compare }) : undefined;
  const m = (v: number) => fmt.money(v, base);
  const day = (date: string) => fmt.date(date, 'short');
  const month = (date: string) => fmt.date(date, 'monthShort');
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Uncategorized';
  const asOf = current.end;
  const all = useMemo(
    () => matchReport(L.state, buildItems(L), {}, base, L.settings.locale, asOf),
    [L, base, asOf],
  );
  const rows = within(all, current),
    expenses = rows.filter((r) => r.expense),
    cash = rows.filter((r) => r.expense || r.income);
  const days = diffDays(current.start, asOf) + 1;
  const months = useMemo(() => lastMonths(6, asOf, prefs).map((p) => throughToday(p, asOf)), [asOf, prefs]);
  const history = useMemo(() => wealthHistory(state, months, base, asOf), [state, months, base, asOf]);
  const latest = history.at(-1);
  const start = totalsByCurrency(state, { asOf: addDays(current.start, -1) }).get(base);
  const delta = latest && start?.accountCount ? latest.netWorth - start.netWorth : null;
  const balances = balancesByAccount(state, { asOf });
  const accounts = L.state.accounts.filter((a) => a.currencyCode === base && balances.get(a.id) != null);
  const debts = accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability);
  const portion = (amount: number, total: number) =>
    total > 0 ? Math.max(0, Math.min(100, (100 * amount) / total)) : 0;
  const accountRows = (owed: boolean) =>
    accounts
      .filter((a) => ACCOUNT_TYPES[a.accountType].liability === owed)
      .map((a) => (
        <Row
          key={a.id}
          name={a.name}
          value={m((balances.get(a.id) ?? 0) * (owed ? -1 : 1))}
          icon={accountIcon(a)}
          color={owed ? 'var(--r)' : 'var(--g)'}
          width={portion(
            Math.abs(balances.get(a.id) ?? 0),
            accounts
              .filter((b) => ACCOUNT_TYPES[b.accountType].liability === owed)
              .reduce((v, b) => v + Math.abs(balances.get(b.id) ?? 0), 0),
          )}
          open={() => navigate('/accounts/' + encodeURIComponent(a.id))}
        />
      ));
  const trend = (n: number) => (
    <span style={{ color: n >= 0 ? 'var(--g)' : 'var(--r)' }}>
      {n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}
      {m(Math.abs(n))}
    </span>
  );
  const worth = (
    <Card
      hero={view === 'worth'}
      title={
        view === 'overview' ? <button onClick={onWorth}>Net worth ›</button> : 'Net worth · ' + fmt.date(asOf)
      }
    >
      {latest ? (
        <>
          {view === 'overview' ? (
            <button onClick={onWorth} aria-label="Open net worth">
              <Big value={latest.netWorth} base={base} />
            </button>
          ) : (
            <Big value={latest.netWorth} base={base} />
          )}
          {delta !== null && <div>{trend(delta)} this period</div>}
          {view === 'worth' && history.length > 1 && (
            <div>
              {trend(latest.netWorth - history[0]!.netWorth)} since {month(history[0]!.asOf)}
            </div>
          )}
          {history.length > 1 && (
            <Line
              points={history.map((p) => {
                const detail = fmt.date(p.asOf) + ' · ' + m(p.netWorth);
                return {
                  label: month(p.asOf),
                  detail,
                  value: p.netWorth,
                  open: open(
                    detail,
                    within(all, p.period),
                    'Assets ' + m(p.assets) + ' · Liabilities ' + m(p.liabilities),
                  ),
                };
              })}
            />
          )}
          {(history.length === 1 || view === 'worth') && (
            <button
              className="worth-snapshot"
              onClick={
                view === 'overview'
                  ? onWorth
                  : open(
                      fmt.date(asOf) + ' · ' + m(latest.netWorth),
                      within(all, latest.period),
                      'Assets ' + m(latest.assets) + ' · Liabilities ' + m(latest.liabilities),
                    )
              }
            >
              <span className="ana-ratio" aria-hidden="true">
                <i
                  style={{
                    width:
                      portion(
                        Math.abs(latest.assets),
                        Math.abs(latest.assets) + Math.abs(latest.liabilities),
                      ) + '%',
                  }}
                />
                <i
                  style={{
                    width:
                      portion(
                        Math.abs(latest.liabilities),
                        Math.abs(latest.assets) + Math.abs(latest.liabilities),
                      ) + '%',
                  }}
                />
              </span>
              <span>
                <small>Assets</small>
                <strong>{m(latest.assets)}</strong>
              </span>
              <span>
                <small>Liabilities</small>
                <strong>{m(latest.liabilities)}</strong>
              </span>
              <span className="mut">{view === 'overview' ? 'View accounts' : 'View monthly activity'} ›</span>
            </button>
          )}
        </>
      ) : (
        <p>No balances yet.</p>
      )}
    </Card>
  );
  const cats = report.spending.map((c, i) => ({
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
      width={portion(Math.abs(c.delta), Math.max(...moves.map((x) => Math.abs(x.delta))))}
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
  const best = series.filter((p) => p.income || p.spending).sort((a, b) => b.netCashFlow - a.netCashFlow)[0];
  const points = series.map((p) => {
    const detail =
      fmt.date(p.period.start, 'month') + ' · ' + 'In ' + m(p.income) + ' · Out ' + m(p.spending);
    return {
      label: month(p.period.start),
      value: p.income,
      out: p.spending,
      detail,
      open: open(
        detail,
        within(all, p.period).filter((r) => r.income || r.expense),
        p.income || p.spending ? 'Income ' + m(p.income) + ' · Spending ' + m(p.spending) : undefined,
      ),
    };
  });
  const monthlyChart = (
    <Card
      title={
        series.length > 1 && best
          ? 'Highest cash flow · ' + fmt.date(best.period.start, 'month')
          : 'Income and spending'
      }
    >
      {best ? <Bars points={points} /> : <p>No posted income or spending yet.</p>}
    </Card>
  );
  function overview() {
    const flow = positive.slice(0, positive.length > 5 ? 4 : 5);
    if (positive.length > 5) {
      const rest = positive.slice(4).reduce((n, c) => n + c.amount, 0);
      const ids = new Set(
        report.spending
          .filter((c) => c.amountMinor > 0)
          .slice(4)
          .map((c) => c.categoryId),
      );
      flow.push({
        name: 'Other',
        amount: rest,
        money: m(rest),
        color: colors[4]!,
        open: open(
          'Other',
          expenses.filter((r) => r.parts.some((p) => ids.has(p.id))),
          m(rest) + ' · ' + [...ids].map(name).join(', '),
          ids,
        ),
      });
    }
    if (s.netCashFlow > 0)
      flow.unshift({
        name: 'Kept',
        amount: s.netCashFlow,
        money: m(s.netCashFlow),
        color: '#26bf88',
        open: open(
          'Income and spending',
          cash,
          'Income ' + m(s.income) + ' − spending ' + m(s.spending) + ' = ' + m(s.netCashFlow),
        ),
      });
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
            {s.income > 0 && rate && (
              <span
                className="ana-ring"
                aria-label={rate + ' savings rate'}
                style={{
                  background:
                    'conic-gradient(' +
                    (s.netCashFlow < 0 ? 'var(--r)' : 'var(--g)') +
                    ' ' +
                    portion(Math.abs(s.netCashFlow), s.income) +
                    '%,var(--al) 0)',
                }}
              >
                <b>{rate.length <= 6 ? rate : '—'}</b>
              </span>
            )}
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
        </Card>
        <Card title="Where the money went">
          <Flow rows={flow} />
          {sum !== s.spending && (
            <p className="mut">Net credits of {m(sum - s.spending)} are excluded from the ribbons.</p>
          )}
        </Card>
        {monthlyChart}
        {worth}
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
                  {m(Math.floor(budget.remainingMinor / (length - days)))} per day left before upcoming bills.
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
        <Card
          title={
            positive.length
              ? positive[0]!.name + ' · ' + Math.round((positive[0]!.amount / sum) * 100) + '% of spending'
              : 'Spending by category'
          }
        >
          {sum > 0 && <Donut rows={positive} total={m(sum)} />}
          {sum !== s.spending && <p>After credits · {m(s.spending)}</p>}
          {cats.map((c, i) => (
            <Row
              key={i}
              {...c}
              value={c.money}
              sub={
                c.amount < 0 ? 'Net credit' : sum ? Math.round((c.amount / sum) * 100) + '% of spending' : ''
              }
              width={sum ? Math.max(0, (c.amount / sum) * 100) : 0}
            />
          ))}
          {!cats.length && 'No spending yet.'}
        </Card>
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
        <Card title="Top merchants">
          {[...merchants]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([n, v]) => (
              <Row
                key={n}
                name={n}
                width={portion(Math.abs(v), Math.max(...Array.from(merchants.values(), Math.abs)))}
                color="var(--v)"
                value={m(v)}
                open={open(
                  n,
                  expenses.filter((r) => r.merchant === n),
                )}
              />
            ))}
          {!merchants.size && 'No purchases yet.'}
        </Card>
      </>
    );
  }
  function trends() {
    const rates = points
      .filter((p) => p.value > 0)
      .map((p) => {
        const value = Math.round((1000 * (p.value - p.out)) / p.value) / 10;
        return { ...p, value, detail: p.label + ' · ' + value + '% saved' };
      });
    const breakdown = series.map((p) => within(all, p.period).filter((r) => r.expense));
    const groups = new Map<string, number>();
    for (const r of breakdown.flat())
      for (const part of r.parts) groups.set(part.id, (groups.get(part.id) ?? 0) + part.amount);
    const top = [...groups]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([id]) => id);
    const stacks = breakdown.map((items) => {
      const amounts = new Map<string, number>();
      for (const r of items)
        for (const part of r.parts) amounts.set(part.id, (amounts.get(part.id) ?? 0) + part.amount);
      const values = Array<number>(5).fill(0);
      for (const [id, v] of amounts) {
        const index = top.includes(id) ? top.indexOf(id) : 4;
        values[index] = values[index]! + Math.max(0, v);
      }
      return { values, total: values.reduce((n, v) => n + v, 0) };
    });
    const max = Math.max(...stacks.map((s) => s.total));
    const recurring = breakdown.map((rs, i) => {
      const items = rs.filter((r) => r.item.entry.recurringOccurrenceId);
      const value = items.reduce((n, r) => n + r.expense, 0);
      const label = points[i]!.label,
        detail = label + ' · ' + m(value);
      return { value, label, detail, open: open(detail, items) };
    });
    return (
      <>
        {monthlyChart}
        {rates.length >= 2 && (
          <Card title={'Savings rate · ' + rates.at(-1)!.value + '% in ' + rates.at(-1)!.label}>
            <Line points={rates} color="var(--g)" />
          </Card>
        )}
        {max > 0 && (
          <Card title="Monthly spending by category">
            <div className="ana-stack">
              {stacks.map(({ values, total }, i) => (
                <button
                  key={i}
                  disabled={!total}
                  onClick={open(
                    points[i]!.label + ' · Spending',
                    breakdown[i]!,
                    m(total) + ' before net category credits',
                  )}
                  aria-label={points[i]!.label + ' · ' + m(total)}
                >
                  <span>
                    {values.map(
                      (v, k) =>
                        v > 0 && (
                          <i key={k} style={{ background: colors[k], height: portion(v, max) + '%' }} />
                        ),
                    )}
                  </span>
                  {points[i]!.label}
                </button>
              ))}
            </div>
            <div className="ana-legend">
              {[...top.map(name), ...(groups.size > 4 ? ['Other'] : [])].map((label, i) => (
                <span key={i}>
                  <i style={{ background: colors[i] }} />
                  {label}
                </span>
              ))}
            </div>
          </Card>
        )}
        {recurring.length > 1 && recurring.some((r) => r.value) && (
          <Card
            title={'Recurring spending · ' + m(recurring.at(-1)!.value) + ' in ' + recurring.at(-1)!.label}
          >
            <Line points={recurring} />
          </Card>
        )}
        <Card title={'Category changes vs ' + day(previous.start) + ' – ' + day(previous.end)}>
          {changes.length ? changes : 'No comparable changes yet.'}
        </Card>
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
          <Card title={'Peak day · ' + day(peak[0]) + ' · ' + m(peak[1])}>
            <div className="ana-peaks">
              {peaks.map(([date, v]) => (
                <button
                  key={date}
                  aria-label={day(date) + ' · ' + m(v)}
                  onClick={open(
                    day(date),
                    expenses.filter((r) => r.item.date === date),
                    m(v),
                  )}
                >
                  <span>
                    <i
                      style={{
                        height: portion(v, peak[1]) + '%',
                        background: date === peak[0] ? 'var(--r)' : 'var(--v)',
                      }}
                    />
                  </span>
                  {day(date)}
                </button>
              ))}
            </div>
          </Card>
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
    <div className="analysis-view">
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
          {history.length > 1 && history.some((p) => p.liabilities > 0) && (
            <Card
              title={
                'Debt ' +
                (latest!.liabilities > history[0]!.liabilities
                  ? 'up '
                  : latest!.liabilities < history[0]!.liabilities
                    ? 'down '
                    : 'unchanged · ') +
                m(Math.abs(latest!.liabilities - history[0]!.liabilities)) +
                ' since ' +
                month(history[0]!.asOf)
              }
            >
              <Line
                color="var(--r)"
                points={history.map((p) => {
                  const detail = day(p.asOf) + ' · ' + m(p.liabilities);
                  return {
                    label: month(p.asOf),
                    value: p.liabilities,
                    detail,
                    open: open(
                      detail,
                      within(all, p.period).filter((r) =>
                        r.item.accountIds.some((id) => debts.some((a) => a.id === id)),
                      ),
                      'Liabilities ' + m(p.liabilities) + ' · Debt activity this month',
                    ),
                  };
                })}
              />
            </Card>
          )}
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
