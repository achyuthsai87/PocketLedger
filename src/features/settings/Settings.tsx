import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Archive, ArchiveRestore, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Field, Page } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { deviceTimeZone } from '@/domain/dates';
import { SUPPORTED_CURRENCIES } from '@/domain/money';
import { entryAmount, entryCurrency, linesByEntry } from '@/domain/journal';
import { SCHEMA_VERSION, type CategoryType, type JournalEntry, type Settings as S } from '@/domain/types';
import { buildItems } from '@/features/transactions/items';

const LOCALES = ['en-US', 'en-IN', 'en-GB', 'en-CA', 'en-AU', 'hi-IN', 'te-IN', 'de-DE', 'fr-FR', 'es-ES', 'ja-JP'];

function zones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
}

export function Settings() {
  const L = useLedger();
  const { toast } = useUI();
  const s = L.settings;
  const save = async (patch: Partial<S>) => {
    try {
      await repo.updateSettings(getDb(), patch);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save that setting.', { tone: 'error' });
    }
  };
  const tzs = zones();
  const sel = (id: string, label: string, value: string | number, options: [string | number, string][], onChange: (v: string) => void, hint?: string) => (
    <Field label={label} htmlFor={id} hint={hint}>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
  return (
    <Page title="Settings" back="/more">
      <Card title="Money and dates">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sel('base', 'Main currency', s.baseCurrency, SUPPORTED_CURRENCIES.map((c) => [c, c]), (v) => void save({ baseCurrency: v }), 'Totals and reports use this currency. Accounts in other currencies are shown separately.')}
          {sel('locale', 'Number and date format', s.locale, [...new Set([s.locale, ...LOCALES])].map((l) => [l, l]), (v) => void save({ locale: v }))}
          {tzs.length
            ? sel('tz', 'Time zone', s.timeZone, [...new Set([s.timeZone, ...tzs])].map((z) => [z, z.replace(/_/g, ' ')]), (v) => void save({ timeZone: v }), `Decides what “today” is. This device: ${deviceTimeZone()}.`)
            : <Field label="Time zone" htmlFor="tz"><input id="tz" className="input" defaultValue={s.timeZone} onBlur={(e) => void save({ timeZone: e.target.value })} /></Field>}
          {sel('week', 'Weeks start on', s.weekStartsOn, [[0, 'Sunday'], [1, 'Monday'], [6, 'Saturday']], (v) => void save({ weekStartsOn: Number(v) }))}
          {sel('month', 'Months start on day', s.monthStartDay, Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)] as [number, string]), (v) => void save({ monthStartDay: Number(v) }), 'Use your payday for pay-cycle months.')}
          {sel('lead', 'Payment “due soon” warning', s.reminderLeadDays, [1, 2, 3, 5, 7, 10, 14].map((d) => [d, `${d} day${d > 1 ? 's' : ''} before`]), (v) => void save({ reminderLeadDays: Number(v) }), 'Reminders appear in the app when you open it.')}
        </div>
      </Card>
      <Card title="Appearance">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sel('theme', 'Theme', s.theme, [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']], (v) => void save({ theme: v as S['theme'] }))}
          {sel('motion', 'Motion', s.reducedMotion, [['system', 'Match device'], ['reduce', 'Reduce motion']], (v) => void save({ reducedMotion: v as S['reducedMotion'] }))}
        </div>
      </Card>
    </Page>
  );
}

export function Categories() {
  const L = useLedger();
  const { toast } = useUI();
  const [type, setType] = useState<CategoryType>('expense');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const list = L.state.categories.filter((c) => c.type === type).sort((a, b) => Number(a.isArchived) - Number(b.isArchived) || a.sortOrder - b.sortOrder);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save.', { tone: 'error' }); }
  };
  return (
    <Page title="Categories" back="/more">
      <div className="grid grid-cols-2 gap-1 rounded-[14px] bg-chip p-1" role="radiogroup" aria-label="Category type">
        {(['expense', 'income'] as const).map((t) => <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)} className={`min-h-10 rounded-[10px] font-semibold ${type === t ? 'bg-card shadow-sm' : 'text-ink2'}`}>{t === 'expense' ? 'Spending' : 'Income'}</button>)}
      </div>
      <Card>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await repo.addCategory(getDb(), name, type); setName(''); }, 'Category added'); }}>
          <label className="sr-only" htmlFor="newcat">New category name</label>
          <input id="newcat" className="input" placeholder="New category" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}><Plus className="size-4" aria-hidden />Add</button>
        </form>
      </Card>
      <Card>
        <ul className="flex flex-col divide-y divide-line">
          {list.map((c) => (
            <li key={c.id} className="flex min-h-14 items-center gap-2 py-1">
              {editing?.id === c.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await repo.renameCategory(getDb(), c.id, editing.name); setEditing(null); }, 'Renamed'); }}>
                  <input className="input" aria-label="Category name" value={editing.name} maxLength={40} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} autoFocus />
                  <button type="submit" className="btn btn-primary">Save</button>
                </form>
              ) : (
                <>
                  <button type="button" className={`flex-1 text-left ${c.isArchived ? 'muted line-through' : ''}`} onClick={() => setEditing({ id: c.id, name: c.name })} aria-label={`Rename ${c.name}`}>{c.name}{c.systemKey ? <span className="muted ml-2 text-[12px]">used for debt reports</span> : null}</button>
                  <button type="button" className="btn btn-ghost px-3" onClick={() => void act(() => repo.setCategoryArchived(getDb(), c.id, !c.isArchived), c.isArchived ? 'Category restored' : 'Category archived')} aria-label={c.isArchived ? `Restore ${c.name}` : `Archive ${c.name}`}>
                    {c.isArchived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        <p className="muted mt-2 text-[12px]">Archived categories stay on past entries but aren’t offered for new ones. Tap a name to rename it.</p>
      </Card>
    </Page>
  );
}

export function Deleted() {
  const L = useLedger();
  const fmt = useFmt();
  const { toast, confirm } = useUI();
  const deleted = L.state.entries.filter((e) => e.deletedAt && e.kind !== 'opening').sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  const lines = linesByEntry(L.state.postings);
  const restore = async (e: JournalEntry) => {
    // A transfer is one entry, so both sides come back together.
    await repo.restoreEntries(getDb(), [e.id]);
    toast('Restored');
  };
  const names = new Map(buildItems(L, { includeDeleted: true }).map((i) => [i.entry.id, i.title]));
  return (
    <Page title="Recently deleted" back="/more">
      {deleted.length ? (
        <Card>
          <ul className="flex flex-col divide-y divide-line">
            {deleted.map((e) => (
              <li key={e.id} className="row min-h-14 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{names.get(e.id) ?? 'Entry'}</span>
                  <span className="muted block text-[13px]">{fmt.money(entryAmount(e, lines.get(e.id) ?? []), entryCurrency(e, lines.get(e.id) ?? []))} · {fmt.date(e.date, 'short')} · deleted {fmt.time(e.deletedAt as string)}</span>
                </span>
                <button type="button" className="btn" onClick={() => void restore(e)}><RotateCcw className="size-4" aria-hidden />Restore</button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-danger mt-3" onClick={async () => {
            if (await confirm({ title: 'Delete these permanently?', message: 'They can’t be restored afterwards. Everything else is unaffected.', confirmLabel: 'Delete permanently', danger: true })) {
              const n = await repo.purgeDeleted(getDb());
              toast(`${n} ${n === 1 ? 'entry' : 'entries'} permanently deleted`);
            }
          }}><Trash2 className="size-4" aria-hidden />Delete permanently</button>
        </Card>
      ) : <Card><EmptyState icon={<Trash2 className="size-6" aria-hidden />} title="Nothing deleted">Deleted entries stay here, out of every total, until you remove them permanently.</EmptyState></Card>}
    </Page>
  );
}

export function About() {
  const { toast, confirm } = useUI();
  const nav = useNavigate();
  return (
    <Page title="Privacy & about" back="/more">
      <Card title="Privacy">
        <ul className="muted flex list-disc flex-col gap-1.5 pl-5 text-sm">
          <li>No account, login, analytics, ads or trackers.</li>
          <li>Your financial records stay in this browser’s database on this device. The app makes no network requests containing them.</li>
          <li>Card numbers, CVVs, PINs and bank passwords are never requested or stored; cards keep at most the last four digits.</li>
          <li>Browser storage is not an audited encrypted vault, and it can be cleared by the browser, by you, or when a device is lost. Keep backups; a password-protected backup is available.</li>
        </ul>
      </Card>
      <Card title="About">
        <dl className="tnum flex flex-col gap-1 text-sm">
          <div className="row"><dt className="muted">App version</dt><dd>{__APP_VERSION__}</dd></div>
          <div className="row"><dt className="muted">Database schema</dt><dd>v{SCHEMA_VERSION}</dd></div>
          <div className="row"><dt className="muted">Storage</dt><dd>IndexedDB (this device only)</dd></div>
        </dl>
      </Card>
      <Card title="Erase all data">
        <p className="muted text-sm">Permanently deletes every account, entry, statement, category change and setting on this device. Backup files you saved elsewhere are not affected.</p>
        <button type="button" className="btn btn-danger mt-3" onClick={async () => {
          if (await confirm({ title: 'Erase everything?', message: 'This can’t be undone. Export a backup first if you might need this data.', confirmLabel: 'Erase all data', danger: true, requireText: 'DELETE' })) {
            await repo.clearAllData(getDb());
            toast('All data erased');
            nav('/');
          }
        }}>Erase all data</button>
      </Card>
    </Page>
  );
}
