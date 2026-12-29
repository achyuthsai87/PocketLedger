import { Selection } from './Selection';
import { AmountInput } from '@/components/AmountInput';
import { ActivityTools } from './ActivityTools';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { useSessionState } from '@/app/sessionState';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Check, Search, SlidersHorizontal, SearchX } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, Page, Sheet } from '@/components/ui';
import { addDays, addMonths, periodContaining } from '@/domain/dates';
import { parseMoneyInput } from '@/domain/money';
import { TxList } from '@/features/transactions/TxList';
import { buildItems, listTotals, type ActivityItem } from '@/features/transactions/items';

/** A wrapping group of single-choice chips with a heading. */
function ChipGroup<T extends string>({ title, value, options, onChange, children }: {
  title: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; children?: ReactNode;
}) {
  return (
    <fieldset className="mb-5 min-w-0">
      <legend className="mb-2.5 text-[17px] font-bold">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={o.value} type="button" className="chip" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {value === o.value && <Check className="size-4" aria-hidden />}{o.label}
          </button>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

type TypeFilter = 'all' | 'income' | 'spending' | 'transfers' | 'refunds' | 'pending';

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'spending', label: 'Spending' }, { value: 'income', label: 'Income' },
  { value: 'pending', label: 'Pending' }, { value: 'transfers', label: 'Transfers & payments' }, { value: 'refunds', label: 'Refunds' },
];

type When = 'any' | 'this' | 'last' | 'three' | 'custom';
const WHEN_OPTIONS: { value: When; label: string }[] = [
  { value: 'any', label: 'Any time' }, { value: 'this', label: 'This month' }, { value: 'last', label: 'Last month' },
  { value: 'three', label: '3 months' }, { value: 'custom', label: 'Custom' },
];

function matchesType(i: ActivityItem, t: TypeFilter): boolean {
  switch (t) {
    case 'income': return i.kind === 'income';
    case 'spending': return i.kind === 'expense';
    case 'transfers': return i.kind === 'transfer' || i.kind === 'payment';
    case 'refunds': return i.kind === 'refund';
    case 'pending': return i.pending;
    default: return true;
  }
}

export function Activity() {
  const L = useLedger();
  const [q, setQ] = useSessionState<string>('activity.q', '');
  const [type, setType] = useSessionState<TypeFilter>('activity.type', 'all', TYPE_OPTIONS.map(o => o.value));
  const fmt = useFmt();
  const [selecting,setSelecting]=useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [customDates, setCustomDates] = useState(false);
  const [savedAccountId, setAccountId] = useSessionState<string>('activity.accountId', '');
  const [savedCurrency, setCurrency] = useSessionState<string>('activity.currency', '');
  const currency = L.settings.tracking?.mode === 'separate' ? '' : savedCurrency;
  const [savedTag, setTag] = useSessionState<string>('activity.tag', '');
  const tagOptions = useMemo(() => [...new Set(L.state.entries.flatMap(e =>
    e.deletedAt ? [] : (e.tags ?? []).map(t => t.toLowerCase())))].sort(), [L.state.entries]);
  const tag = tagOptions.includes(savedTag) ? savedTag : '';
  const [savedCategoryId, setCategoryId] = useSessionState<string>('activity.categoryId', '');
  const [from, setFrom] = useSessionState<string>('activity.from', '');
  const [to, setTo] = useSessionState<string>('activity.to', '');
  const [min, setMin] = useSessionState<string>('activity.min', '');
  const [max, setMax] = useSessionState<string>('activity.max', '');
  const separate = L.settings.tracking?.mode === 'separate';
  const together = L.settings.tracking?.mode === 'together';
  const accountId = L.accountsById.has(savedAccountId) && (!separate || L.accountsById.get(savedAccountId)?.currencyCode === L.base) ? savedAccountId : '';
  const categoryId = L.categoriesById.has(savedCategoryId) ? savedCategoryId : '';
  const all = useMemo(() => buildItems(L, { accountId: accountId || undefined }).filter(i => !separate || i.currency === L.base), [L, accountId, separate]);
  const calendarItems = useMemo(() => accountId ? buildItems(L).filter(i => !separate || i.currency === L.base) : all,
    [L, accountId, all, separate]);
  const parse = (s: string, cur: string) => {
    const r = parseMoneyInput(s, cur, L.settings.locale);
    return r.ok ? r.minor : null;
  };
  // Typing stays instant; the list catches up a moment later.
  const query = useDeferredValue(q);
  const items = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return all.filter((i) => {
      if (currency && i.currency !== currency) return false;
      if (!matchesType(i, type)) return false;
      if (needle && !i.search.includes(needle)) return false;
      if (tag && !i.entry.tags?.some(t => t.toLowerCase() === tag)) return false;
      if (categoryId && !i.categoryIds.some(id=>id===categoryId || L.categoriesById.get(id)?.parentCategoryId===categoryId)) return false;
      if (from && i.date < from) return false;
      if (to && i.date > to) return false;
      const lo = min ? parse(min, i.currency) : null;
      const hi = max ? parse(max, i.currency) : null;
      if (lo !== null && i.amountMinor < lo) return false;
      if (hi !== null && i.amountMinor > hi) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, type, currency, tag, categoryId, from, to, min, max,L.categoriesById]);
  const activeFilters = [currency, accountId, tag, categoryId, from || to, min, max].filter(Boolean).length;
  const groups = together ? [...new Set(items.map(i => i.currency))].map(c => items.filter(i => i.currency === c)) : [items];
  const summaries = groups.map((g) => listTotals(g, L.today)).filter(t => t !== null);
  const later = items.some((i) => i.date > L.today && !i.pending && i.kind !== 'adjustment');
  const month = periodContaining('month', L.today, L.prefs);
  const presets: Record<Exclude<When, 'any' | 'custom'>, [string, string]> = {
    this: [month.start, month.end],
    last: [periodContaining('month', addDays(month.start, -1), L.prefs).start, addDays(month.start, -1)],
    three: [addMonths(month.start, -2), month.end],
  };
  const preset = (Object.keys(presets) as (keyof typeof presets)[]).find((k) => presets[k][0] === from && presets[k][1] === to);
  const when: When = customDates ? 'custom' : !from && !to ? 'any' : preset ?? 'custom';
  const pickWhen = (w: When) => {
    setCustomDates(w === 'custom');
    if (w === 'any') { setFrom(''); setTo(''); }
    else if (w !== 'custom') { setFrom(presets[w][0]); setTo(presets[w][1]); }
  };
  const clear = () => { setCurrency(''); setAccountId(''); setCategoryId(''); setTag(''); setFrom(''); setTo(''); setMin(''); setMax(''); setCustomDates(false); };

  return (
    <Page title="Activity" avatar action={<CurrencySwitch />}>
      {selecting && <Selection items={items} onClose={()=>setSelecting(false)}/>}
      <ActivityTools onSelect={items.length ? ()=>setSelecting(true) : undefined} items={calendarItems} select={date => {
        clear(); setType('all'); setQ(''); setFrom(date); setTo(date);
      }} />
      <label className="relative block">
        <span className="sr-only">Search transactions</span>
        <Search className="pointer-events-none absolute left-5 top-1/2 size-[18px] -translate-y-1/2 text-ink2" aria-hidden />
        <input type="search" className="input min-h-12 rounded-full border-transparent pl-12 text-base" placeholder="Search transactions" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="-mt-3 flex items-center gap-2 pb-1">
        <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 [scrollbar-width:none]" role="radiogroup" aria-label="Type">
          {TYPE_OPTIONS.map((o) => <button key={o.value} type="button" role="radio" aria-checked={type === o.value} className="chip shrink-0" onClick={() => setType(o.value)}>{o.label}</button>)}
        </div>
        <button type="button" className="chip relative flex-none px-3" aria-haspopup="dialog" aria-expanded={showFilters} onClick={() => setShowFilters(true)}>
          <SlidersHorizontal className="size-[18px]" aria-hidden /><span className="sr-only">Filters{activeFilters ? `, ${activeFilters} on` : ''}</span>
          {activeFilters > 0 && <span aria-hidden className="grid size-5 place-items-center rounded-full bg-accent text-[11px] text-ink">{activeFilters}</span>}
        </button>
      </div>
      {from && from === to && <button type="button" className="chip self-start" onClick={() => {setFrom(''); setTo('');}}>{fmt.date(from,'long')} ×</button>}
      {tag && <button type="button" className="chip max-w-full self-start" aria-label={`Remove tag filter ${tag}`} onClick={() => setTag('')}><span className="truncate">#{tag}</span> ×</button>}
      <Sheet open={showFilters} onClose={() => setShowFilters(false)} title="Filters" done
        footer={
          <div className="flex gap-2">
            {activeFilters > 0 && <button type="button" className="btn" onClick={clear}>Clear filters</button>}
            <button type="button" className="btn btn-primary flex-1" onClick={() => setShowFilters(false)}>Show {items.length} {items.length === 1 ? 'transaction' : 'transactions'}</button>
          </div>
        }>
        <div id="filters">
          <ChipGroup title="When" value={when} options={WHEN_OPTIONS} onChange={pickWhen}>
            {when === 'custom' && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <label className="flex min-w-0 flex-col"><span className="label">From date</span><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
                <label className="flex min-w-0 flex-col"><span className="label">To date</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
              </div>
            )}
          </ChipGroup>
          {currency && <button type="button" className="btn" onClick={() => setCurrency('')}>Remove {currency} filter</button>}
          {tagOptions.length > 0 && <label className="block py-3">
            <span className="label">Tag</span>
            <select className="input" value={tag} onChange={e => setTag(e.target.value)}>
              <option value="">All tags</option>
              {tagOptions.map(t => <option key={t} value={t}>#{t}</option>)}
            </select>
          </label>}
          <ChipGroup title="Category" value={categoryId} onChange={setCategoryId}
            options={[{ value: '', label: 'All' }, ...L.state.categories.filter((c) => !c.isArchived || c.id === categoryId).sort((a, b) => a.type.localeCompare(b.type) || a.sortOrder - b.sortOrder).map((c) => ({ value: c.id, label: c.name + (c.type === 'income' ? ' (income)' : '') }))]} />
          <ChipGroup title="Account" value={accountId} onChange={setAccountId}
            options={[{ value: '', label: 'All' }, ...L.state.accounts.filter((a) => (!separate || a.currencyCode === L.base) && (!a.isArchived || a.id === accountId)).sort((a, b) => a.sortOrder - b.sortOrder).map((a) => ({ value: a.id, label: a.name }))]} />
          <fieldset className="min-w-0">
            <legend className="mb-2.5 text-[17px] font-bold">Amount</legend>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex min-w-0 flex-col">
                <label htmlFor="filter-min" className="label">Minimum amount</label>
                <AmountInput id="filter-min" className="input" inputMode="decimal" currency={currency || L.base} commit={setMin}
                  placeholder="Any" value={min} onChange={(e) => setMin(e.target.value)} />
              </div>
              <div className="flex min-w-0 flex-col">
                <label htmlFor="filter-max" className="label">Maximum amount</label>
                <AmountInput id="filter-max" className="input" inputMode="decimal" currency={currency || L.base} commit={setMax}
                  placeholder="Any" value={max} onChange={(e) => setMax(e.target.value)} />
              </div>
            </div>
          </fieldset>
        </div>
      </Sheet>
      {/* One line each at every size: side by side, amounts in lakhs or crores ran into each other. */}
      {summaries.map(totals => (
        <dl key={totals.currency} className="activity-summary hero tnum -mt-2 !rounded-[22px] !px-5 !py-2" aria-label={q.trim() ? `Totals for “${q.trim()}”` : 'Totals for these entries'}>
          {([['Spent', totals.spentMinor, ''], ['Money in', totals.inMinor, 'text-good'], ['Moved', totals.movedMinor, '']] as const).map(([label, v, cls]) => (
            <div key={label} className="relative z-[1] flex min-h-11 flex-wrap items-center justify-between gap-x-3 border-line [&+&]:border-t">
              <dt className="text-[15px] text-hero-muted">{together ? totals.currency + ' · ' : ''}{label}</dt>
              <dd className={`ml-auto whitespace-nowrap font-bold ${cls}`} style={{ fontSize: 'min(calc(20px * var(--ts, 1)), 5.6vw)' }}>{fmt.money(v, totals.currency)}</dd>
            </div>
          ))}
        </dl>
      ))}
      {later && summaries.length > 0 && <p className="muted -mt-3 px-1 text-[13px]">Upcoming entries aren’t in these totals until their date.</p>}
      <p className="sr-only" aria-live="polite">{items.length} {items.length === 1 ? 'entry' : 'entries'}</p>
      {items.length ? <TxList hideTime items={items} swipe pageKey="activity" /> : (
        <Card><EmptyState icon={<SearchX className="size-6" aria-hidden />} title={all.length ? 'No matches' : 'No transactions yet'}
          action={all.length && (q || type !== 'all' || activeFilters) ? (
            <button type="button" className="btn" onClick={() => { setQ(''); setType('all'); clear(); }}>Show all transactions</button>
          ) : undefined}>{all.length ? 'Try a different search or clear the filters.' : 'Tap + to record your first income, expense or transfer.'}</EmptyState></Card>
      )}
    </Page>
  );
}
