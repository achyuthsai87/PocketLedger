import { useNavigate } from 'react-router';
import { useMemo } from 'react';
import { useFmt, useLedger } from './ledger';
import { useUI } from './ui';
import { openingReminders, type OpeningReminder, type ReminderTone } from '@/domain/reminders';
import { toInputString } from '@/domain/money';

export const TONE_WORD: Record<ReminderTone, string> = { overdue: 'Overdue', today: 'Due today', soon: 'Due soon', review: 'Check payment' };

export function useReminders(): OpeningReminder[] {
  const L = useLedger();
  return useMemo(() => openingReminders({ state: L.state, recurring: L.recurring, today: L.today, leadDays: L.settings.reminderLeadDays }),
    [L.state, L.recurring, L.today, L.settings.reminderLeadDays]);
}

/** "Due today", "2 days overdue", "in 3 days", with the estimate caveat where it applies. */
export function whenText(r: OpeningReminder): string {
  if (r.tone === 'review') return 'Estimated due date passed · check your statement';
  const when = r.tone === 'overdue' ? `${-r.daysUntil} ${-r.daysUntil === 1 ? 'day' : 'days'} overdue` : r.tone === 'today' ? 'Due today' : r.daysUntil === 1 ? 'Due tomorrow' : `Due in ${r.daysUntil} days`;
  return r.estimated ? `${when} · estimated from the usual due day` : when;
}

/**
 * The one action that resolves a reminder. Card and loan payments open a transfer to that account, prefilled but
 * not saved; bills go to Bills & recurring, where confirming one is a deliberate tap. Nothing is ever recorded here.
 */
export function useReminderAction() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const navigate = useNavigate();
  return (r: OpeningReminder): { label: string; run: () => void } => {
    if (r.source.kind === 'bill') return { label: 'Review bill', run: () => void navigate('/recurring') };
    const accountId = r.source.accountId;
    if (r.source.kind === 'review') return { label: 'Check statement', run: () => void navigate(`/accounts/${accountId}`) };
    const statementId = r.source.statementId;
    const amount = r.amountMinor ? toInputString(r.amountMinor, r.currency) : undefined;
    const hasFrom = L.state.accounts.some((a) => !a.isArchived && a.id !== accountId && (a.accountType === 'checking' || a.accountType === 'savings' || a.accountType === 'cash'));
    if (!hasFrom) return { label: 'Open account', run: () => void navigate(`/accounts/${accountId}`) };
    return {
      label: r.amountMinor ? `Record ${fmt.money(r.amountMinor, r.currency)} payment` : 'Record payment',
      run: () => openSheet({ kind: 'entry', init: { mode: 'transfer', toAccountId: accountId, statementId, amount } }),
    };
  };
}
