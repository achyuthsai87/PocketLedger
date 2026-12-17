import { useMemo, useState } from 'react';
import {
  Briefcase, Bus, Check, Clock, CreditCard, Film, Gift, GraduationCap, HandCoins,
  HeartPulse, House, Landmark, Laptop, LayoutGrid, Percent, PiggyBank, Plane, Receipt,
  Repeat, Search, ShoppingBag, ShoppingBasket, Sofa, Sparkles, Store, Tag, TrendingUp,
  Utensils, Wallet, Zap, type LucideIcon,
} from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { ACCOUNT_TYPES, type Account, type Category } from '@/domain/types';
import { isCounted } from '@/domain/journal';

const icons: Record<string, LucideIcon> = {
  'shopping-cart': ShoppingBasket, utensils: Utensils, house: House, zap: Zap, bus: Bus,
  'shopping-bag': ShoppingBag, sofa: Sofa, repeat: Repeat, 'heart-pulse': HeartPulse,
  'graduation-cap': GraduationCap, film: Film, plane: Plane, gift: Gift, sparkles: Sparkles,
  percent: Percent, receipt: Receipt, briefcase: Briefcase, clock: Clock, 'hand-coins': HandCoins,
  laptop: Laptop, store: Store, landmark: Landmark, 'trending-up': TrendingUp,
};
/** The icon for a category's icon key, or a tag when it has none. */
export function categoryIcon(key?: string | null): LucideIcon {
  return (key && icons[key]) || Tag;
}
const palette = ['mint', 'peach', 'rose', 'gold', 'blue', 'violet'];

function Tile({ icon: Icon, tone }: { icon: LucideIcon; tone?: string }) {
  return <span className={'entry-icon ' + (tone ?? 'violet')}><Icon aria-hidden /></span>;
}

export function accountIcon(a?: Account) {
  switch (a?.accountType) {
    case 'credit_card': return CreditCard;
    case 'cash': return Wallet;
    case 'savings': return PiggyBank;
    case 'investment': return TrendingUp;
    default: return Landmark;
  }
}

export function AccountPicker({ accounts, value, onPick, context, amount }: {
  accounts: Account[]; value: string; onPick: (id: string) => void; context: string; amount: string;
}) {
  const groups: [string, string[], string][] = [
    ['Credit cards', ['credit_card'], 'blue'], ['Bank accounts', ['checking', 'savings'], 'mint'],
    ['Cash', ['cash'], 'gold'], ['Loans & debts', ['loan', 'other_debt'], 'peach'],
    ['Investments & assets', ['investment', 'other_asset'], 'violet'],
  ];
  return (
    <>
      <div className="entry-accent flex items-center gap-3 rounded-2xl p-3">
        <Receipt className="size-5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{context}</span><strong className="tnum">{amount}</strong>
      </div>
      {!accounts.length && <p className="muted mt-4">No other account is available. Add one in Accounts to transfer money.</p>}
      {groups.map(([label, types, tone]) => {
        const rows = accounts.filter(a => types.includes(ACCOUNT_TYPES[a.accountType].cls === 'cash' ? a.accountType : ACCOUNT_TYPES[a.accountType].cls));
        return rows.length > 0 && <div key={label}>
          <h3 className="entry-label">{label}</h3>
          <div className="entry-group">
            {rows.map(a => (
              <button type="button" key={a.id} className="entry-row" aria-label={[a.name, ACCOUNT_TYPES[a.accountType].label, a.currencyCode, a.debt?.last4, a.isArchived && "Archived"].filter(Boolean).join(" · ")} aria-pressed={value === a.id} onClick={() => onPick(a.id)}>
                <Tile icon={accountIcon(a)} tone={a.accountType === 'savings' ? 'violet' : tone} />
                <span className="min-w-0 flex-1 text-left wrap-anywhere">
                  <strong className="block">{a.name}</strong>
                  <span className="muted text-[13px]">{ACCOUNT_TYPES[a.accountType].label} · {a.currencyCode}{a.debt?.last4 && ' · •• ' + a.debt.last4}{a.isArchived && ' · Archived'}</span>
                </span>
                {a.id === value && <Check aria-hidden />}
              </button>
            ))}
          </div>
        </div>;
      })}
    </>
  );
}

// Count each posted entry once per category, including split purchases.
export function useRankedCategories(type: Category['type'], selected: string) {
  const { state, today } = useLedger();
  return useMemo(() => {
    const counted = new Set(state.entries.filter(e => isCounted(e) && e.date <= today && e.kind === type).map(e => e.id));
    const usage = new Map<string, Set<string>>();
    for (const p of state.postings) {
      if (p.ledgerKind !== 'category' || !counted.has(p.entryId)) continue;
      const ids = usage.get(p.ledgerId) ?? new Set<string>();
      ids.add(p.entryId);
      usage.set(p.ledgerId, ids);
    }
    const count = (c: Category) => usage.get(c.id)?.size ?? 0;
    const order = (c: Category) => c.id === 'sys-transport' ? 1.5 : c.sortOrder;
    return state.categories.filter(c => c.type === type && (!c.isArchived || c.id === selected))
      .sort((a, b) => count(b) - count(a) || order(a) - order(b));
  }, [type, state, today, selected]);
}

type CategoryProps = { items: Category[]; value: string; onPick: (id: string) => void };

function Tiles({ items, value, onPick, onAll }: CategoryProps & { onAll?: () => void }) {
  return <div className="entry-grid">
    {items.map(c => (
      <button key={c.id} type="button" aria-pressed={value === c.id} onClick={() => onPick(c.id)}>
        <Tile icon={icons[c.iconKey] ?? Tag} tone={palette[c.sortOrder % palette.length]} />
        <span>{c.name}</span>
      </button>
    ))}
    {onAll && <button type="button" aria-label="All categories" onClick={onAll}><Tile icon={LayoutGrid} />All</button>}
  </div>;
}

export function QuickCategories({ items, value, onPick, onAll }: CategoryProps & { onAll: () => void }) {
  const quick = items.slice(0, 3);
  const choice = items.find(c => c.id === value);
  if (choice && !quick.includes(choice)) quick[2] = choice;
  return <Tiles items={quick} value={value} onPick={onPick} onAll={onAll} />;
}

export function CategoryPicker({ items, value, onPick }: CategoryProps) {
  const [query, setQuery] = useState('');
  const term = query.toLowerCase().trim();
  const matches = items.filter(c => c.name.toLowerCase().includes(term));
  return <>
    <label className="flex items-center gap-2 rounded-2xl bg-card px-3">
      <Search className="size-5" aria-hidden />
      <input type="search" className="min-h-12 min-w-0 flex-1 text-base" aria-label="Search categories" placeholder="Search categories" value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <h3 className="entry-label">{term ? 'Results' : 'Quick picks'}</h3>
    {!matches.length && <p role="status">No matching categories</p>}
    <Tiles items={term ? matches : matches.slice(0, 4)} value={value} onPick={onPick} />
    {!term && items.length > 4 && <>
      <h3 className="entry-label">More categories</h3>
      <Tiles items={items.slice(4)} value={value} onPick={onPick} />
    </>}
  </>;
}
