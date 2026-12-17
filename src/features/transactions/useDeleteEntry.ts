import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import type { JournalEntry } from '@/domain/types';

export function useDeleteEntry() {
  const { toast, confirm } = useUI();
  return async (entry: JournalEntry, onDeleted?: () => void) => {
    const ok = await confirm({ title: 'Delete this entry?', message: entry.kind === 'transfer' ? 'The whole transfer is removed at once, from both accounts. You can undo or restore it from Recently deleted.' : 'It will be removed from balances and reports. You can undo or restore it from Recently deleted.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    try {
      const ids = await repo.deleteEntry(getDb(), entry.id);
      onDeleted?.();
      toast('Entry deleted', { action: { label: 'Undo', run: () => repo.restoreEntries(getDb(), ids) } });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t delete that entry.', { tone: 'error' });
    }
  };
}
