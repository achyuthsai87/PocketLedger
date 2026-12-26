import { accountIcon } from '../transactions/EntryPickers';
import type { ActivityItem } from '../transactions/items';
import { useLayoutEffect, useRef, useMemo } from 'react';
import { onSessionReset, rememberPositions, savedOffset } from '@/app/sessionState';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { ACCOUNT_TYPES } from '@/domain/types';
import { fitSize } from '@/components/HeroAmount';

export function AccountBalances({ items }: { items: ActivityItem[] }) {
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const item of items) for (const id of item.accountIds) result.set(id, (result.get(id) ?? 0) + 1);
    return result;
  }, [items]);
  const { state, settings, base, balances, fmt } = useLedger();
  const { openSheet } = useUI();
  const accounts = state.accounts.filter(a => !a.isArchived &&
    (settings.tracking?.mode !== 'separate' || a.currencyCode === base))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const row = useRef<HTMLElement>(null);
  const positionKey = settings.tracking?.mode === 'separate' ? 'home.accounts.' + base : 'home.accounts';
  useLayoutEffect(() => {
    const el = row.current!;
    el.scrollLeft = savedOffset(positionKey);
    const save = () => {
      if (!el.clientWidth) return;
      const x = Math.round(Math.max(0, Math.min(el.scrollLeft, el.scrollWidth - el.clientWidth)));
      if (x !== savedOffset(positionKey)) rememberPositions([[positionKey, x]]);
    };
    const reset = onSessionReset(() => { el.scrollLeft = 0; });
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', save);
    return () => {
      save();
      reset();
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', save);
    };
  }, [positionKey]);

  return (
    <section ref={row} aria-label="Account balances" className="flex min-w-0 snap-x gap-2 overflow-x-auto pb-1">
      {accounts.map(a => {
        const Icon = accountIcon(a);
        const count = counts.get(a.id) ?? 0;
        const balance = balances.get(a.id);
        const debt = ACCOUNT_TYPES[a.accountType].liability;
        const amount = balance == null ? "—" : fmt.money(debt ? Math.abs(balance) : balance, a.currencyCode);
        const label = debt ? (balance != null && balance > 0 ? 'In credit' : 'Owed') : 'Balance';
        return (
          <Link key={a.id} to={`/accounts/${a.id}`}
            className="flex [container-type:inline-size] basis-[calc((100%_-_1rem)/_3)] min-w-0 shrink-0 snap-start flex-col gap-1 rounded-2xl border border-line bg-card px-2 py-3 active:opacity-70 sm:px-4">
            <span className="flex items-center justify-between text-xs">
              <Icon aria-hidden className={'size-4 '+(debt ? 'text-warn' : a.accountType === 'savings' ? 'text-good' : 'text-accent')} />
              <span className="muted">{a.currencyCode}</span>
            </span>
            <span className="line-clamp-2 break-words text-sm font-medium" title={a.name}>{a.name}</span>
            <strong className="tnum mt-auto whitespace-nowrap tracking-tight" style={{fontSize:fitSize(amount,'1.25rem')}}>{amount}</strong>
            <span className="muted text-xs">{debt && <span className="block font-semibold text-warn">{label}</span>}{count} {count === 1 ? 'transaction' : 'transactions'}</span>
          </Link>
        );
      })}
      <button type="button" className="flex min-h-24 min-w-32 shrink-0 snap-start flex-col items-center gap-1 rounded-[20px] border border-dashed border-chip-line text-sm font-semibold text-accent"
        onClick={() => openSheet({ kind: 'account' })}>
        <Plus aria-hidden className="size-5" />Add account
      </button>
    </section>
  );
}
