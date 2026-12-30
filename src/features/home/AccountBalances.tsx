import { accountIcon } from '../transactions/EntryPickers';
import type { ActivityItem } from '../transactions/items';
import { useLayoutEffect, useRef, useMemo } from 'react';
import { onSessionReset, rememberPositions, savedOffset } from '@/app/sessionState';
import { Plus } from 'lucide-react';
import { AccountOptions } from './AccountOptions';
import { useTools } from '@/app/deviceTools';
import { addDays } from '@/domain/dates';
import { isCounted } from '@/domain/journal';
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
  const tools = useTools();
  const { today, state } = useLedger();
  const history = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
    const changes = new Map<string, number[]>();
    const indices = new Map(state.entries.filter(isCounted).map((e) => [e.id, days.indexOf(e.date)]));
    for (const line of state.postings) {
      const index = indices.get(line.entryId);
      if (line.ledgerKind !== 'account' || index === undefined || index < 0) continue;
      const values = changes.get(line.ledgerId) ?? Array<number>(14).fill(0);
      values[index] = (values[index] ?? 0) + line.amountMinor;
      changes.set(line.ledgerId, values);
    }
    return changes;
  }, [state, today]);
  const { settings, base, balances, fmt } = useLedger();
  const { openSheet } = useUI();
  const accounts = state.accounts
    .filter((a) => !a.isArchived && (settings.tracking?.mode !== 'separate' || a.currencyCode === base))
    .sort((a, b) => {
      const pos = (id: string) => (tools.order?.includes(id) ? tools.order.indexOf(id) : Infinity);
      return pos(a.id) - pos(b.id) || a.sortOrder - b.sortOrder;
    });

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
    const reset = onSessionReset(() => {
      el.scrollLeft = 0;
    });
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
    <section ref={row} aria-label="Account balances" className="account-strip grid min-w-0 snap-x snap-mandatory grid-flow-col auto-cols-[calc((100%_-_1rem)/_3)] gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
      {accounts.map((a) => {
        const card = tools.cards?.[a.id];
        let total = 0;
        const series = (history.get(a.id) ?? Array<number>(14).fill(0)).map((v) => (total += v));
        const min = Math.min(...series),
          span = Math.max(...series) - min;
        const Icon = accountIcon(a);
        const count = counts.get(a.id) ?? 0;
        const balance = balances.get(a.id);
        const debt = ACCOUNT_TYPES[a.accountType].liability;
        const amount =
          balance == null
            ? '—'
            : fmt.money(debt ? Math.abs(balance) : balance, a.currencyCode, { minDigits: card?.digits });
        const label = debt ? (balance != null && balance > 0 ? 'In credit' : 'Owed') : 'Balance';
        return (
          <AccountOptions key={a.id} account={a} accounts={accounts}>
            <span className="account-heading flex items-center justify-between text-xs">
              {card?.logo ? (
                <img src={card.logo} alt="" className="size-5 rounded" />
              ) : (
                card?.icon || (
                  <Icon
                    aria-hidden
                    style={{ color: card?.color || (debt ? "var(--warn)" : a.accountType === "savings" ? "var(--good)" : "var(--focus)") }}
                    className={
                      'size-4 ' + (debt ? 'text-warn' : a.accountType === 'savings' ? 'text-good' : 'text-accent')
                    }
                  />
                )
              )}
              {tools.primary === a.id && (
                <span aria-label="Primary account" className="text-accent">
                  ★
                </span>
              )}
              <span className="muted">{a.currencyCode}</span>
            </span>
            <span className="line-clamp-2 break-words text-balance text-[13px] font-medium" title={a.name}>
              {a.name}
            </span>
            <strong
              className="tnum mt-auto whitespace-nowrap tracking-tight"
              style={{ fontSize: fitSize(amount, '1.25rem') }}
            >
              {amount}
            </strong>
            <span className="muted text-xs">
              {debt && <span className="block font-semibold text-warn">{label}</span>}
              {count} {count === 1 ? 'transaction' : 'transactions'}
            </span>
            {count > 0 && span > 0 && amount !== '••••' && (
              <svg
                aria-label="Balance trend, last 14 days"
                role="img"
                viewBox="0 0 91 15"
                className="mt-1 h-4 w-full text-accent"
                style={{ color: card?.color || (debt ? "var(--warn)" : a.accountType === "savings" ? "var(--good)" : "var(--focus)") }}
              >
                <polyline strokeLinejoin="round" strokeLinecap="round"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  points={series.map((v, i) => i * 7 + ',' + (span ? 14 - ((v - min) * 13) / span : 8)).join(' ')}
                />
              </svg>
            )}
          </AccountOptions>
        );
      })}
      <button
        type="button"
        className="flex min-h-24 min-w-0 snap-start flex-col items-center justify-center gap-2 rounded-2xl px-1 text-center border border-dashed border-chip-line text-sm font-semibold text-accent"
        onClick={() => openSheet({ kind: 'account' })}
      >
        <Plus aria-hidden className="size-5" />
        Add account
      </button>
    </section>
  );
}
