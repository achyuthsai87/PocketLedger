import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { accountDeleteImpact } from '@/domain/ledger';
import { ACCOUNT_TYPES, type Account } from '@/domain/types';

/** Archive and delete for an account, shared by its page and the long-press menu on the Accounts list. */
export function useAccountActions() {
  const L = useLedger();
  const fmt = useFmt();
  const { confirm, toast } = useUI();

  const archive = async (acc: Account) => {
    const bal = L.balances.get(acc.id) ?? 0;
    if (!acc.isArchived && bal !== 0 && !(await confirm({ title: 'Archive with a balance?', message: `${acc.name} still shows ${fmt.money(Math.abs(bal), acc.currencyCode)}. Archived accounts stay in your totals and history but disappear from new entries.`, confirmLabel: 'Archive' }))) return;
    await repo.setAccountArchived(getDb(), acc.id, !acc.isArchived);
    toast(acc.isArchived ? 'Account restored' : 'Account archived');
  };

  /** Resolves true once the account is gone. With entries, it warns what goes and what else changes first. */
  const remove = async (acc: Account): Promise<boolean> => {
    const rules = L.recurring.filter((r) => r.accountId === acc.id || r.toAccountId === acc.id);
    if (rules.length) {
      toast(`Can’t delete: ${rules.length === 1 ? 'a recurring rule uses' : `${rules.length} recurring rules use`} this account (${rules.slice(0, 3).map((r) => `“${r.name}”`).join(', ')}). Edit or delete ${rules.length === 1 ? 'it' : 'them'} under Bills & recurring first.`, { tone: 'error' });
      return false;
    }
    const impact = accountDeleteImpact(acc.id, L.fullState);
    const withEntries = impact.entries > 0;
    const ok = withEntries
      ? await confirm({
        title: `Delete ${acc.name} and its entries?`,
        message: deleteWarning(acc, impact, L.accountsById, fmt),
        confirmLabel: 'Delete for good',
        danger: true,
        requireText: 'DELETE',
      })
      : await confirm({ title: 'Delete this account?', message: 'It has no entries other than its opening balance, so nothing else changes.', confirmLabel: 'Delete', danger: true });
    if (!ok) return false;
    try {
      await repo.deleteAccount(getDb(), acc.id, { withEntries });
      toast(`${acc.name} deleted`);
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t delete the account.', { tone: 'error' });
      return false;
    }
  };

  return { archive, remove };
}

/** The warning before a delete that takes entries with it: how many, and every other balance that moves. */
export function deleteWarning(acc: Account, impact: ReturnType<typeof accountDeleteImpact>, accounts: Map<string, Account>, fmt: ReturnType<typeof useFmt>): string {
  const n = impact.entries;
  const parts = [`${n} ${n === 1 ? 'entry' : 'entries'} in ${acc.name}${impact.inTrash ? ` (${impact.inTrash} already in Recently deleted)` : ''} will be deleted for good. ${n === 1 ? 'It doesn’t' : 'They don’t'} go to Recently deleted and can’t be undone.`];
  if (impact.others.length) {
    const lines = impact.others.map((o) => {
      const other = accounts.get(o.accountId);
      const name = other?.name ?? 'Another account';
      const liability = other ? ACCOUNT_TYPES[other.accountType].liability : false;
      // For a card or loan, the balance going down means more is owed.
      const change = liability ? -o.balanceChangeMinor : o.balanceChangeMinor;
      return `${name}: ${liability ? 'owed' : 'balance'} ${change > 0 ? 'goes up' : 'goes down'} by ${fmt.money(Math.abs(change), o.currency)}`;
    });
    parts.push(`Transfers with other accounts go too, so: ${lines.join('; ')}.`);
  }
  parts.push('Past reports and totals change. To keep your history, archive it instead.');
  return parts.join(' ');
}
