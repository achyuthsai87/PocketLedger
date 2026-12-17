import { clearSessionState } from '@/app/sessionState';
import { useAction } from '@/app/useAction';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Archive, ArchiveRestore, Download, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { useUpdates } from '@/app/updates';
import { Card, EmptyState, Field, IconTile, Page, SectionTitle, Segmented, StatusBadge } from '@/components/ui';
import { categoryIcon } from '@/features/transactions/EntryPickers';
import { CushionCard, PaydayCard } from './PaydayCard';
import { FileBackupCard } from '@/features/backup/FileBackupCard';
import { SyncStatusPanel } from '@/features/backup/status';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { clearUpgradeSnapshot } from '@/data/upgradeSnapshot';
import { deviceTimeZone } from '@/domain/dates';
import { SUPPORTED_CURRENCIES } from '@/domain/money';
import { entryAmount, entryCurrency, linesByEntry } from '@/domain/journal';
import { isEssentialCategory } from '@/domain/planning';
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
  const [search] = useSearchParams();
  const section = search.get('section');
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView({ block: 'start' });
  }, [section]);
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
      <NameCard />
      <SectionTitle title="Money" />
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sel('base', 'Main currency', s.baseCurrency, SUPPORTED_CURRENCIES.map((c) => [c, c]), (v) => void save({ baseCurrency: v }), 'Totals and reports use this currency. Accounts in other currencies are shown separately.')}
          {sel('locale', 'Number and date format', s.locale, [...new Set([s.locale, ...LOCALES])].map((l) => [l, l]), (v) => void save({ locale: v }))}
          {tzs.length
            ? sel('tz', 'Time zone', s.timeZone, [...new Set([s.timeZone, ...tzs])].map((z) => [z, z.replace(/_/g, ' ')]), (v) => void save({ timeZone: v }), `Decides what “today” is. This device: ${deviceTimeZone()}.`)
            : <Field label="Time zone" htmlFor="tz"><input id="tz" className="input" defaultValue={s.timeZone} onBlur={(e) => void save({ timeZone: e.target.value })} /></Field>}
          {sel('week', 'Weeks start on', s.weekStartsOn, [[0, 'Sunday'], [1, 'Monday'], [6, 'Saturday']], (v) => void save({ weekStartsOn: Number(v) }))}
          {sel('month', 'Months start on day', s.monthStartDay, Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)] as [number, string]), (v) => void save({ monthStartDay: Number(v) }), 'Reports and budgets use this. Safe to spend follows your payday below.')}
        </div>
      </Card>
      <div id="payday" className="scroll-mt-4"><PaydayCard /></div>
      <CushionCard />
      <SectionTitle title="Reminders" />
      <Card>
        {sel('lead', 'Payment “due soon” warning', s.reminderLeadDays, [1, 2, 3, 5, 7, 10, 14].map((d) => [d, `${d} day${d > 1 ? 's' : ''} before`]), (v) => void save({ reminderLeadDays: Number(v) }), 'Reminders appear in the app when you open it.')}
      </Card>
      <SectionTitle title="Look" />
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sel('theme', 'Theme', s.theme, [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']], (v) => void save({ theme: v as S['theme'] }))}
          {sel('motion', 'Motion', s.reducedMotion, [['system', 'Match device'], ['reduce', 'Reduce motion']], (v) => void save({ reducedMotion: v as S['reducedMotion'] }))}
        </div>
      </Card>
      <SectionTitle title="Your data" />
      <Card title="Backup & Sync"><SyncStatusPanel showLink /></Card>
      <FileBackupCard />
      <UpdatesCard />
    </Page>
  );
}

export function NameCard() {
  const L = useLedger();
  const { toast } = useUI();
  const [name, setName] = useState(L.settings.ownerName ?? '');
  // Tapping Save also blurs the field; remember what was saved so it saves once.
  const saved = useRef(L.settings.ownerName ?? '');
  const writing = useRef(false);
  const save = async () => {
    const n = name.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (n === saved.current || writing.current) return; // nothing new, or the blur and the Save tap are the same save
    writing.current = true;
    try {
      await repo.updateSettings(getDb(), { ownerName: n });
      saved.current = n; // only once it is really stored, so a failed save can be tried again with the same name
      toast(n ? `Saved. Hi, ${n}!` : 'Name removed');
    } catch (e) {
      toast(`Couldn’t save your name${e instanceof Error && e.message ? `: ${e.message}` : ''}. Tap Save to try again.`, { tone: 'error' });
    } finally {
      writing.current = false;
    }
  };
  return (
    <Card title="You">
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Your name" htmlFor="owner-name" hint="Used to greet you in the app. Kept on this device and in your backups.">
          <div className="flex gap-2">
            <input id="owner-name" className="input flex-1" maxLength={40} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void save()} />
            <button type="submit" className="btn">Save</button>
          </div>
        </Field>
      </form>
    </Card>
  );
}

/** One button: Check for updates → (update found) Update now → Updating…, then the app reloads. */
function UpdatesCard() {
  const u = useUpdates();
  const fmt = useFmt();
  const { toast } = useUI();
  const [upToDate, setUpToDate] = useState(false);
  const press = async () => {
    if (u.ready) return void u.apply();
    const r = await u.check();
    setUpToDate(r === 'current');
    if (r === 'current') toast('You have the latest version');
    else if (r === 'available') toast('Update found. Tap Update now.');
    else if (r === 'offline') toast('You’re offline. Try again when connected.', { tone: 'error' });
    else if (r === 'unsupported') toast('Updates install automatically the next time the app is reloaded here.', { tone: 'error' });
    else toast('Couldn’t check for updates right now.', { tone: 'error' });
  };
  const checked = u.lastChecked ? fmt.time(new Date(u.lastChecked).toISOString()) : null;
  const status = u.applying ? 'Installing the new version. The app will restart in a moment.'
    : u.ready ? 'A new version is downloaded and ready.'
    : upToDate && checked ? `You’re up to date (checked ${checked}).`
    : checked ? `Last checked ${checked}.`
    : 'Updating keeps all your data and settings; nothing is re-entered.';
  return (
    <Card title="App updates" action={u.ready ? <StatusBadge tone="warn">Update ready</StatusBadge> : undefined}>
      <p className="text-sm">PocketLedger version {__APP_VERSION__}</p>
      <p className="muted mt-1 text-[13px]" aria-live="polite">{status}</p>
      <button type="button" className={`btn mt-3 ${u.ready ? 'btn-primary' : ''}`} disabled={u.checking || u.applying} onClick={() => void press()}>
        {u.ready
          ? <><Download className="size-4" aria-hidden />{u.applying ? 'Updating…' : 'Update now'}</>
          : <><RefreshCw className={`size-4 ${u.checking ? 'animate-spin' : ''}`} aria-hidden />{u.checking ? 'Checking…' : 'Check for updates'}</>}
      </button>
      {!u.supported && <p className="muted mt-2 text-[13px]">Update checks need the installed app (or the website in a normal browser tab).</p>}
    </Card>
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
      <Segmented label="Category type" value={type} onChange={setType} options={[{ value: 'expense', label: 'Spending' }, { value: 'income', label: 'Income' }]} />
      <Card>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await repo.addCategory(getDb(), name, type); setName(''); }, 'Category added'); }}>
          <label className="sr-only" htmlFor="newcat">New category name</label>
          <input id="newcat" className="input" placeholder="New category" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}><Plus className="size-4" aria-hidden />Add</button>
        </form>
      </Card>
      <SectionTitle title={type === 'expense' ? 'Spending categories' : 'Income categories'} aside={`${list.filter((c) => !c.isArchived).length} in use`} />
      <Card>
        <ul className="flex flex-col divide-y divide-line">
          {list.map((c) => {
            const Icon = categoryIcon(c.iconKey);
            return (
            <li key={c.id} className="flex min-h-[60px] items-center gap-3 py-1.5">
              {editing?.id === c.id ? (
                <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { await repo.renameCategory(getDb(), c.id, editing.name); setEditing(null); }, 'Renamed'); }}>
                  <input className="input" aria-label="Category name" value={editing.name} maxLength={40} onChange={(e) => setEditing({ id: c.id, name: e.target.value })} autoFocus />
                  <button type="submit" className="btn btn-primary">Save</button>
                </form>
              ) : (
                <>
                  <IconTile tone={c.isArchived ? 'neutral' : c.type === 'income' ? 'good' : 'accent'}><Icon className="size-5" aria-hidden /></IconTile>
                  <button type="button" className={`min-w-0 flex-1 text-left [font:var(--type-row)] ${c.isArchived ? 'muted line-through' : ''}`} onClick={() => setEditing({ id: c.id, name: c.name })} aria-label={`Rename ${c.name}`}><span className="block break-words">{c.name}</span>{c.systemKey ? <span className="muted block text-[12px]">Used for debt reports</span> : null}</button>
                  {c.type === 'expense' && (
                    <button type="button" role="switch" aria-checked={isEssentialCategory(c)} className={`min-h-10 rounded-full border px-3 text-[13px] font-semibold ${isEssentialCategory(c) ? 'border-accent bg-accent/10 text-accent' : 'border-line text-ink2'}`} onClick={() => void act(() => repo.setCategoryEssential(getDb(), c.id, !isEssentialCategory(c)), isEssentialCategory(c) ? `${c.name} is no longer essential` : `${c.name} marked essential`)} aria-label={`${c.name}: essential spending`}>
                      Essential
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost px-3" onClick={() => void act(() => repo.setCategoryArchived(getDb(), c.id, !c.isArchived), c.isArchived ? 'Category restored' : 'Category archived')} aria-label={c.isArchived ? `Restore ${c.name}` : `Archive ${c.name}`}>
                    {c.isArchived ? <ArchiveRestore className="size-4" aria-hidden /> : <Archive className="size-4" aria-hidden />}
                  </button>
                </>
              )}
            </li>
            );
          })}
        </ul>
        <p className="muted mt-2 text-[12px]">Archived categories stay on past entries but aren’t offered for new ones. Tap a name to rename it. “Essential” marks the spending that has to be paid (rent, groceries…); it sets the size of your emergency-fund target.</p>
      </Card>
    </Page>
  );
}

export function Deleted() {
  const L = useLedger();
  const fmt = useFmt();
  const { confirm, toast } = useUI();
  const action = useAction();
  const deleted = L.state.entries.filter((e) => e.deletedAt && e.kind !== 'opening').sort((a, b) => (b.deletedAt ?? '').localeCompare(a.deletedAt ?? ''));
  const lines = linesByEntry(L.state.postings);
  const restore = async (e: JournalEntry) => {
    // A transfer is one entry, so both sides come back together.
    try {
      await repo.restoreEntries(getDb(), [e.id]);
      toast('Restored');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Couldn’t restore that entry.', { tone: 'error' });
    }
  };
  const names = new Map(buildItems(L, { includeDeleted: true }).map((i) => [i.entry.id, i.title]));
  return (
    <Page title="Recently deleted" back="/more">
      {deleted.length ? (
        <>
          <p className="muted px-1 text-[14px]">Deleted entries are left out of every total. Restore one to put it back exactly as it was.</p>
          <Card>
          <ul className="flex flex-col divide-y divide-line">
            {deleted.map((e) => (
              <li key={e.id} className="flex min-h-[64px] items-center gap-3 py-2">
                <IconTile tone="neutral"><Trash2 className="size-5" aria-hidden /></IconTile>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{names.get(e.id) ?? 'Entry'}</span>
                  <span className="muted block text-[13px]">{fmt.money(entryAmount(e, lines.get(e.id) ?? []), entryCurrency(e, lines.get(e.id) ?? []))} · {fmt.date(e.date, 'short')} · deleted {fmt.time(e.deletedAt as string)}</span>
                </span>
                <button type="button" className="btn" disabled={action.busy} onClick={() => void action.run(() => restore(e))}><RotateCcw className="size-4" aria-hidden />Restore</button>
              </li>
            ))}
          </ul>
          </Card>
          <button type="button" className="btn btn-danger w-full" disabled={action.busy} onClick={() => void action.run(async () => {
            if (await confirm({ title: 'Delete these permanently?', message: 'They can’t be restored afterwards. Everything else is unaffected.', confirmLabel: 'Delete permanently', danger: true })) {
              const n = await repo.purgeDeleted(getDb());
              toast(`${n} ${n === 1 ? 'entry' : 'entries'} permanently deleted`);
            }
          })}><Trash2 className="size-4" aria-hidden />Delete permanently</button>
          <p className="muted -mt-2 px-1 text-center text-[13px]">Removes all {deleted.length} for good. Everything else is unaffected.</p>
        </>
      ) : <Card><EmptyState icon={<Trash2 className="size-6" aria-hidden />} title="Nothing deleted">Deleted entries stay here, out of every total, until you remove them permanently.</EmptyState></Card>}
    </Page>
  );
}

export function About() {
  const { confirm, toast } = useUI();
  const action = useAction();
  const nav = useNavigate();
  return (
    <Page title="Privacy & about" back="/more">
      <Card title="Privacy">
        <ul className="muted flex list-disc flex-col gap-1.5 pl-5 text-sm">
          <li>No account, login, analytics, ads or trackers.</li>
          <li>Your financial records are stored in this browser’s database on this device. They leave it only if you connect your own Google Sheet in Backup & Sync, and then they go only to your own Apps Script, Sheet and Drive. The Sheet copy is readable in your Google account; Drive backups are encrypted on this device first.</li>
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
        <p className="muted text-sm">Permanently deletes every account, entry, statement, category change and setting on this device, and disconnects Google here. Your Google Sheet, Drive backups and any backup files you saved are not affected.</p>
        <button type="button" className="btn btn-danger mt-3" disabled={action.busy} onClick={() => void action.run(async () => {
          if (await confirm({ title: 'Erase everything?', message: 'This can’t be undone. Export a backup first if you might need this data.', confirmLabel: 'Erase all data', danger: true, requireText: 'DELETE' })) {
            await repo.clearAllData(getDb());
            clearSessionState();
            try {
              await clearUpgradeSnapshot();
            } catch {
              toast('Device data erased, but the upgrade snapshot could not be removed.', { tone: 'error' });
              nav('/');
              return;
            }
            toast('All data erased');
            nav('/');
          }
        })}>Erase all data</button>
      </Card>
    </Page>
  );
}
