import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, ProgressBar, Sheet, Switch } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import { addContribution, deleteContribution, deleteGoal, saveGoal, setGoalArchived } from '@/data/plans';
import { addDays, addMonths, diffDays, isISODate } from '@/domain/dates';
import { advance, frequencies, goalSchedule, projection, slots, type Frequency, type SavingsPlan } from '@/domain/goalSchedule';
import { goalProgress } from '@/domain/goals';
import { parseMoneyInput, parseMoneyMessage, SUPPORTED_CURRENCIES, toInputString } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { ValidationError } from '@/domain/validation';

/** Create or edit a goal; for an existing goal it also shows the set-aside history and takes new contributions. */
export function GoalSheet({ id, onClose }: { id?: string; onClose: () => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const existing = id ? L.plans.goals.find((g) => g.id === id) : undefined;
  const cur0 = existing?.currencyCode ?? L.base;
  const [f, setF] = useState({
    mode: existing?.savingsPlan?.fixedMinor ? 'amount' : 'date',
    frequency: existing?.savingsPlan?.frequency ?? 'monthly',
    weekday: String(existing?.savingsPlan?.weekday ?? ''),
    monthDay: String(existing?.savingsPlan?.monthDay ?? ''),
    firstMonth: String(existing?.savingsPlan?.firstMonth ?? ''),
    fixed: existing?.savingsPlan?.fixedMinor ? toInputString(existing.savingsPlan.fixedMinor, cur0) : '',
    duration: '', unit: 'months', opening: '',
    reserve: existing?.savingsPlan?.reserve ?? true,
    priority: existing?.savingsPlan?.priority ?? 'normal',
    paused: existing?.savingsPlan?.paused ?? false,
    name: existing?.name ?? '',
    target: existing ? toInputString(existing.targetMinor, cur0) : '',
    currency: cur0,
    targetDate: existing?.targetDate ?? '',
    accountId: existing?.accountId ?? '',
    description: existing?.description ?? '',
  });
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(L.today);
  const [move, setMove] = useState('');
  const [contributing, setContributing] = useState(false);
  const dirty = useDirty({ f, dir, amount, date, move });
  const contribution = { dir, setDir, amount, setAmount, date, setDate, move, setMove, setContributing };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const accounts = L.state.accounts.filter((a) => !a.isArchived && !ACCOUNT_TYPES[a.accountType].liability && a.currencyCode === f.currency);
  const progress = existing ? goalProgress(existing, L.plans.contributions, L.today) : null;
  const contributions = existing ? L.plans.contributions.filter((c) => c.goalId === existing.id).sort((a, b) => (a.date < b.date ? 1 : -1)) : [];

  const money = (value: string) => {
    const parsed = parseMoneyInput(value, f.currency, L.settings.locale);
    return parsed.ok ? parsed.minor : 0;
  };
  const opening = existing ? progress?.savedMinor ?? 0 : money(f.opening);
  const target = money(f.target);
  const remaining = Math.max(0, target - opening);
  const fixed = money(f.fixed);
  const duration = Number(f.duration);
  const interval = Number.isInteger(duration) && duration > 0 && duration <= 365000 ? duration : 0;
  const until = !interval ? '' : f.unit === 'days' || f.unit === 'weeks'
    ? addDays(L.today, interval * (f.unit === 'days' ? 1 : 7))
    : addMonths(L.today, interval * (f.unit === 'years' ? 12 : 1));
  const weekly = f.frequency === 'weekly' || f.frequency === 'biweekly';
  const monthly = f.frequency === 'monthly' || f.frequency === 'quarterly';
  const calendar = {
    ...(weekly && f.weekday ? { weekday: Number(f.weekday) } : {}),
    ...(monthly && f.monthDay ? { monthDay: Number(f.monthDay) } : {}),
    ...(f.frequency === 'quarterly' && f.firstMonth ? { firstMonth: Number(f.firstMonth) } : {}),
  };
  const end = f.mode === 'amount' ? projection(L.today, f.frequency, remaining, fixed, calendar) ?? ''
    : f.mode === 'duration' ? until : f.targetDate;
  const prior = existing?.savingsPlan;
  const keepStart = prior && prior.frequency === f.frequency &&
    prior.weekday === calendar.weekday && prior.monthDay === calendar.monthDay &&
    prior.firstMonth === calendar.firstMonth && (f.mode === 'amount'
    ? prior.fixedMinor === fixed : f.mode === 'date' && existing?.targetDate === end);
  const plan: SavingsPlan = {
    ...calendar, start: keepStart ? prior.start : L.today, frequency: f.frequency,
    reserve: f.reserve, priority: f.priority, paused: f.paused,
    ...(existing?.savingsPlan?.openingId ? { openingId: existing.savingsPlan.openingId } : {}),
    ...(f.mode === 'amount' ? { fixedMinor: fixed } : {}),
  };
  const firstDue = advance(plan.start, f.frequency, 1, calendar);
  const tooSoon = Object.keys(calendar).length > 0 && f.mode !== 'amount' && isISODate(end) && end < firstDue;
  const validEnd = !tooSoon && isISODate(end) && end >= L.today;
  const preview = existing && validEnd && target > 0 && (f.mode !== 'amount' || fixed > 0)
    ? goalSchedule({ ...existing, targetMinor: target, targetDate: end, savingsPlan: { ...plan, paused: false } }, contributions, L.today) : null;
  const finish = preview?.target ?? end;
  const showPlan = validEnd && remaining > 0 && opening >= 0;
  const opportunities = (frequency: Frequency) => Math.max(1, slots(L.today, finish, frequency, frequency === f.frequency ? calendar : {}));
  const count = preview?.count ?? (showPlan ? opportunities(f.frequency) : 0);
  const next = preview?.next ?? (showPlan && firstDue <= finish ? firstDue : finish);
  const payment = preview?.nextAmount ?? (f.mode === 'amount' ? Math.min(fixed, remaining) : Math.ceil(remaining / Math.max(1, count)));

  async function run(fn: () => Promise<void>, setFail = true) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await fn(); } catch (e) {
      if (e instanceof ValidationError) { if (setFail) setErrors(e.fields); else toast(e.message, { tone: 'error' }); }
      else toast('That didn’t save. Nothing was changed.', { tone: 'error' });
    } finally { lock.current = false; setBusy(false); }
  }

  const save = () => run(async () => {
    const r = parseMoneyInput(f.target, f.currency, L.settings.locale);
    if (!r.ok) throw new ValidationError({ targetMinor: parseMoneyMessage(r.error, f.currency) });
    if (f.opening && (!parseMoneyInput(f.opening, f.currency, L.settings.locale).ok || opening < 0 || opening > target)) throw new ValidationError({ opening: 'Enter an amount between zero and your target.' });
    if (f.mode === 'amount' && fixed <= 0) throw new ValidationError({ fixed: 'Enter a contribution above zero.' });
    if (!end && f.mode === 'date' && Object.keys(calendar).length) throw new ValidationError({ targetDate: 'Add a target date or choose a duration or contribution amount to schedule savings.' });
    if (tooSoon) throw new ValidationError({ targetDate: 'Choose a deadline on or after ' + fmt.date(firstDue) + '.' });
    if (f.mode !== 'date' && !validEnd) throw new ValidationError({ targetDate: 'Choose a plan that ends before the year 3000.' });
    if (f.mode === 'date' && end && end < L.today && end !== existing?.targetDate) throw new ValidationError({ targetDate: 'Choose today or a future date.' });
    await saveGoal(getDb(), {
      name: f.name, targetMinor: r.minor, currencyCode: f.currency, targetDate: f.mode === 'amount' ? null : end || null,
      description: f.description, accountId: f.accountId || null,
      ...(!existing && opening > 0 ? { opening: { amountMinor: opening, date: L.today } } : {}),
      ...(end ? { savingsPlan: plan } : {}),
    }, id);
    toast(existing ? 'Goal updated' : 'Goal added');
    onClose();
  });

  async function remove() {
    if (!existing) return;
    const ok = await confirm({ title: 'Delete this goal?', message: 'The money set aside for it is released. Transfers you recorded with it stay in your accounts.', confirmLabel: 'Delete', danger: true });
    if (!ok) return;
    await deleteGoal(getDb(), existing.id);
    toast('Goal deleted');
    onClose();
  }

  return (
    <Sheet open dirty={dirty} busy={busy || contributing} onClose={onClose} title={existing ? existing.name : 'New goal'}
      footer={<div className="flex gap-2">
        {existing && <button type="button" className="btn btn-danger" disabled={busy || contributing} onClick={() => void run(remove)}>Delete</button>}
        <button type="button" className="btn btn-primary flex-1" onClick={save} disabled={busy || contributing || !!amount}>Save</button>
      </div>}>
      <div className="space-y-4">
        {existing && progress && (
          <section aria-label="Progress" className="space-y-2">
            <p className="tnum text-2xl font-bold">{fmt.money(progress.savedMinor, cur0)} <span className="muted text-base font-normal">of {fmt.money(existing.targetMinor, cur0)}</span></p>
            <ProgressBar value={progress.ratio} tone={progress.reached ? 'good' : 'neutral'} label="Goal progress" />
            {!existing.savingsPlan && progress.perMonthMinor !== null && <p className="muted text-[13px]">About {fmt.money(progress.perMonthMinor, cur0)} a month to finish on time (estimate)</p>}
          </section>
        )}
        {existing && <Contribute goalId={existing.id} {...contribution} busy={busy || contributing} />}
        {existing && contributions.length > 0 && (
          <section aria-label="Set-aside history">
            <h3 className="label">History</h3>
            <ul className="divide-y divide-line">
              {contributions.map((c) => (
                <li key={c.id} className="flex items-center justify-between py-2 text-[15px]">
                  <span><span className="tnum">{c.amountMinor > 0 ? '+' : ''}{fmt.money(c.amountMinor, cur0)}</span> <span className="muted">{fmt.date(c.date)}{c.entryId ? ' · moved money' : ''}</span></span>
                  <button type="button" className="btn btn-ghost" aria-label={`Remove ${fmt.money(c.amountMinor, cur0)} on ${fmt.date(c.date)}`}
                    onClick={() => run(async () => { await deleteContribution(getDb(), c.id); toast('Removed. Any transfer you recorded stays.'); }, false)}>Remove</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {amount && <p className="muted text-sm">Finish or clear the contribution before saving goal details.</p>}
        <h3 className="label">{existing ? 'Details' : 'Goal'}</h3>
        <Field label="Name" htmlFor="g-name" error={errors.name}><input id="g-name" className="input" value={f.name} onChange={(e) => set('name', e.target.value)} data-autofocus={existing ? undefined : ''} /></Field>
        <MoneyField label="Target" value={f.target} onChange={(v) => set('target', v)} currency={f.currency} error={errors.targetMinor} />
        {!existing && (!L.settings.tracking || L.settings.tracking.mode === 'together') && (
          <Field label="Currency" htmlFor="g-cur" error={errors.currencyCode}>
            <select id="g-cur" className="input" value={f.currency} onChange={(e) => setF((p) => ({ ...p, currency: e.target.value, accountId: '' }))}>
              {(L.settings.tracking?.currencies ?? SUPPORTED_CURRENCIES).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        )}
        {!existing && <MoneyField label="Already saved (optional)" value={f.opening} onChange={v => set('opening', v)} currency={f.currency} error={errors.opening} />}
        <section className="space-y-3 rounded-2xl bg-chip p-3" aria-label="Savings calculator">
          <h3 className="text-[17px] font-semibold">Savings plan</h3>
          <Field label="Plan by" htmlFor="g-mode">
            <select className="input" id="g-mode" value={f.mode} onChange={e => set('mode', e.target.value)}>
              <option value="date">Target date</option><option value="duration">Time to save</option><option value="amount">Amount I can save</option>
            </select>
          </Field>
          {f.mode === 'date' ? (
            <Field label="Target date (optional)" htmlFor="g-date"><input id="g-date" type="date" className="input min-w-0" value={f.targetDate} onChange={e => set('targetDate', e.target.value)} /></Field>
          ) : f.mode === 'duration' ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Duration" htmlFor="g-length"><input className="input" id="g-length" inputMode="numeric" placeholder="12" value={f.duration} onChange={e => set('duration', e.target.value)} /></Field>
              <Field label="Unit" htmlFor="g-unit"><select className="input" id="g-unit" value={f.unit} onChange={e => set('unit', e.target.value)}>
                {['Days', 'Weeks', 'Months', 'Years'].map(u => <option key={u} value={u.toLowerCase()}>{u}</option>)}
              </select></Field>
            </div>
          ) : <MoneyField label="Amount per contribution" value={f.fixed} onChange={v => set('fixed', v)} currency={f.currency} error={errors.fixed} />}
          {errors.targetDate && <p role="alert" className="text-bad text-sm">{errors.targetDate}</p>}
          <Field label="How often" htmlFor="g-frequency">
            <select className="input" id="g-frequency" value={f.frequency} onChange={e => set('frequency', e.target.value)}>
              {Object.entries(frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          {weekly && <Field label="Day of the week" htmlFor="g-weekday" hint="The first contribution falls on the next occurrence of this weekday.">
            <select className="input" id="g-weekday" value={f.weekday} onChange={e => set('weekday', e.target.value)}>
              <option value="">Automatic</option>
              {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, i) =>
                <option key={day} value={i}>{day}</option>)}
            </select>
          </Field>}
          {f.frequency === 'quarterly' && <Field label="First contribution month" htmlFor="g-first-month" hint="Every three months after the first contribution.">
            <select className="input" id="g-first-month" value={f.firstMonth} onChange={e => set('firstMonth', e.target.value)}>
              <option value="">Automatic</option>
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>
                {new Date(2024, i, 1).toLocaleString(L.settings.locale, { month: 'long' })}
              </option>)}
            </select>
          </Field>}
          {monthly && <Field label="Day of the month" htmlFor="g-month-day" hint="Shorter months use their last day.">
            <select className="input" id="g-month-day" value={f.monthDay} onChange={e => set('monthDay', e.target.value)}>
              <option value="">Automatic</option>
              {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </Field>}
          {tooSoon && <p className="text-bad text-sm">The first contribution on {fmt.date(firstDue)} falls after your target. Choose an earlier contribution or a later target.</p>}
          {showPlan ? (
            <div className="card space-y-2" aria-live="polite">
              <p className="muted text-sm">{f.paused ? 'Paused · ' : ''}{frequencies[f.frequency]} · next by {fmt.date(next)}</p>
              <p className="tnum break-words text-2xl font-bold text-accent">{fmt.money(payment, f.currency)}</p>
              <p className="text-sm">{fmt.money(remaining, f.currency)} left · {count} {count === 1 ? 'period' : 'periods'} · {diffDays(L.today, finish)} days left</p>
              <p className="text-sm">{f.mode === 'amount' ? 'Estimated finish' : 'Target'} · {fmt.date(finish)}</p>
              <details>
                <summary className="py-3 text-sm font-semibold text-accent">Compare savings schedules</summary>
                <p className="muted text-[13px]">Starting today, with the same finish date. The final payment adjusts for rounding.</p>
                {(Object.keys(frequencies) as Frequency[]).map(key => (
                  <div key={key} className="flex flex-wrap justify-between gap-1 py-2 text-[15px]">
                    <span>{frequencies[key]}</span><strong className="tnum">{fmt.money(Math.ceil(remaining / opportunities(key)), f.currency)}</strong>
                  </div>
                ))}
              </details>
            </div>
          ) : <p className="muted text-sm">{target > 0 && remaining === 0 ? 'Target reached' : 'Add a target and a time frame or contribution to calculate your plan.'}</p>}
          {showPlan && <>
            <Field label="Priority" htmlFor="g-priority">
              <select id="g-priority" className="input" value={f.priority} onChange={e => set('priority', e.target.value)}>
                <option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option>
              </select>
            </Field>
            <Switch label="Reserve in Safe to Spend" hint="Hold back the unpaid part of this installment now, plus any others due this period. Turn off if a recurring transfer covers them." checked={f.reserve} onChange={reserve => setF(p => ({ ...p, reserve }))} />
            {existing && <Switch label="Pause this plan" hint="Keep existing savings and stop future reserves." checked={f.paused} onChange={paused => setF(p => ({ ...p, paused }))} />}
          </>}
        </section>
        <Field label="Kept in (optional)" htmlFor="g-acc" error={errors.accountId} hint="Pick the account that holds this money. It lets you move real money when you set some aside.">
          <select id="g-acc" className="input" value={f.accountId} onChange={(e) => set('accountId', e.target.value)}>
            <option value="">No account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label="Description (optional)" htmlFor="g-desc" error={errors.description}><input id="g-desc" className="input" value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
        {existing && <Switch label="Archive this goal" hint="Hides it from the list. Nothing is deleted." checked={existing.isArchived} onChange={(v) => run(async () => { await setGoalArchived(getDb(), existing.id, v); toast(v ? 'Goal archived' : 'Goal restored'); }, false)} />}
      </div>
    </Sheet>
  );
}

function Contribute({ goalId, dir, setDir, amount, setAmount, date, setDate, move, setMove, busy, setContributing }: {
  goalId: string; dir: 'in' | 'out'; setDir: (v: 'in' | 'out') => void;
  amount: string; setAmount: (v: string) => void; date: string; setDate: (v: string) => void;
  move: string; setMove: (v: string) => void; busy: boolean; setContributing: (v: boolean) => void;
}) {
  const L = useLedger();
  const { toast } = useUI();
  const goal = L.plans.goals.find((g) => g.id === goalId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const lock = useRef(false);
  if (!goal) return null;
  const others = L.state.accounts.filter((a) => !a.isArchived && !ACCOUNT_TYPES[a.accountType].liability && a.currencyCode === goal.currencyCode && a.id !== goal.accountId);

  async function add() {
    if (lock.current || !goal) return;
    lock.current = true;
    setContributing(true);
    try {
      const r = parseMoneyInput(amount, goal.currencyCode, L.settings.locale);
      if (!r.ok) throw new ValidationError({ amountMinor: parseMoneyMessage(r.error, goal.currencyCode) });
      await addContribution(getDb(), { goalId: goal.id, date, amountMinor: dir === 'in' ? r.minor : -r.minor, moveWithAccountId: move || null });
      toast(dir === 'in' ? 'Set aside' : 'Taken out');
      setAmount('');
      setDir('in');
      setDate(L.today);
      setMove('');
      setErrors({});
    } catch (e) {
      if (e instanceof ValidationError) setErrors(e.fields);
      else toast('That didn’t save. Nothing was changed.', { tone: 'error' });
    } finally { lock.current = false; setContributing(false); }
  }

  return (
    <section aria-label="Set money aside" className="space-y-3 rounded-2xl bg-chip p-3">
      <div className="flex gap-2" role="group" aria-label="Direction">
        <button type="button" className="chip" aria-pressed={dir === 'in'} onClick={() => setDir('in')}>Set aside</button>
        <button type="button" className="chip" aria-pressed={dir === 'out'} onClick={() => setDir('out')}>Take out</button>
      </div>
      <MoneyField label="Amount" value={amount} onChange={setAmount} currency={goal.currencyCode} error={errors.amountMinor} />
      <Field label="Date" htmlFor="c-date" error={errors.date}><input id="c-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      {goal.accountId && others.length > 0 && (
        <Field label={dir === 'in' ? 'Also move money from (optional)' : 'Also move money to (optional)'} htmlFor="c-move" error={errors.moveWithAccountId}
          hint="Records an ordinary transfer with the goal’s account. Leave empty to only label money you already have there.">
          <select id="c-move" className="input" value={move} onChange={(e) => setMove(e.target.value)}>
            <option value="">Don’t move money</option>
            {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      )}
      <button type="button" className="btn btn-primary w-full" onClick={add} disabled={busy}>{dir === 'in' ? 'Add to goal' : 'Remove from goal'}</button>
    </section>
  );
}
