import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useAction } from '@/app/useAction';
import { Card } from '@/components/ui';
import { getDb } from '@/data/db';
import { addBillFromCharges, linkOccurrence, rejectMatch } from '@/data/recurring';
import { updateSettings } from '@/data/repo';
import { billMatches, billSuggestions } from '@/domain/billQuestions';

/**
 * Questions the app asks instead of guessing: is a payment you recorded one of your bills, and should a
 * payment you make by hand each month become one. Until you answer, both are counted (the safe side).
 */
export function CheckTheseCard() {
  const L = useLedger();
  const fmt = useFmt();
  const action = useAction();
  const matches = useMemo(() => billMatches(L.state, L.recurring, L.today), [L.state, L.recurring, L.today]);
  const suggestions = useMemo(() => billSuggestions(L.state, L.recurring, L.today, L.settings.notBills), [L.state, L.recurring, L.today, L.settings.notBills]);
  if (!matches.length && !suggestions.length) return null;
  // At most three questions at once, bill matches first; the rest come as these are answered.
  const db = getDb();
  const currencyOf = (accountId: string) => L.state.accounts.find((a) => a.id === accountId)?.currencyCode ?? L.base;

  return (
    <Card title="Check these">
      <ul className="divide-y divide-line">
        {matches.slice(0, 3).map((m) => {
          const money = fmt.money(m.amountMinor, currencyOf(m.rule.accountId));
          const what = m.entry.merchant || m.entry.description || 'payment';
          return (
            <li key={`m-${m.rule.id}-${m.entry.id}`} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">Is this {m.entry.status === 'pending' ? 'pending ' : ''}{money} {what === m.rule.name ? 'payment' : `“${what}”`} your {m.rule.name}?</p>
              <p className="muted text-[15px]">Recorded {fmt.date(m.entry.date, 'short')} · {m.rule.name} due {fmt.date(m.date, 'short')}. Until you answer, both are held back.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn btn-primary min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => linkOccurrence(db, m.rule.id, m.date, m.entry.id), `Linked to ${m.rule.name}`)}>Yes, it’s {m.rule.name}</button>
                <button type="button" className="btn min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => rejectMatch(db, m.rule.id, m.entry.id), 'Kept as two payments')}>No, different</button>
              </div>
            </li>
          );
        })}
        {suggestions.slice(0, Math.max(0, 3 - Math.min(matches.length, 3))).map((s) => {
          const last = s.charges[s.charges.length - 1]!;
          return (
            <li key={`s-${s.key}`} className="py-3 first:pt-0 last:pb-0">
              <p className="font-medium">{s.name} looks like a monthly bill. Add it to Bills?</p>
              <p className="muted text-[15px]">Paid {s.charges.length} months in a row, last {fmt.money(s.amountMinor, s.currency)} on {fmt.date(last.date, 'short')}.</p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn btn-primary min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => addBillFromCharges(db, s, L.today), `${s.name} added to Bills`)}>Add to Bills</button>
                <button type="button" className="btn min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => updateSettings(db, { notBills: [...(L.settings.notBills ?? []), s.key] }), 'Kept as everyday spending')}>Not a bill</button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
