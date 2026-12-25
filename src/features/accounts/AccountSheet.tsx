import type { CurrencyTracking } from '@/domain/types';
import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, Sheet } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { cardMinimum, creditLimitOn, upcomingPayments, withLoanPayment } from '@/domain/debt';
import { isISODate } from '@/domain/dates';
import { accountHasEntries, openingBalanceOf } from '@/domain/journal';
import { formatBasisPoints, parseMoneyInput, parseMoneyMessage, parsePercentToBasisPoints, SUPPORTED_CURRENCIES, toInputString } from '@/domain/money';
import { ACCOUNT_TYPES, RESERVE_SAVINGS_LABEL, type AccountType, type DebtProfile, type InterestMethod, type PaymentFrequency } from '@/domain/types';
import { ValidationError, type AccountInput } from '@/domain/validation';

const TYPE_GROUPS: [string, AccountType[]][] = [
  ['Cash & bank', ['checking', 'savings', 'cash']],
  ['Credit cards', ['credit_card']],
  ['Loans & debts', ['personal_loan', 'student_loan', 'auto_loan', 'installment_loan', 'other_debt']],
  ['Investments & assets', ['investment', 'other_asset']],
];

export function AccountSheet({ setup, id, presetType, onClose, onSaved }: { setup?: CurrencyTracking; id?: string; presetType?: AccountType; onClose: () => void; onSaved?: (id: string) => void }) {
  const L = useLedger();
  const { toast, openSheet } = useUI();
  const existing = id ? L.accountsById.get(id) : undefined;
  const hasEntries = !!existing && accountHasEntries(existing.id, L.state);
  const opening0 = existing ? openingBalanceOf(existing.id, L.state) : 0;
  const cur0 = existing?.currencyCode ?? setup?.active ?? L.base;
  const d0: DebtProfile = existing?.debt ?? {};
  const liability0 = existing ? ACCOUNT_TYPES[existing.accountType].liability : false;
  const money0 = (m: number | null | undefined) => (m != null ? toInputString(m, cur0) : '');
  const [f, setF] = useState({
    reserve: existing?.savingsTier === 'reserve',
    name: existing?.name ?? '',
    accountType: (existing?.accountType ?? presetType ?? 'checking') as AccountType,
    currencyCode: cur0,
    institution: existing?.institutionLabel ?? '',
    openingDate: existing?.openingDate ?? L.today,
    opening: existing ? toInputString(Math.abs(opening0), cur0) : '',
    // Assets: overdrawn. Cards: in credit (the issuer owes you).
    openingNegative: !!existing && (liability0 ? opening0 > 0 : opening0 < 0),
    last4: d0.last4 ?? '',
    limit: money0(existing ? creditLimitOn(existing, L.today) : null),
    limitDate: L.today,
    apr: d0.aprBp != null ? String(d0.aprBp / 100) : '',
    minPay: money0(d0.minimumPaymentMinor),
    // The next payment not covered yet: one already paid early keeps the amount it was paid at.
    payFrom: (existing?.debt?.nextPaymentDate && upcomingPayments({ ...L.state, accounts: [existing] }, L.today, 0, 366).find((p) => p.dueDate >= L.today)?.dueDate) || L.today,
    minRate: d0.minimumRateBp != null ? String(d0.minimumRateBp / 100) : '',
    dueDay: d0.paymentDueDay ? String(d0.paymentDueDay) : '',
    closeDay: d0.statementCloseDay ? String(d0.statementCloseDay) : '',
    original: money0(d0.originalAmountMinor),
    frequency: (d0.paymentFrequency ?? 'monthly') as PaymentFrequency,
    nextPayment: d0.nextPaymentDate ?? '',
    startDate: d0.startDate ?? '',
    endDate: d0.expectedEndDate ?? '',
    method: (d0.interestMethod ?? 'unknown') as InterestMethod,
    notes: d0.notes ?? '',
    stBalance: '', stMin: '', stDue: '', stClose: '',
  });
  const dirty = useDirty(f);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = (k: keyof typeof f, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  const meta = ACCOUNT_TYPES[f.accountType];
  const isCard = f.accountType === 'credit_card';
  const isLoan = meta.liability && !isCard;

  const typedPay = parseMoneyInput(f.minPay, f.currencyCode, L.settings.locale);
  const payChanged = isLoan && !!d0.minimumPaymentMinor && !!d0.nextPaymentDate && typedPay.ok && typedPay.minor > 0 && typedPay.minor !== d0.minimumPaymentMinor;

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    const e: Record<string, string> = {};
    const money = (field: string, text: string, optional = true): number | null => {
      if (optional && !text.trim()) return null;
      const r = parseMoneyInput(text, f.currencyCode, L.settings.locale);
      if (!r.ok) { e[field] = parseMoneyMessage(r.error, f.currencyCode); return null; }
      return r.minor;
    };
    const opening = money('opening', f.opening) ?? 0;
    const signedOpening = meta.liability ? (isCard && f.openingNegative ? opening : -opening) : f.openingNegative ? -opening : opening;
    let aprBp: number | null = null;
    if (f.apr.trim()) {
      aprBp = parsePercentToBasisPoints(f.apr);
      if (aprBp === null) e.apr = 'Enter a percentage like 24.99.';
    }
    let minimumRateBp: number | null = null;
    if (isCard && f.minRate.trim()) {
      minimumRateBp = parsePercentToBasisPoints(f.minRate);
      if (!minimumRateBp || minimumRateBp > 10_000) e.minRate = 'Enter a percentage like 5.';
    }
    const day = (field: string, v: string) => {
      if (!v.trim()) return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 31) { e[field] = 'Choose a day from 1 to 31.'; return null; }
      return n;
    };
    const limit = money('limit', f.limit);
    let creditLimits = existing?.debt?.creditLimits ?? [];
    if (isCard && limit !== null) {
      const current = existing ? creditLimitOn(existing, L.today) : null;
      if (current !== limit) {
        if (!isISODate(f.limitDate)) e.limit = 'Choose when this limit started.';
        creditLimits = [...creditLimits.filter((l) => l.effectiveDate !== f.limitDate), { effectiveDate: existing ? f.limitDate : f.openingDate, limitMinor: limit }].sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
      }
    }
    if (payChanged && !isISODate(f.payFrom)) e.payFrom = 'Choose when this payment started.';
    const debt: DebtProfile | null = meta.liability ? {
      last4: isCard ? f.last4.trim() || null : null,
      creditLimits: isCard ? creditLimits : [],
      aprBp,
      minimumPaymentMinor: money('minPay', f.minPay),
      ...(isLoan && existing ? { paymentAmounts: withLoanPayment(d0, money('minPay', f.minPay), f.payFrom) } : {}),
      minimumRateBp,
      paymentDueDay: isCard ? day('dueDay', f.dueDay) : null,
      statementCloseDay: isCard ? day('closeDay', f.closeDay) : null,
      originalAmountMinor: isLoan ? money('original', f.original) : null,
      paymentFrequency: isLoan ? f.frequency : null,
      nextPaymentDate: isLoan && f.nextPayment ? f.nextPayment : null,
      startDate: isLoan && f.startDate ? f.startDate : null,
      expectedEndDate: isLoan && f.endDate ? f.endDate : null,
      interestMethod: f.method,
      notes: f.notes.trim() || null,
    } : null;
    const stBalance = isCard && !existing ? money('stBalance', f.stBalance) : null;
    const stMin = isCard && !existing ? money('stMin', f.stMin) : null;
    const wantsStatement = stBalance !== null || stMin !== null || !!f.stDue;
    if (wantsStatement && stBalance !== null && stMin === null && !f.stMin.trim() && cardMinimum({ minimumPaymentMinor: money('minPay', f.minPay), minimumRateBp }, stBalance) === null) {
      e.stMin = 'Enter the minimum from the statement (0 if there isn’t one).';
    }
    if (wantsStatement && (stBalance === null || !f.stDue)) e.stDue = 'A statement needs its balance and payment due date.';
    const input: AccountInput = { name: f.name, savingsTier: f.reserve ? 'reserve' : null, accountType: f.accountType, currencyCode: f.currencyCode, openingBalanceMinor: signedOpening, openingDate: f.openingDate, institutionLabel: f.institution, debt };
    try {
      if (Object.keys(e).length) throw new ValidationError({});
      const db = getDb();
      let savedId: string | undefined;
      await db.transaction('rw', db.tables, async () => {
        let accId = existing?.id;
        if (existing) await repo.updateAccount(db, existing.id, input);
        else accId = await repo.createAccount(db, input);
        savedId = accId;
        if (accId && wantsStatement && stBalance !== null) {
          await repo.saveStatement(db, { accountId: accId, statementDate: f.stClose || f.openingDate, statementBalanceMinor: stBalance, minimumPaymentMinor: stMin ?? cardMinimum(input.debt, stBalance) ?? 0, dueDate: f.stDue });
        }
        if (!existing && !L.settings.onboarded) {
          await repo.updateSettings(db, { onboarded: true, ...(setup && { tracking: setup, baseCurrency: setup.active }) });
        }
      });
      toast(existing ? 'Account updated' : 'Account added');
      if (savedId) onSaved?.(savedId);
      onClose();
    } catch (err) {
      if (err instanceof ValidationError) {
        const map: Record<string, string> = { openingBalanceMinor: 'opening', creditLimit: 'limit', minimumPayment: 'minPay', minimumRate: 'minRate', originalAmount: 'original', nextPaymentDate: 'nextPayment', statementDate: 'stClose', dueDate: 'stDue', statementBalanceMinor: 'stBalance', minimumPaymentMinor: 'stMin', institutionLabel: 'institution' };
        for (const [k, v] of Object.entries(err.fields)) e[map[k] ?? k] = e[map[k] ?? k] ?? v;
        setErrors({ ...e });
      } else setErrors({ form: err instanceof Error ? err.message : 'Couldn’t save the account.' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const txt = (k: keyof typeof f, label: string, opts: { hint?: string; type?: string; inputMode?: 'numeric' | 'decimal'; max?: number } = {}) => (
    <Field label={label} error={errors[k as string]} hint={opts.hint} htmlFor={`acc-${k}`}>
      <input id={`acc-${k}`} className="input" type={opts.type ?? 'text'} inputMode={opts.inputMode} maxLength={opts.max} value={f[k] as string} onChange={(ev) => set(k, ev.target.value)} aria-invalid={!!errors[k as string]} autoComplete="off" />
    </Field>
  );

  // A day of the month from iOS's wheel, not the keyboard: nothing to mistype.
  const daySelect = (k: 'closeDay' | 'dueDay', label: string) => (
    <Field label={label} error={errors[k]} htmlFor={`acc-${k}`} hint={Number(f[k]) >= 29 ? 'In shorter months this is the last day.' : undefined}>
      <select id={`acc-${k}`} className="input" value={f[k]} onChange={(ev) => set(k, ev.target.value)} aria-invalid={!!errors[k]}>
        <option value="">Not set</option>
        {Array.from({ length: 31 }, (_, i) => <option key={i} value={String(i + 1)}>{ordinal(i + 1)}</option>)}
      </select>
    </Field>
  );

  return (
    <Sheet open dirty={dirty} busy={busy} onClose={onClose} title={existing ? 'Edit account' : 'New account'}
      footer={<button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : existing ? 'Save changes' : 'Add account'}</button>}>
      <form className="flex flex-col gap-4" onSubmit={(ev) => { ev.preventDefault(); void save(); }} noValidate>
        <Field label="Type" htmlFor="acc-type" error={errors.accountType}>
          <select id="acc-type" className="input" value={f.reserve ? 'reserve_savings' : f.accountType}
            onChange={(ev) => {
              const reserve = ev.target.value === 'reserve_savings';
              const accountType = reserve ? 'savings' : ev.target.value as AccountType;
              setF(p => ({ ...p, reserve, accountType, openingNegative: accountType === p.accountType ? p.openingNegative : false }));
            }}>
            {TYPE_GROUPS.map(([g, types]) => <optgroup key={g} label={g}>{types.map(t => {
              const disabled = hasEntries && !!existing && ACCOUNT_TYPES[t].liability !== liability0;
              const option = <option key={t} value={t} disabled={disabled}>{ACCOUNT_TYPES[t].label}</option>;
              return t === 'savings' ? [option, <option key="reserve" value="reserve_savings" disabled={disabled}>{RESERVE_SAVINGS_LABEL}</option>] : option;
            })}</optgroup>)}
          </select>
        </Field>
        {txt('name', isCard ? 'Card name' : isLoan ? 'Loan name' : 'Account name', { max: 60 })}
        {txt('institution', isCard ? 'Bank or issuer (optional)' : isLoan ? 'Lender (optional)' : 'Bank or institution (optional)', { max: 60 })}
        {!setup && L.settings.tracking?.mode !== 'single' && (<Field label="Currency" htmlFor="acc-cur" error={errors.currencyCode} hint={hasEntries ? 'The currency can’t change once an account has entries.' : undefined}>
          <select id="acc-cur" className="input" value={f.currencyCode} disabled={hasEntries} onChange={(ev) => set('currencyCode', ev.target.value)}>
            {(L.settings.tracking?.currencies ?? SUPPORTED_CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>)}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <MoneyField label={meta.liability ? (isLoan ? 'Current outstanding principal' : 'Current outstanding balance') : 'Opening balance'} value={f.opening} onChange={(v) => set('opening', v)} currency={f.currencyCode} error={errors.opening}
            hint={isCard && f.openingNegative ? 'What the bank owes you on the date below.' : meta.liability ? 'What you owe on the date below.' : 'What the account held on the date below.'} />
          {txt('openingDate', 'As of', { type: 'date', hint: 'Entries before this date belong in the opening balance.' })}
        </div>
        {!meta.liability && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.openingNegative} onChange={(ev) => set('openingNegative', ev.target.checked)} className="size-5" />The opening balance was overdrawn (negative)</label>
        )}
        {isCard && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.openingNegative} onChange={(ev) => set('openingNegative', ev.target.checked)} className="size-5" />The card was in credit (you overpaid, so the bank owes you)</label>
        )}

        {isCard && (
          <fieldset className="flex flex-col gap-4 rounded-2xl border border-line p-3">
            <legend className="px-1 text-sm font-semibold">Card details</legend>
            {txt('last4', 'Last four digits (optional)', { inputMode: 'numeric', max: 4, hint: 'Never enter the full card number, CVV or PIN. PocketLedger doesn’t accept them.' })}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MoneyField label="Credit limit" value={f.limit} onChange={(v) => set('limit', v)} currency={f.currencyCode} error={errors.limit} />
              {existing && txt('limitDate', 'Limit changed on', { type: 'date', hint: 'Keeps past utilization accurate.' })}
              {txt('apr', 'APR % (optional)', { inputMode: 'decimal', hint: d0.aprBp != null ? `Now ${formatBasisPoints(d0.aprBp, L.settings.locale)}` : undefined })}
              <MoneyField label="Usual minimum payment (optional)" value={f.minPay} onChange={(v) => set('minPay', v)} currency={f.currencyCode} error={errors.minPay} />
              {txt('minRate', 'Or % of the balance, if larger (optional)', { inputMode: 'decimal', hint: 'From your card terms, such as 5. The minimum then falls as you pay down.' })}
              {daySelect('closeDay', 'Billing cycle closes on the')}
              {daySelect('dueDay', 'Payment due on the')}
            </div>
          </fieldset>
        )}
        {isCard && !existing && (
          <fieldset className="flex flex-col gap-4 rounded-2xl border border-line p-3">
            <legend className="px-1 text-sm font-semibold">Latest statement (optional)</legend>
            <p className="muted -mt-2 text-[13px]">The statement balance is what you owed when the cycle closed. It’s tracked separately from the current balance.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MoneyField label="Statement balance" value={f.stBalance} onChange={(v) => set('stBalance', v)} currency={f.currencyCode} error={errors.stBalance} />
              <MoneyField label="Minimum payment due" value={f.stMin} onChange={(v) => set('stMin', v)} currency={f.currencyCode} error={errors.stMin} />
              {txt('stClose', 'Statement closing date', { type: 'date' })}
              {txt('stDue', 'Payment due date', { type: 'date' })}
            </div>
          </fieldset>
        )}
        {isLoan && (
          <fieldset className="flex flex-col gap-4 rounded-2xl border border-line p-3">
            <legend className="px-1 text-sm font-semibold">Loan details</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <MoneyField label="Original loan amount (optional)" value={f.original} onChange={(v) => set('original', v)} currency={f.currencyCode} error={errors.original} />
              {txt('apr', 'APR % (optional)', { inputMode: 'decimal' })}
              <MoneyField label="Minimum payment" value={f.minPay} onChange={(v) => set('minPay', v)} currency={f.currencyCode} error={errors.minPay} />
              {payChanged && txt('payFrom', 'New payment starts', { type: 'date', hint: 'Payments due before this keep the old amount. If the old amount was a mistake, choose the date the schedule starts.' })}
              <Field label="Payment frequency" htmlFor="acc-freq">
                <select id="acc-freq" className="input" value={f.frequency} onChange={(ev) => set('frequency', ev.target.value)}>
                  {(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as PaymentFrequency[]).map((x) => <option key={x} value={x}>{x[0]?.toUpperCase() + x.slice(1)}</option>)}
                </select>
              </Field>
              {txt('nextPayment', existing ? 'Schedule starts' : 'Next payment date', { type: 'date', hint: existing ? 'The payment date you set up the loan with. Each payment you record moves the next due date on, so this date stays put.' : 'Each payment you record moves the next due date on from here.' })}
              {txt('startDate', 'Loan start date (optional)', { type: 'date' })}
              {txt('endDate', 'Expected end date (optional)', { type: 'date' })}
              <Field label="Interest calculation" htmlFor="acc-method" hint="Used only to label estimates. Lenders differ.">
                <select id="acc-method" className="input" value={f.method} onChange={(ev) => set('method', ev.target.value)}>
                  <option value="unknown">Not sure (estimates are labelled)</option>
                  <option value="monthly_apr">Monthly (APR ÷ 12)</option>
                  <option value="daily_apr">Daily (APR ÷ 365)</option>
                </select>
              </Field>
            </div>
          </fieldset>
        )}
        {meta.liability && txt('notes', 'Notes (optional)', { max: 500 })}
        {errors.form && <p role="alert" className="rounded-xl bg-bad-t px-3 py-2 text-sm text-bad">{errors.form}</p>}
        {existing && meta.liability && isCard && (
          <button type="button" className="btn" onClick={() => openSheet({ kind: 'statement', accountId: existing.id })}>Add a statement</button>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}

const ORDINAL = new Intl.PluralRules('en', { type: 'ordinal' });
const SUFFIX: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
const ordinal = (n: number) => `${n}${SUFFIX[ORDINAL.select(n)] ?? 'th'}`;
