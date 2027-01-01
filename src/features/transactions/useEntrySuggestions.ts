import { useMemo } from 'react';
import type { DeviceTools } from '@/app/deviceTools';
import { accountLine, linesByEntry } from '@/domain/journal';
import { nameSuggestions } from '@/domain/merchants';
import { tagUsage } from '@/domain/tags';
import type { Account, JournalEntry, LedgerState } from '@/domain/types';

export function useEntrySuggestions(state: LedgerState, merchant: string, active: Account[], rules: DeviceTools['rules']) {
  const merchants = useMemo(() => nameSuggestions(state, 'merchant'), [state]);
  const payers = useMemo(() => nameSuggestions(state, 'payer'), [state]);
  const suggestions = useMemo(() => tagUsage(state.entries).filter(t => t.count).map(t => t.name), [state.entries]);
  // Preserve first-in-ledger ordering on ties. Typing a merchant should
  // require only a lookup, not a filter and sort of the entire history.
  const latest = useMemo(() => {
    const byMerchant = new Map<string, JournalEntry>();
    for (const entry of state.entries) {
      if (entry.deletedAt || entry.status !== 'posted' || entry.kind !== 'expense') continue;
      const key = entry.merchant?.trim().toLowerCase();
      if (key && entry.date > (byMerchant.get(key)?.date ?? '')) byMerchant.set(key, entry);
    }
    return byMerchant;
  }, [state.entries]);
  const key = merchant.trim().toLowerCase();
  const rule = rules?.find(r => r.merchant.toLowerCase() === key);
  const recent = !rule && latest.get(key);
  const usualAccount = rule?.account ?? (recent && accountLine(linesByEntry(state.postings).get(recent.id) ?? [])?.ledgerId);
  const preferred = active.find(a => a.id === usualAccount && !a.isArchived);
  const preferredCategory = state.categories.find(c => c.id === rule?.category && !c.isArchived && c.type === 'expense');
  return { merchants, payers, suggestions, preferred, preferredCategory, rule };
}
