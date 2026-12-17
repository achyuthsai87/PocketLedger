import { useDirty } from '@/app/modalLayer';
import { useRef, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Field, ProgressBar, Sheet, Switch } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import { addContribution, deleteContribution, deleteGoal, saveGoal, setGoalArchived } from '@/data/plans';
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
    await saveGoal(getDb(), { name: f.name, targetMinor: r.minor, currencyCode: f.currency, targetDate: f.targetDate || null, description: f.description, accountId: f.accountId || null }, id);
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
            {progress.perMonthMinor !== null && <p className="muted text-[13px]">About {fmt.money(progress.perMonthMinor, cur0)} a month to finish on time (estimate)</p>}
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
        <Field label="Target date (optional)" htmlFor="g-date" error={errors.targetDate}><input id="g-date" type="date" className="input" value={f.targetDate} onChange={(e) => set('targetDate', e.target.value)} /></Field>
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
