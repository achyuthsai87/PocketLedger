import { useTools } from '@/app/deviceTools';
import { useMemo, useState } from 'react';
import { Check, ChevronRight, CreditCard, Landmark, LayoutGrid, Pencil, PiggyBank, Plus, Receipt, Search, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { categoryIcon } from '@/components/categoryIcons';
import { useContextMenu } from '@/components/ContextMenu';
import { CategoryEditor } from '@/components/CategoryEditor';
export { categoryIcon } from '@/components/categoryIcons';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { MoneyField } from '@/components/MoneyField';
import { parseMoneyInput, parseMoneyMessage } from '@/domain/money';
import { ACCOUNT_TYPES, type Account, type Category } from '@/domain/types';
import { isCounted } from '@/domain/journal';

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

/** Offered in the account picker until there is a cash wallet: make one without leaving the entry. */
export type AddCash = { currency: string; date: string; create: (openingMinor: number) => Promise<string> };

export function AccountPicker({ accounts, value, onPick, context, amount, addCash, onAddAccount }: {
  accounts: Account[]; value: string; onPick: (id: string) => void; context: string; amount: string; addCash?: AddCash; onAddAccount?: () => void;
}) {
  const [cashOpen, setCashOpen] = useState(false);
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
      {(addCash || onAddAccount) && (
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          {addCash && <button type="button" className="entry-add" aria-expanded={cashOpen} onClick={() => setCashOpen(o => !o)}><Wallet aria-hidden />Add cash</button>}
          {onAddAccount && <button type="button" className={`entry-add ${addCash ? '' : 'col-span-2'}`} onClick={onAddAccount}><Plus aria-hidden />Add account</button>}
        </div>
      )}
      {addCash && cashOpen && <AddCashForm add={addCash} onPick={onPick} />}
    </>
  );
}

function AddCashForm({ add, onPick }: { add: AddCash; onPick: (id: string) => void }) {
  const { settings } = useLedger();
  const { toast } = useUI();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const r = text.trim() ? parseMoneyInput(text, add.currency, settings.locale) : { ok: true as const, minor: 0 };
    if (!r.ok) return setError(parseMoneyMessage(r.error, add.currency));
    if (r.minor < 0) return setError('Enter the cash you hold, 0 or more.');
    setBusy(true);
    try {
      onPick(await add.create(r.minor));
      toast('Cash wallet added');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t add the wallet.');
      setBusy(false);
    }
  };
  return (
    <div className="entry-group mt-2.5 flex flex-col gap-3 p-4">
      <p className="font-semibold">New Cash wallet</p>
      <MoneyField label="Cash you had before this" value={text} onChange={(v) => { setText(v); setError(undefined); }} currency={add.currency} error={error} />
      <p className="muted -mt-1 text-[13px]">Leave it empty for 0. It becomes the wallet’s opening balance.</p>
      <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void save()}>{busy ? 'Adding…' : 'Add wallet and use it'}</button>
    </div>
  );
}

// Count each posted entry once per category, including split purchases.
export function useRankedCategories(type: Category['type'], selected: string) {
  const { state, today } = useLedger();
  const {favorites} = useTools();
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
      .sort((a, b) => Number(!!favorites?.includes(b.id))-Number(!!favorites?.includes(a.id)) || count(b) - count(a) || order(a) - order(b));
  }, [type, state, today, selected, favorites]);
}

type CategoryProps = { items: Category[]; value: string; onPick: (id: string) => void };

export function CategoryTile({ c, selected, pick, compact = false }: { compact?: boolean; c: Category; selected: boolean; pick: () => void }) {
  const { toneOf, categoriesById } = useLedger();
  const [editing, setEditing] = useState(false);
  const { trigger, menu } = useContextMenu(() => [[{
    label: 'Edit category', icon: <Pencil aria-hidden />, onSelect: () => setEditing(true),
  }]], { label: c.name });
  return <>
    <button {...trigger} type="button" aria-pressed={selected} onClick={pick}
      className={compact && selected ? 'entry-choice' : undefined}>
      {!compact && <Tile icon={categoryIcon(c.iconKey)} tone={toneOf(c.id)} />}
      <span>{c.parentCategoryId && categoriesById.get(c.parentCategoryId)?.name+' › '}{c.name}</span>
      {compact && selected && <ChevronRight aria-hidden className="size-4" />}
    </button>
    {menu}
    {editing && <CategoryEditor category={c} onClose={() => setEditing(false)} />}
  </>;
}

function Tiles({ items, value, onPick, onAll }: CategoryProps & { onAll?: () => void }) {
  return <div className="entry-grid">
    {items.map(c => <CategoryTile key={c.id} c={c} selected={value === c.id} pick={() => onPick(c.id)} />)}
    {onAll && <button type="button" aria-label="All categories" onClick={onAll}><Tile icon={LayoutGrid} />All</button>}
  </div>;
}

export function QuickCategories({ items, value, onPick, onAll }: CategoryProps & { onAll: () => void }) {
  const quick = items.slice(0, 3);
  const choice = items.find(c => c.id === value);
  if (choice && !quick.includes(choice)) quick[2] = choice;
  return <Tiles items={quick} value={value} onPick={onPick} onAll={onAll} />;
}

export function CategoryPicker({ items, value, onPick, type }: CategoryProps & { type: Category['type'] }) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const term = query.toLowerCase().trim();
  const matches = items.filter(c => c.name.toLowerCase().includes(term));
  return <>
    <label className="field-shell flex items-center gap-2 rounded-2xl bg-card px-3">
      <Search className="size-5" aria-hidden />
      <input type="search" className="min-h-12 min-w-0 flex-1 text-base" aria-label="Search categories" placeholder="Search categories" value={query} onChange={e => setQuery(e.target.value)} />
    </label>
    <button type="button" className="entry-add w-full" onClick={() => setAdding(true)}><Plus aria-hidden />New category</button>
    {adding && <CategoryEditor type={type} initialName={query.trim()} onClose={() => setAdding(false)} onSaved={onPick} />}
    <h3 className="entry-label">{term ? 'Results' : 'Quick picks'}</h3>
    {!matches.length && <p role="status">No matching categories</p>}
    <Tiles items={term ? matches : matches.slice(0, 4)} value={value} onPick={onPick} />
    {!term && items.length > 4 && <>
      <h3 className="entry-label">More categories</h3>
      <Tiles items={items.slice(4)} value={value} onPick={onPick} />
    </>}
  </>;
}
