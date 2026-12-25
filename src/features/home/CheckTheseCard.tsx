import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useAction } from '@/app/useAction';
import { Card } from '@/components/ui';
import { getDb } from '@/data/db';
import { linkOccurrence, rejectMatch } from '@/data/recurring';
import { shownName } from '@/domain/merchants';
import { billMatches } from '@/domain/billQuestions';

/** Match recorded payments that may already cover scheduled bills. */
export function CheckTheseCard() {
  const L = useLedger();
  const fmt = useFmt();
  const action = useAction();
  const matches = useMemo(() => billMatches(L.state, L.recurring, L.today), [L.state, L.recurring, L.today]);
  if (!matches.length) return null;
  const db = getDb();
  const currencyOf = (accountId: string) => L.state.accounts.find((a) => a.id === accountId)?.currencyCode ?? L.base;

  return (
    <Card title="Check bill payments">
      <ul className="divide-y divide-line">
        {matches.slice(0, 3).map((m) => {
          const money = fmt.money(m.amountMinor, currencyOf(m.rule.accountId));
          const what = shownName(m.entry) || 'payment';
          return (
            <li key={`m-${m.rule.id}-${m.entry.id}`} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">Is this {m.entry.status === 'pending' ? 'pending ' : ''}{money} {what === m.rule.name ? (m.rule.kind === 'income' ? 'deposit' : 'payment') : `“${what}”`} your {m.rule.name}?</p>
              <p className="muted text-[15px]">Recorded {fmt.date(m.entry.date, 'short')} · {m.rule.name} due {fmt.date(m.date, 'short')}. Until you answer, both are held back.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn btn-primary min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => linkOccurrence(db, m.rule.id, m.date, m.entry.id), `Linked to ${m.rule.name}`)}>Yes, it’s {m.rule.name}</button>
                <button type="button" className="btn min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => rejectMatch(db, m.rule.id, m.entry.id), 'Kept as two payments')}>No, different</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
