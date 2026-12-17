import { useCallback } from 'react';
import { useLedger } from '@/app/ledger';
import { useSync } from '@/app/sync';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import type { BackupFile } from '@/data/backup';
import { restoreWithSafetyCopy } from '@/data/safety';
import { holdAfterRestore } from '@/data/sync';

/**
 * The one way a validated backup replaces this device's data:
 *  1. you confirm (typing REPLACE), seeing what is replaced by what;
 *  2. if daily Drive backups are on, a fresh Drive backup is made first;
 *  3. a safety copy of the current data is kept on this device (undo);
 *  4. the restore runs in one transaction (all or nothing);
 *  5. sheet sync pauses until you decide what the sheet should get.
 */
export function useRestore() {
  const L = useLedger();
  const s = useSync();
  const { confirm, toast } = useUI();
  return useCallback(async (backup: BackupFile, counts: Record<string, number>, reason: string): Promise<boolean> => {
    const ok = await confirm({
      title: 'Replace everything on this device?',
      message: `This replaces all ${L.fullState.accounts.length} accounts and ${L.fullState.entries.filter((e) => e.kind !== 'opening').length} transactions here with the backup’s ${counts.accounts ?? 0} accounts and ${counts.transactions ?? 0} transactions. Nothing is merged. A safety copy of the current data is kept on this device so you can undo this.`,
      confirmLabel: 'Replace', danger: true, requireText: 'REPLACE',
    });
    if (!ok) return false;
    if (s.backupStatus !== 'off' && s.online) {
      try {
        await s.backupNow();
      } catch {
        const go = await confirm({ title: 'Couldn’t back up to Drive first', message: 'The safety copy on this device will still be made. Restore anyway?', confirmLabel: 'Restore anyway' });
        if (!go) return false;
      }
    }
    try {
      await restoreWithSafetyCopy(getDb(), backup, reason);
      await holdAfterRestore(getDb());
      toast('Backup restored. You can undo it in Backup & sync.');
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The restore failed. Nothing was changed.', { tone: 'error' });
      return false;
    }
  }, [L.fullState, s, confirm, toast]);
}
