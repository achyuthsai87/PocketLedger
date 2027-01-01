import { useMemo } from 'react';
import { useLedger } from '@/app/ledger';
import { ACCOUNT_TYPES, type Account } from '@/domain/types';
import { cardSnapshot, statementProgress, statementsFor, upcomingPayments } from '@/domain/debt';
import type { EntryMode } from './entryForm';

export function useEntryPayment(mode: EntryMode, toAcc: Account | undefined, displayDate: string, editId?: string) {
  const { state, settings, today, balances } = useLedger();
  // Card payment helpers: what is owed, and what the latest statement still needs.
  const cardHelp = useMemo(() => {
    if (mode !== 'transfer' || !toAcc || toAcc.accountType !== 'credit_card') return null;
    const bal = balances.get(toAcc.id) ?? 0;
    const snap = cardSnapshot(toAcc, bal, today);
    const sts = statementsFor(toAcc.id, state.statements);
    const progress = sts.map((s) => statementProgress(s, state, today, settings.reminderLeadDays));
    return { snap, progress };
  }, [mode, toAcc, balances, today, state, settings.reminderLeadDays]);
  // A card payment pays the latest bill closed on or before its date, as the issuer applies it.
  const payingBill = cardHelp?.progress.find((p) => !!displayDate && p.statement.statementDate <= displayDate);

  // What the loan's next payment still needs, to ask what anything above it is for.
  const loanDue = useMemo(() => {
    if (editId || mode !== 'transfer' || !toAcc || !ACCOUNT_TYPES[toAcc.accountType].liability || toAcc.accountType === 'credit_card' || !toAcc.debt?.nextPaymentDate) return null;
    const next = upcomingPayments({ ...state, accounts: [toAcc] }, today, settings.reminderLeadDays, 366)[0];
    return next?.amountMinor ? { amountMinor: next.amountMinor, dueDate: next.dueDate } : null;
  }, [editId, mode, toAcc, today, state, settings.reminderLeadDays]);
  return { cardHelp, payingBill, loanDue };
}
