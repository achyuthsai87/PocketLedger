import { useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, Field } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import {
  describePaySchedule, nextPayday, PAY_FREQUENCY_LABEL, payScheduleProblems, paydaysBetween, readCushions, readPaySchedule,
  type PayFrequency, type PaySchedule, type WeekendRule,
} from '@/domain/payday';
import { addDays } from '@/domain/dates';

const HINT: Record<PayFrequency, string> = {
  monthly: 'One date, such as the 25th or the last day',
  twice_monthly: 'Two dates, such as the 15th and the last day',
  every_2_weeks: 'Same weekday, every other week',
  weekly: 'Same weekday, every week',
  varies: 'Safe to spend runs to the end of the month',
};
const ORDER: PayFrequency[] = ['monthly', 'twice_monthly', 'every_2_weeks', 'weekly', 'varies'];
const DAYS: [number, string][] = [...Array.from({ length: 30 }, (_, i) => [i + 1, String(i + 1)] as [number, string]), [31, 'Last day']];

/** When you're paid. Safe to spend then has to last only until payday; pay is never counted before it's recorded. */
export function PaydayCard({ titled = true }: { titled?: boolean } = {}) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const saved = readPaySchedule(L.settings.payday);
  const [draft, setDraft] = useState<PaySchedule>(saved ?? { frequency: 'monthly', days: [31], weekend: 'same' });
  const [tried, setTried] = useState(false);
  const problems = payScheduleProblems(draft);
  const set = (patch: Partial<PaySchedule>) => setDraft((d) => ({ ...d, ...patch }));
  const pick = (frequency: PayFrequency) => set({
    frequency,
    days: frequency === 'monthly' ? [draft.days?.[0] ?? 31] : frequency === 'twice_monthly' ? [15, 31] : undefined,
    anchor: frequency === 'every_2_weeks' || frequency === 'weekly' ? draft.anchor ?? '' : undefined,
  });
  const preview = problems.length || draft.frequency === 'varies' ? [] : paydaysBetween(draft, addDays(L.today, 1), addDays(L.today, 70)).slice(0, 3);
  // With nothing saved yet, Save is always on, so an incomplete schedule explains what is missing.
  const changed = !saved || JSON.stringify(readPaySchedule(draft)) !== JSON.stringify(saved);

  const save = async () => {
    setTried(true);
    const clean = readPaySchedule(draft);
    if (problems.length || !clean) return;
    try {
      await repo.updateSettings(getDb(), { payday: clean });
      toast(clean.frequency === 'varies' ? 'Saved. Safe to spend runs to the end of the month.' : `Saved. Next payday ${fmt.date(nextPayday(clean, L.today) ?? L.today, 'short')}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save your payday.', { tone: 'error' });
    }
  };

  return (
    <Card title={titled ? 'Payday' : undefined}>
      <p className="muted -mt-1 mb-3 text-[15px]">Safe to spend makes your money last until payday. Your pay is never counted before you record it.</p>
      <fieldset>
        <legend className="sr-only">How often you’re paid</legend>
        <div className="flex flex-col divide-y divide-line">
          {ORDER.map((f) => (
            <label key={f} className="flex min-h-14 cursor-pointer items-center gap-3 py-2">
              <input type="radio" name="pay-frequency" className="shrink-0" checked={draft.frequency === f} onChange={() => pick(f)} />
              <span><span className="block font-semibold">{PAY_FREQUENCY_LABEL[f]}</span><span className="muted block text-[13px]">{HINT[f]}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      {draft.frequency !== 'varies' && (
        <div className="mt-3 grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
          {(draft.frequency === 'monthly' || draft.frequency === 'twice_monthly') && (draft.days ?? []).map((d, i) => (
            <Field key={i} label={draft.frequency === 'monthly' ? 'Day of the month' : i === 0 ? 'First payday' : 'Second payday'} htmlFor={`pay-day-${i}`}>
              <select id={`pay-day-${i}`} className="input" value={d} onChange={(e) => { const days = [...(draft.days ?? [])]; days[i] = Number(e.target.value); set({ days }); }}>
                {DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          ))}
          {(draft.frequency === 'every_2_weeks' || draft.frequency === 'weekly') && (
            <Field label="One payday" htmlFor="pay-anchor" hint="Any payday, such as your last one." error={tried && problems.length ? problems[0] : undefined}>
              <input id="pay-anchor" type="date" className="input" value={draft.anchor ?? ''} onChange={(e) => set({ anchor: e.target.value })} />
            </Field>
          )}
          <Field label="If payday is on a weekend" htmlFor="pay-weekend">
            <select id="pay-weekend" className="input" value={draft.weekend ?? 'same'} onChange={(e) => set({ weekend: e.target.value as WeekendRule })}>
              <option value="same">Paid that day</option>
              <option value="before">Paid the Friday before</option>
              <option value="after">Paid the Monday after</option>
            </select>
          </Field>
        </div>
      )}
      {tried && problems.length > 0 && draft.frequency !== 'every_2_weeks' && draft.frequency !== 'weekly' && <p role="alert" className="mt-2 text-[13px] text-bad">{problems[0]}</p>}
      {preview.length > 0 && <p className="muted mt-3 text-[13px]">Next paydays: {preview.map((d) => fmt.date(d, 'weekday')).join(' · ')}</p>}
      {saved && !changed && <p className="mt-3 text-[13px] font-semibold text-good">{describePaySchedule(saved, (d) => fmt.date(d, 'weekdayName'))}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={!changed} onClick={() => void save()}>Save payday</button>
        {saved && <button type="button" className="btn btn-ghost" onClick={() => void repo.updateSettings(getDb(), { payday: null }).then(() => { setDraft({ frequency: 'monthly', days: [31], weekend: 'same' }); toast('Payday removed. Safe to spend runs to the end of the month.'); })}>Remove payday</button>}
      </div>
    </Card>
  );
}

/** Money you always keep in checking and cash. Held back last, so Safe to spend never offers it. */
export function CushionCard({ titled = true }: { titled?: boolean } = {}) {
  const L = useLedger();
  const { toast } = useUI();
  const cur = L.base;
  const cushions = readCushions(L.settings.cushions);
  const current = cushions[cur] ?? 0;
  const [value, setValue] = useState(current ? toInputString(current, cur) : '');
  const [error, setError] = useState('');
  const save = async () => {
    setError('');
    let minor = 0;
    if (value.trim()) {
      const r = parseMoneyInput(value, cur, L.settings.locale);
      if (!r.ok) return setError(parseMoneyMessage(r.error, cur));
      if (r.minor < 0) return setError('Enter an amount of 0 or more.');
      minor = r.minor;
    }
    const next = { ...cushions };
    if (minor > 0) next[cur] = minor; else delete next[cur];
    try {
      await repo.updateSettings(getDb(), { cushions: next });
      toast(minor ? 'Cushion saved' : 'Cushion removed');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save your cushion.', { tone: 'error' });
    }
  };
  return (
    <Card title={titled ? 'Cushion' : undefined}>
      <p className="muted -mt-1 mb-3 text-[15px]">An amount you always want to keep in checking and cash, for surprises. Safe to spend holds it back, so it never tells you to spend it. Leave it empty for none.</p>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="flex-1"><MoneyField id="cushion" label={`Cushion in ${cur}`} value={value} onChange={setValue} currency={cur} error={error || undefined} /></div>
        <button type="submit" className="btn mb-[2px]" disabled={(value.trim() ? value : '') === (current ? toInputString(current, cur) : '')}>Save cushion</button>
      </form>
    </Card>
  );
}
