import { clearSessionState } from '@/app/sessionState';
import { useAction } from '@/app/useAction';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Archive, ArchiveRestore, ChevronRight, Download, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { useUpdates } from '@/app/updates';
import { Card, EmptyState, Field, HeaderAdd, Page, SectionTitle, Segmented, StatusBadge, Switch } from '@/components/ui';
import { categoryTone } from '@/components/categoryTone';
import { CushionCard, PaydayCard } from './PaydayCard';
import { FileBackupCard } from '@/features/backup/FileBackupCard';
import { SyncStatusPanel } from '@/features/backup/status';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { clearUpgradeSnapshot } from '@/data/upgradeSnapshot';
import { deviceTimeZone } from '@/domain/dates';
import { CurrencySetup, CurrencySwitch } from '@/components/CurrencyTracking';
import { entryAmount, entryCurrency, linesByEntry } from '@/domain/journal';
import { isEssentialCategory } from '@/domain/planning';
import { SCHEMA_VERSION, type Category, type CategoryType, type JournalEntry, type Settings as S } from '@/domain/types';
import { buildItems } from '@/features/transactions/items';
import { categoryLook } from '@/features/transactions/TxList';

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
      <Card><CurrencySetup key={JSON.stringify(s.tracking)} initial={s.tracking} /></Card>
      <Card>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {sel('locale', 'Number and date format', s.locale, [...new Set([s.locale, ...LOCALES])].map((l) => [l, l]), (v) => void save({ locale: v }))}
          {tzs.length
            ? sel('tz', 'Time zone', s.timeZone, [...new Set([s.timeZone, ...tzs])].map((z) => [z, z.replace(/_/g, ' ')]), (v) => void save({ timeZone: v }), `Decides what “today” is. This device: ${deviceTimeZone()}.`)
            : <Field label="Time zone" htmlFor="tz"><input id="tz" className="input" defaultValue={s.timeZone} onBlur={(e) => void save({ timeZone: e.target.value })} /></Field>}
          {sel('week', 'Weeks start on', s.weekStartsOn, [[0, 'Sunday'], [1, 'Monday'], [6, 'Saturday']], (v) => void save({ weekStartsOn: Number(v) }))}
          {sel('month', 'Months start on day', s.monthStartDay, Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)] as [number, string]), (v) => void save({ monthStartDay: Number(v) }), 'Reports and budgets use this. Safe to spend follows your payday below.')}
        </div>
      </Card>
      <div id="payday" className="scroll-mt-4"><CurrencySwitch /><PaydayCard key={L.base} /></div>
      <CushionCard key={L.base} />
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
      <Card title="Backup & sync"><SyncStatusPanel showLink /></Card>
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

/** Built-in spending categories grouped as in the mockup; custom ones join "Other". */
const CATEGORY_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Everyday', ids: ['sys-groceries', 'sys-dining', 'sys-transport', 'sys-shopping', 'sys-health', 'sys-personal', 'sys-entertainment'] },
  { title: 'Home and bills', ids: ['sys-housing', 'sys-utilities', 'sys-household', 'sys-subscriptions', 'sys-interest', 'sys-fees'] },
];

function CategoryRow({ c, count, open, onToggle }: { c: Category; count: number; open: boolean; onToggle: () => void }) {
  const { toast } = useUI();
  const [name, setName] = useState(c.name);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save.', { tone: 'error' }); }
  };
  const essential = isEssentialCategory(c);
  return (
    <li className="border-t border-line first:border-t-0">
      <button type="button" className="flex min-h-[60px] w-full items-center gap-3.5 text-left active:opacity-70" aria-expanded={open} onClick={onToggle}>
        <span className={`tone-${categoryTone(c)} size-3.5 flex-none rounded-full bg-[var(--tone-dot)] ${c.isArchived ? 'opacity-40' : ''}`} aria-hidden />
        <span className={`min-w-0 flex-1 break-words text-[17px] ${c.isArchived ? 'muted line-through' : ''}`}>{c.name}</span>
        <span className="muted tnum text-[14px]" aria-label={`${count} this month`}>{count}</span>
        <ChevronRight className={`size-4 flex-none text-ink2 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="flex flex-col gap-3 pb-4">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => repo.renameCategory(getDb(), c.id, name), 'Renamed'); }}>
            <input className="input" aria-label="Category name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={!name.trim() || name.trim() === c.name}>Save</button>
          </form>
          {c.type === 'expense' && (
            <Switch label="Essential spending" hint={c.systemKey ? 'Used for debt reports. Essential spending sets your emergency-fund target.' : 'Has to be paid (rent, groceries…). It sets your emergency-fund target.'}
              checked={essential} onChange={(v) => void act(() => repo.setCategoryEssential(getDb(), c.id, v), v ? `${c.name} marked essential` : `${c.name} is no longer essential`)} />
          )}
          <button type="button" className="btn justify-start" onClick={() => void act(() => repo.setCategoryArchived(getDb(), c.id, !c.isArchived), c.isArchived ? 'Category restored' : 'Category archived')}>
            {c.isArchived ? <><ArchiveRestore className="size-4" aria-hidden />Restore {c.name}</> : <><Archive className="size-4" aria-hidden />Archive {c.name}</>}
          </button>
        </div>
      )}
    </li>
  );
}

export function Categories() {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<CategoryType>('expense');
  const [name, setName] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const month = L.today.slice(0, 7);
  // How many of this month's entries use each category.
  const counts = useMemo(() => {
    const inMonth = new Set(L.state.entries.filter((e) => !e.deletedAt && e.date.slice(0, 7) === month).map((e) => e.id));
    const seen = new Map<string, Set<string>>();
    for (const p of L.state.postings) if (p.ledgerKind === 'category' && inMonth.has(p.entryId)) seen.set(p.ledgerId, (seen.get(p.ledgerId) ?? new Set()).add(p.entryId));
    return new Map([...seen].map(([id, set]) => [id, set.size]));
  }, [L.state.entries, L.state.postings, month]);
  const live = L.state.categories.filter((c) => !c.isArchived).sort((a, b) => a.sortOrder - b.sortOrder);
  const grouped = new Set(CATEGORY_GROUPS.flatMap((g) => g.ids));
  const groups = [
    ...CATEGORY_GROUPS.map((g) => ({ title: g.title, list: live.filter((c) => c.type === 'expense' && g.ids.includes(c.id)) })),
    { title: 'Other spending', list: live.filter((c) => c.type === 'expense' && !grouped.has(c.id)) },
    { title: 'Money in', list: live.filter((c) => c.type === 'income') },
    { title: 'Archived', list: L.state.categories.filter((c) => c.isArchived) },
  ].filter((g) => g.list.length);
  const add = async () => {
    try { await repo.addCategory(getDb(), name, type); toast('Category added'); setName(''); setAdding(false); }
    catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save.', { tone: 'error' }); }
  };
  return (
    <Page title="Categories" back="/more" action={<HeaderAdd onClick={() => setAdding((v) => !v)} />} subtitle={`${live.length} categories · ${fmt.date(L.today, 'monthName')} counts`}>
      {adding && (
        <Card title="New category">
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <Segmented label="Category type" value={type} onChange={setType} options={[{ value: 'expense', label: 'Spending' }, { value: 'income', label: 'Money in' }]} />
            <div className="flex gap-2">
              <label className="sr-only" htmlFor="newcat">New category name</label>
              <input id="newcat" className="input" placeholder="Name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
              <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Add</button>
            </div>
          </form>
        </Card>
      )}
      {groups.map((g) => (
        <section key={g.title} className="flex flex-col gap-3">
          <SectionTitle title={g.title} aside={<span className="tnum">{g.list.length}</span>} />
          <ul className="card py-0">
            {g.list.map((c) => <CategoryRow key={c.id} c={c} count={counts.get(c.id) ?? 0} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} />)}
          </ul>
        </section>
      ))}
      <p className="muted px-1 text-[13px]">Tap a category to rename it, mark it essential or archive it. Archived categories stay on past entries but aren’t offered for new ones.</p>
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
  const items = new Map(buildItems(L, { includeDeleted: true }).map((i) => [i.entry.id, i]));
  return (
    <Page title="Recently deleted" back="/more" subtitle="Kept until you delete them for good">
      {deleted.length ? (
        <>
          <div className="card py-0">
            {deleted.map((e) => {
              const it = items.get(e.id);
              const look = it ? categoryLook(L, it) : undefined;
              const Icon = look?.icon ?? Trash2;
              const l = lines.get(e.id) ?? [];
              return (
                <div key={e.id} className="flex flex-col gap-3 border-t border-line py-[18px] first:border-t-0">
                  <div className="flex items-center gap-3.5">
                    <span className="grid size-[46px] flex-none place-items-center rounded-[15px] bg-chip text-ink2"><Icon className="size-5" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[17px] font-semibold">{it?.title ?? 'Entry'}</span>
                      <span className="muted mt-0.5 block text-[14px]">{fmt.date(e.date, 'short')} · deleted {fmt.date((e.deletedAt as string).slice(0, 10), 'short')}</span>
                    </span>
                    <span className="tnum flex-none text-[16px] font-semibold">{it?.sign ?? ''}{fmt.money(it?.amountMinor ?? entryAmount(e, l), it?.currency ?? entryCurrency(e, l))}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="muted text-[13px]">Left out of every total</span>
                    <button type="button" className="flex min-h-[38px] items-center gap-1.5 rounded-full bg-accent-t px-4 text-[15px] font-semibold text-selected-ink active:opacity-70 disabled:opacity-50" disabled={action.busy} onClick={() => void action.run(() => restore(e))} aria-label={`Restore ${it?.title ?? 'entry'}`}>Restore</button>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="muted flex items-start gap-3 px-1.5 text-[14px] leading-normal"><RotateCcw className="mt-0.5 size-[18px] flex-none" aria-hidden />Restoring puts a transaction back in every total it was part of, including budgets and Safe to spend.</p>
          <button type="button" className="btn btn-danger w-full" disabled={action.busy} onClick={() => void action.run(async () => {
            if (await confirm({ title: `Delete ${deleted.length === 1 ? 'this' : `all ${deleted.length}`} for good?`, message: 'They can’t be restored afterwards. Everything else is unaffected.', confirmLabel: 'Delete permanently', danger: true })) {
              const n = await repo.purgeDeleted(getDb());
              toast(`${n} ${n === 1 ? 'entry' : 'entries'} permanently deleted`);
            }
          })}>Delete all now</button>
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
          <li>Your financial records are stored in this browser’s database on this device. They leave it only if you connect your own Google Sheet in Backup & sync, and then they go only to your own Apps Script, Sheet and Drive. The Sheet copy is readable in your Google account; Drive backups are encrypted on this device first.</li>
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
