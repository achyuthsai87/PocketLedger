import { useLayoutEffect, useRef } from 'react';
import { onSessionReset, rememberPositions, savedOffset } from '@/app/sessionState';
import { Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { ACCOUNT_TYPES } from '@/domain/types';
import { accountIcon } from '../transactions/EntryPickers';

export function AccountBalances() {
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
    <section ref={row} aria-label="Account balances" className="flex min-w-0 snap-x gap-3 overflow-x-auto pb-1">
      {accounts.map(a => {
        const balance = balances.get(a.id);
        const debt = ACCOUNT_TYPES[a.accountType].liability;
        const Icon = accountIcon(a);
        const label = debt ? (balance != null && balance > 0 ? 'In credit' : 'Owed') : 'Balance';
        return (
          <Link key={a.id} to={`/accounts/${a.id}`}
            className="flex min-w-[45%] shrink-0 snap-start flex-col justify-between gap-2 rounded-[20px] border border-line bg-card p-3.5 active:opacity-70 sm:min-w-44">
            <span className="flex items-center justify-between gap-2">
              <span className="max-w-44 truncate text-[15px] font-semibold">{a.name}</span>
              <Icon aria-hidden className={debt ? 'size-5 text-warn' : 'size-5 text-accent'} />
            </span>
            <span>
              <strong className="tnum block whitespace-nowrap text-[21px] tracking-tight">
                {balance == null ? '—' : fmt.money(debt ? Math.abs(balance) : balance, a.currencyCode)}
              </strong>
              <span className="muted text-[13px]">{label} · {a.currencyCode}</span>
            </span>
          </Link>
        );
      })}
      <button type="button" className="flex min-h-24 min-w-32 shrink-0 snap-start flex-col items-center justify-center gap-1 rounded-[20px] border border-dashed border-chip-line text-sm font-semibold text-accent"
        onClick={() => openSheet({ kind: 'account' })}>
        <Plus aria-hidden className="size-5" />Add account
      </button>
    </section>
  );
}
