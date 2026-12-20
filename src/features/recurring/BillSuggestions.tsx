import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useAction } from '@/app/useAction';
import { Card } from '@/components/ui';
import { getDb } from '@/data/db';
import { addBillFromCharges } from '@/data/recurring';
import { updateSettings } from '@/data/repo';
import { billLikeIds, billSuggestions, type BillSuggestion } from '@/domain/billQuestions';

function useBillSuggestions(): BillSuggestion[] {
  const L = useLedger();
  return useMemo(() => billSuggestions(L.state, L.recurring, L.today, L.settings.notBills), [L.state, L.recurring, L.today, L.settings.notBills]);
}

/** One suggestion with its two answers: Add to Bills makes a monthly bill; Not a bill stops asking. */
function BillSuggestionItem({ s, action }: { s: BillSuggestion; action: ReturnType<typeof useAction> }) {
  const L = useLedger();
  const fmt = useFmt();
  const last = s.charges[s.charges.length - 1]!;
  const db = getDb();
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <p className="font-medium">{s.name} looks like a monthly bill. Add it to Bills?</p>
      <p className="muted text-[15px]">Paid {s.charges.length} months in a row, last {fmt.money(s.amountMinor, s.currency)} on {fmt.date(last.date, 'short')}.</p>
      <div className="mt-2 flex gap-2">
        <button type="button" className="btn btn-primary min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => addBillFromCharges(db, s, L.today), `${s.name} added to Bills`)}>Add to Bills</button>
        <button type="button" className="btn min-h-11 flex-1" disabled={action.busy} onClick={() => void action.run(() => updateSettings(db, { notBills: [...(L.settings.notBills ?? []), s.key] }), 'Kept as everyday spending')}>Not a bill</button>
      </div>
    </li>
  );
}

/** Only Bills offers new bill suggestions. Other screens exclude likely bills from spending patterns. */
export function useBillLikeIds() {
  const { recurring } = useLedger();
  const suggestions = useBillSuggestions();
  return useMemo(() => billLikeIds(recurring, suggestions), [recurring, suggestions]);
}

export function BillSuggestionsCard() {
  const list = useBillSuggestions();
  const action = useAction();
  if (!list.length) return null;
  return (
    <Card title="Looks like a bill">
      <p className="muted -mt-1 mb-3 text-[15px]">Paid by hand about once a month. Until you add one, it counts as everyday spending.</p>
      <ul className="divide-y divide-line">{list.map((s) => <BillSuggestionItem key={s.key} s={s} action={action} />)}</ul>
    </Card>
  );
}
