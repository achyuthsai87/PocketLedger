import { useSessionState } from '@/app/sessionState';
import { useMemo } from 'react';
import { Search, SlidersHorizontal, SearchX } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { Card, EmptyState, Page } from '@/components/ui';
import { parseMoneyInput } from '@/domain/money';
import { TxList } from '@/features/transactions/TxList';
import { buildItems, type ActivityItem } from '@/features/transactions/items';

type TypeFilter = 'all' | 'income' | 'spending' | 'transfers' | 'refunds' | 'pending';

const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'income', label: 'Income' }, { value: 'spending', label: 'Spending' },
  { value: 'transfers', label: 'Transfers & payments' }, { value: 'refunds', label: 'Refunds' }, { value: 'pending', label: 'Pending' },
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
  const [showFilters, setShowFilters] = useSessionState<boolean>('activity.showFilters', false);
  const [savedAccountId, setAccountId] = useSessionState<string>('activity.accountId', '');
  const [savedCategoryId, setCategoryId] = useSessionState<string>('activity.categoryId', '');
  const [from, setFrom] = useSessionState<string>('activity.from', '');
  const [to, setTo] = useSessionState<string>('activity.to', '');
  const [min, setMin] = useSessionState<string>('activity.min', '');
  const [max, setMax] = useSessionState<string>('activity.max', '');
  const accountId = L.accountsById.has(savedAccountId) ? savedAccountId : '';
  const categoryId = L.categoriesById.has(savedCategoryId) ? savedCategoryId : '';
  const all = useMemo(() => buildItems(L, { accountId: accountId || undefined }), [L, accountId]);
  const parse = (s: string, cur: string) => {
    const r = parseMoneyInput(s, cur, L.settings.locale);
    return r.ok ? r.minor : null;
  };
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((i) => {
      if (!matchesType(i, type)) return false;
      if (needle && !i.search.includes(needle)) return false;
      if (categoryId && !i.categoryIds.includes(categoryId)) return false;
      if (from && i.date < from) return false;
      if (to && i.date > to) return false;
      const lo = min ? parse(min, i.currency) : null;
      const hi = max ? parse(max, i.currency) : null;
      if (lo !== null && i.amountMinor < lo) return false;
      if (hi !== null && i.amountMinor > hi) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, q, type, categoryId, from, to, min, max]);
  const activeFilters = [accountId, categoryId, from, to, min, max].filter(Boolean).length;

  return (
    <Page title="Activity" avatar>
      <label className="relative block">
        <span className="sr-only">Search transactions</span>
        <Search className="pointer-events-none absolute left-5 top-1/2 size-[18px] -translate-y-1/2 text-ink2" aria-hidden />
        <input type="search" className="input min-h-12 rounded-full border-transparent pl-12 text-[17px]" placeholder="Search merchant, amount or note" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="-mx-[var(--gutter)] -mt-3 flex gap-2 overflow-x-auto px-[var(--gutter)] pb-1">
        <div className="flex flex-none gap-2" role="radiogroup" aria-label="Type">
          {TYPE_OPTIONS.map((o) => <button key={o.value} type="button" role="radio" aria-checked={type === o.value} className="chip flex-none" aria-pressed={type === o.value} onClick={() => setType(o.value)}>{o.label}</button>)}
        </div>
        <button type="button" className="chip relative flex-none px-3" aria-pressed={showFilters} aria-expanded={showFilters} aria-controls="filters" onClick={() => setShowFilters((v) => !v)}>
          <SlidersHorizontal className="size-[18px]" aria-hidden /><span className="sr-only">Filters</span>
          {activeFilters > 0 && <span className="grid size-5 place-items-center rounded-full bg-accent text-[11px] text-white">{activeFilters}</span>}
        </button>
      </div>
      {showFilters && (
        <Card>
          <div id="filters" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col"><span className="label">Account</span>
              <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">All accounts</option>
                {L.state.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.isArchived ? ' (archived)' : ''}</option>)}
              </select>
            </label>
            <label className="flex flex-col"><span className="label">Category</span>
              <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">All categories</option>
                {L.state.categories.slice().sort((a, b) => a.type.localeCompare(b.type) || a.sortOrder - b.sortOrder).map((c) => <option key={c.id} value={c.id}>{c.name}{c.type === 'income' ? ' (income)' : ''}</option>)}
              </select>
            </label>
            <label className="flex flex-col"><span className="label">From date</span><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="flex flex-col"><span className="label">To date</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
            <label className="flex flex-col"><span className="label">Minimum amount</span><input className="input" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} /></label>
            <label className="flex flex-col"><span className="label">Maximum amount</span><input className="input" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} /></label>
          </div>
          {activeFilters > 0 && <button type="button" className="btn btn-ghost mt-2 -ml-2" onClick={() => { setAccountId(''); setCategoryId(''); setFrom(''); setTo(''); setMin(''); setMax(''); }}>Clear filters</button>}
        </Card>
      )}
      <p className="muted -mb-4 -mt-3 px-1 text-[13px]" aria-live="polite">{items.length} {items.length === 1 ? 'entry' : 'entries'}</p>
      {items.length ? <TxList items={items} /> : (
        <Card><EmptyState icon={<SearchX className="size-6" aria-hidden />} title={all.length ? 'No matches' : 'No transactions yet'}>{all.length ? 'Try a different search or clear the filters.' : 'Tap + to record your first income, expense or transfer.'}</EmptyState></Card>
      )}
    </Page>
  );
}
