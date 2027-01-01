import {parseTags} from '@/domain/tags';
import { useBackDismiss } from '@/app/backDismiss';
import { AppliedFilters } from '@/components/AppliedFilters';
import { getDb } from '@/data/db';
import { updateSettings } from '@/data/repo';
import { addMonths } from '@/domain/dates';
import { comparisonWindow } from '@/domain/analytics';
import { useMemo, useState, useRef, type ReactNode } from 'react';
import { useLedger } from '@/app/ledger';
import { useSessionState } from '@/app/sessionState';
import { useTools, updateTools } from '@/app/deviceTools';
import { useUI } from '@/app/ui';
import { Sheet, TabHeading } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { PeriodPicker } from '@/components/PeriodPicker';
import { ACCOUNT_TYPES } from '@/domain/types';
import { addDays, customPeriod, periodContaining, type Period } from '@/domain/dates';
import { activityItems } from '../transactions/items';
import {
  bounds,
  matchReport,
  summarize,
  vendor,
  type Field,
  type Filters,
  type SavedReport,
} from './reportFilters';
import { ReportResults } from './ReportResults';
import { SlidersHorizontal, Bookmark, SunMoon } from 'lucide-react';

type Options = [string, string][];
const names: Record<Field, string> = {
  accounts: 'Accounts',
  types: 'Account types',
  categories: 'Categories',
  exclude: 'Exclude categories',
  merchants: 'Merchants and payers',
  tags: 'Tags',
  kinds: 'Transaction types',
  days: 'Days of week',
};
function choices(values: string[]): Options {
  return [...new Set(values)].sort().map((x) => [x, x]);
}
function optionsFor(f: Filters) {
  return Object.entries(f).filter(([, v]) => (Array.isArray(v) ? v.length : !!v));
}
export function ReportPanel({
  currency,
  period,
  setPeriod,
  tabs,
  controls,
  children,
}: {
  currency: string;
  period: Period;
  setPeriod: (p: Period) => void;
  tabs: (leaveReport: () => void, showing: boolean) => ReactNode;
  controls: ReactNode;
  children: ReactNode;
}) {
  const L = useLedger();
  const { toast } = useUI();
  const tools = useTools();
  const saved = tools.reports ?? [];
  const [raw, store] = useSessionState<string>('analytics.filters.' + currency, '{}');
  const f = useMemo<Filters>(() => JSON.parse(raw), [raw]);
  const [draft, edit] = useState<Filters>();
  const [open, setOpen] = useState<'saved' | 'filters'>();
  const [name, setName] = useState('');
  const [compare, setCompare] = useSessionState<boolean>('analytics.compare.' + currency, false);
  const [group, setGroup] = useSessionState<string>('analytics.group', 'Categories');
  const [income, setIncome] = useSessionState<boolean>('analytics.income', false);
  const active = optionsFor(f);
  const [visible, setVisible] = useSessionState<boolean>('analytics.results.' + currency, true);
  const hasReport = compare || !!active.length;
  const filtered = hasReport && visible;
  const dashboardY = useRef(0);
  const reportY = useRef(0);
  function switchReport(next: boolean) {
    const main = document.getElementById('main');
    if (filtered === next && visible === next) return;
    if (filtered) reportY.current = main?.scrollTop ?? 0;
    else dashboardY.current = main?.scrollTop ?? 0;
    setVisible(next);
    requestAnimationFrame(() => main?.scrollTo(0, next ? reportY.current : dashboardY.current));
  }
  useBackDismiss(filtered, () => switchReport(false));
  const needsRows = filtered || !!draft;
  const items = useMemo(() => (needsRows ? activityItems(L) : []), [L, needsRows]);
  const accounts = L.state.accounts.filter((a) => a.currencyCode === currency);
  const categories: Options = L.state.categories.map((c) => [
    c.id,
    (c.parentCategoryId ? (L.categoriesById.get(c.parentCategoryId)?.name ?? 'Other') + ' / ' : '') + c.name,
  ]);
  const opts: Record<Field, Options> = {
    accounts: accounts.map((a) => [a.id, a.name]),
    types: [...new Set(accounts.map((a) => a.accountType))].map((t) => [t, ACCOUNT_TYPES[t].label]),
    categories,
    exclude: categories,
    merchants: choices(items.filter((i) => i.currency === currency).map(vendor)),
    tags: choices(items.flatMap((i) => [...(i.entry.tags??[]), ...(i.lines??[]).flatMap(l=>parseTags(l.tags))].map(t=>t.toLowerCase()))),
    kinds: [
      ['expense', 'Expenses'],
      ['income', 'Income'],
      ['refund', 'Refunds'],
      ['transfer', 'Transfers and payments'],
      ['adjustment', 'Adjustments'],
    ],
    days: [1, 2, 3, 4, 5, 6, 0].map((i) => [String(i), L.fmt.date(addDays('2024-01-07', i), 'weekdayName')]),
  };
  function windowFor(filters: Filters) {
    if (filters.range === 'all')
      return customPeriod(
        accounts.reduce((date, a) => (a.openingDate < date ? a.openingDate : date), L.today),
        L.today,
      );
    if (filters.range) return customPeriod(addDays(L.today, 1 - Number(filters.range)), L.today);
    return period;
  }
  const current = filtered ? windowFor(f) : period;
  const scopedAccounts = accounts.filter(
    (a) =>
      (!f.accounts?.length || f.accounts.includes(a.id)) &&
      (!f.types?.length || f.types.includes(a.accountType)),
  );
  const balance = scopedAccounts.reduce((sum, a) => sum + (L.balances.get(a.id) ?? 0), 0);
  const comparison = comparisonWindow(current, L.today, L.prefs);
  const prior = f.compare ?? (f.range === 'all' || !comparison.comparable ? undefined : comparison.previous);
  const applied = draft ?? f;
  const matches = useMemo(
    () => (items.length ? matchReport(L.state, items, applied, currency, L.settings.locale, L.today) : []),
    [L, items, applied, currency],
  );
  const valid = bounds(applied, currency, L.settings.locale).valid;
  const count = summarize(matches, windowFor(applied)).list.length;
  function close() {
    setOpen(undefined);
    edit(undefined);
  }
  function toggle(key: Field, id: string, source: Filters) {
    const values = source[key] ?? [];
    return { ...source, [key]: values.includes(id) ? values.filter((v) => v !== id) : [...values, id] };
  }
  function reports(next: SavedReport[]) {
    try {
      updateTools({ reports: next });
      return true;
    } catch {
      toast('Could not save reports on this device');
      return false;
    }
  }
  function reset() {
    switchReport(false);
    store('{}');
    setCompare(false);
    setGroup('Categories');
    setIncome(false);
  }
  const dateLabel = (p: Period) => L.fmt.date(p.start) + ' – ' + L.fmt.date(p.end);
  const tags = active.flatMap(([key, value]) => {
    if (Array.isArray(value)) {
      const field = key as Field;
      return value.map((id) => ({
        label:
          (field === 'exclude' ? 'Exclude ' : '') +
          (opts[field].find(([v]) => v === id)?.[1] ?? 'Unavailable'),
        clear: () => store(JSON.stringify(toggle(field, id, f))),
      }));
    }
    const label =
      key === 'compare'
        ? 'Compare ' + dateLabel(f.compare!)
        : key === 'range'
          ? f.range === 'all'
            ? 'All Time'
            : 'Last ' + f.range + ' days'
          : key === 'max' || key === 'min'
            ? key + ' ' + value + ' ' + currency
            : key === 'status'
              ? value === 'both'
                ? 'Posted and pending'
                : 'Pending only'
              : String(value);
    return [{ label, clear: () => store(JSON.stringify({ ...f, [key]: undefined })) }];
  });
  const fieldGroup = (key: Field) => (
    <details key={key} className="border-b border-line py-1">
      <summary className="cursor-pointer py-3 font-semibold">
        {names[key]} {applied[key]?.length ? '(' + applied[key]?.length + ')' : ''}
      </summary>
      {key === 'days' && (
        <div className="flex gap-2">
          {['Weekdays', 'Weekends'].map((v, i) => (
            <button
              key={v}
              className="chip"
              onClick={() => edit({ ...applied, days: i ? ['6', '0'] : ['1', '2', '3', '4', '5'] })}
            >
              {v}
            </button>
          ))}
        </div>
      )}
      {key === 'categories' && (
        <p className="muted text-sm">Parents include their subcategories. Exclusions take priority.</p>
      )}
      {opts[key].length === 0 && <p className="muted text-sm">No options yet</p>}
      <div className="max-h-60 overflow-y-auto">
        {opts[key].map(([id, label]) => (
          <label className="flex min-h-11 items-center gap-2 break-words" key={id}>
            <input
              type="checkbox"
              checked={applied[key]?.includes(id) ?? false}
              onChange={() => edit(toggle(key, id, applied))}
            />
            {label}
          </label>
        ))}
      </div>
    </details>
  );
  const [menu, show] = useState<'tools' | 'period'>();
  const quarter = addMonths(
    current.start.slice(0, 7) + '-01',
    -((Number(current.start.slice(5, 7)) - 1) % 3),
  );
  const label =
    filtered && f.range === 'all'
      ? 'All time'
      : current.kind === 'month' && L.prefs.monthStartDay === 1
        ? L.fmt.date(current.start, 'monthShort') + ' ' + current.start.slice(0, 4)
        : current.kind === 'year'
          ? current.start.slice(0, 4)
          : dateLabel(current);
  return (
    <>
      <header className="ana-header">
        <TabHeading title="Analytics">
          <button
            aria-label="Switch light or dark"
            onClick={() =>
              void updateSettings(getDb(), {
                theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark',
              }).catch(() => toast('Could not change theme', { tone: 'error' }))
            }
          >
            <SunMoon size={17} aria-hidden />
          </button>
          <button aria-label="Filters and reports" onClick={() => show('tools')}>
            <SlidersHorizontal size={17} aria-hidden />
          </button>
        </TabHeading>
        <button className="ana-period" aria-label={'Choose period, ' + label} onClick={() => show('period')}>
          {label} ⌄
        </button>
        {tabs(() => setVisible(false), filtered)}
        {hasReport && (
          <button className="return-tabs" aria-expanded={filtered} onClick={() => switchReport(!filtered)}>
            {filtered ? '‹ Back to analytics' : 'Open filtered report ›'}
          </button>
        )}
      </header>
      {menu === 'period' && (
        <Sheet open title="Choose period" done onClose={() => show(undefined)}>
          <PeriodPicker
            period={current}
            lifetime={filtered && f.range === 'all'}
            onLifetime={() => {
              switchReport(true);
              store(JSON.stringify({ ...f, range: 'all' }));
            }}
            onChange={(p) => {
              if (filtered) store(JSON.stringify({ ...f, range: undefined }));
              setPeriod(p);
            }}
          />

          <button
            className="btn w-full"
            onClick={() => {
              if (filtered) store(JSON.stringify({ ...f, range: undefined }));
              setPeriod(customPeriod(quarter, addDays(addMonths(quarter, 3), -1)));
              show(undefined);
            }}
          >
            Quarter · Q{Math.ceil(Number(quarter.slice(5, 7)) / 3)}
          </button>
        </Sheet>
      )}
      {menu === 'tools' && (
        <Sheet open title="Filters and reports" onClose={() => show(undefined)}>
          <div className="flex flex-col gap-3">
            {controls}
            <div className="flex gap-2">
              <button
                className="btn flex-1"
                onClick={() => {
                  show(undefined);
                  edit(f);
                  setOpen('filters');
                }}
              >
                <SlidersHorizontal className="size-4" /> Filters{tags.length ? ' (' + tags.length + ')' : ''}
              </button>
              <button
                className="btn flex-1"
                onClick={() => {
                  show(undefined);
                  setOpen('saved');
                }}
              >
                <Bookmark className="size-4" />
                Saved reports
              </button>
            </div>
            <button
              className="min-h-10 text-sm font-semibold text-accent"
              aria-expanded={compare}
              onClick={() => {
                show(undefined);
                switchReport(true);
                setCompare(!compare);
              }}
            >
              {compare ? 'Close account comparison' : 'Compare accounts & categories'}
            </button>
          </div>
        </Sheet>
      )}
      {filtered && (
        <div className="flex flex-col gap-2">
          <h2 className="font-semibold">{compare ? 'Account comparison' : 'Filtered report'}</h2>
          <AppliedFilters filters={tags} reset={reset} resetLabel="Clear all" />
          {compare && (
            <>
              <details>
                <summary className="cursor-pointer py-2">
                  {f.accounts?.length ? f.accounts.length + ' selected accounts' : 'All accounts'} ·{' '}
                  {currency}
                </summary>
                {accounts.map((a) => (
                  <label className="flex min-h-11 items-center gap-2" key={a.id}>
                    <input
                      type="checkbox"
                      checked={f.accounts?.includes(a.id) ?? false}
                      onChange={() => store(JSON.stringify(toggle('accounts', a.id, f)))}
                    />
                    {a.name}
                  </label>
                ))}
              </details>
              <p className="muted text-xs">
                Current account balance · {L.fmt.money(balance, currency)} · independent of transaction
                filters
              </p>
            </>
          )}
        </div>
      )}
      {filtered ? (
        <div className="filtered-results">
          <ReportResults
            key={raw + currency + current.start + current.end}
            matches={matches}
            period={current}
            prior={prior}
            currency={currency}
            group={group}
            setGroup={setGroup}
            income={income}
            setIncome={setIncome}
            status={applied.status}
          />
        </div>
      ) : (
        children
      )}
      {open === 'filters' && (
        <Sheet
          open
          title="Filters"
          onClose={close}
          footer={
            <div className="filter-footer">
              <button className="btn" onClick={() => edit({})}>
                Reset
              </button>
              <button
                className="btn btn-primary flex-1"
                disabled={!valid}
                onClick={() => {
                  reportY.current = 0;
                  switchReport(true);
                  store(JSON.stringify(applied));
                  setIncome(applied.kinds?.length === 1 && applied.kinds[0] === 'income');
                  close();
                }}
              >
                Show {count} {count === 1 ? 'transaction' : 'transactions'}
              </button>
            </div>
          }
        >
          <p className="muted text-sm report-filter-hint">
            Choose one or more options per group. Amounts apply to the full transaction in {currency}.
          </p>
          <input
            type="search"
            className="input mt-3"
            aria-label="Search transactions"
            placeholder="Search merchant, notes or category"
            value={applied.search ?? ''}
            onChange={(e) => edit({ ...applied, search: e.target.value })}
          />
          <div className="filter-periods">
            {['', '30', '90', 'all'].map((x) => (
              <button
                key={x}
                className="chip"
                aria-pressed={(applied.range ?? '') === x}
                onClick={() => edit({ ...applied, range: x })}
              >
                {x === 'all' ? 'All Time' : x ? 'Last ' + x + ' days' : 'Selected dates'}
              </button>
            ))}
          </div>
          {(
            ['accounts', 'types', 'kinds', 'categories', 'exclude', 'merchants', 'tags', 'days'] as Field[]
          ).map(fieldGroup)}
          <div className="mt-3 grid gap-3">
            <label>
              Status
              <select
                className="input"
                value={applied.status ?? ''}
                onChange={(e) => edit({ ...applied, status: e.target.value })}
              >
                <option value="">Posted only</option>
                <option value="pending">Pending only</option>
                <option value="both">Posted and pending</option>
              </select>
            </label>
            <label>
              Frequency
              <select
                className="input"
                value={applied.frequency ?? ''}
                onChange={(e) => edit({ ...applied, frequency: e.target.value })}
              >
                <option value="">Any frequency</option>
                <option value="recurring">Recurring</option>
                <option value="one-time">One-time</option>
              </select>
            </label>
            <MoneyField
              label="Minimum amount"
              currency={currency}
              value={applied.min ?? ''}
              onChange={(min) => edit({ ...applied, min })}
            />
            <MoneyField
              label="Maximum amount"
              currency={currency}
              value={applied.max ?? ''}
              onChange={(max) => edit({ ...applied, max })}
            />
            {!valid && (
              <p role="alert" className="text-bad">
                Enter valid amounts with the minimum at or below the maximum.
              </p>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!applied.compare}
                onChange={(e) =>
                  edit({
                    ...applied,
                    compare: e.target.checked
                      ? customPeriod(comparison.previous.start, comparison.previous.end)
                      : undefined,
                  })
                }
              />
              Compare with custom dates
            </label>
            {applied.compare && (
              <div className="grid gap-2">
                <label>
                  Compare from
                  <input
                    type="date"
                    className="input min-w-0 appearance-none"
                    value={applied.compare.start}
                    onChange={(e) => {
                      const start = e.target.value;
                      if (start && applied.compare)
                        edit({
                          ...applied,
                          compare: customPeriod(
                            start,
                            start > applied.compare.end ? start : applied.compare.end,
                          ),
                        });
                    }}
                  />
                </label>
                <label>
                  Compare to
                  <input
                    type="date"
                    className="input min-w-0 appearance-none"
                    value={applied.compare.end}
                    min={applied.compare.start}
                    onChange={(e) => {
                      const end = e.target.value;
                      if (end && applied.compare && end >= applied.compare.start)
                        edit({ ...applied, compare: customPeriod(applied.compare.start, end) });
                    }}
                  />
                </label>
              </div>
            )}
          </div>
        </Sheet>
      )}
      {open === 'saved' && (
        <Sheet open title="Saved reports" onClose={close}>
          <p className="muted text-sm">
            Saved on this device for {currency}. Current periods and rolling ranges move with today.
          </p>
          <label className="mt-3 block">
            Report name
            <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button
            className="btn btn-primary my-3 w-full"
            disabled={!name.trim() || saved.some((s) => s.currency === currency && s.name === name.trim())}
            onClick={() => {
              if (
                reports([
                  ...saved,
                  {
                    name: name.trim(),
                    currency,
                    filters: f,
                    period,
                    relative: period.kind !== 'custom' && period.start <= L.today && period.end >= L.today,
                    group,
                    income,
                  },
                ])
              ) {
                setName('');
                close();
              }
            }}
          >
            Save current report
          </button>
          {saved
            .filter((s) => s.currency === currency)
            .map((s) => (
              <div key={s.name} className="row border-t border-line py-2">
                <button
                  className="min-h-11 flex-1 break-words text-left font-semibold"
                  onClick={() => {
                    reportY.current = 0;
                    switchReport(true);
                    store(JSON.stringify(s.filters));
                    setPeriod(
                      s.relative && s.period.kind !== 'custom'
                        ? periodContaining(s.period.kind, L.today, L.prefs)
                        : s.period,
                    );
                    setGroup(s.group);
                    setIncome(s.income);
                    setCompare(!optionsFor(s.filters).length);
                    close();
                  }}
                >
                  {s.name}
                </button>
                <button
                  className="btn"
                  aria-label={'Delete ' + s.name}
                  onClick={() => reports(saved.filter((x) => x !== s))}
                >
                  Delete
                </button>
              </div>
            ))}
        </Sheet>
      )}
    </>
  );
}
