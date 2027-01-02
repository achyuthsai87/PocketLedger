import { OfflineScanner } from './OfflineScanner';
import { ManageTags } from './ManageTags';
import { setKeypadPreference, useKeypadPreference } from '@/components/AmountInput';
import { updateTools, useTools, resetTools } from '@/app/deviceTools';
import { useTabOrder, chooseTabOrder, tabOrders } from '@/app/tabOrder';
import { clearSessionState } from '@/app/sessionState';
import { forgetPushDevice } from '@/app/PushControls';
import { useAction } from '@/app/useAction';
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clearTrace, onTrace, setTracing, traceLines, traceText, tracing } from '@/app/trace';
import { useNavigate, useSearchParams } from 'react-router';
import { Tags, Archive, ArchiveRestore, Bell, CalendarDays, ChevronRight, Coins, DatabaseBackup, Globe, Lock, PlayCircle, UserRound, Download, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Tour } from '@/features/onboarding/Tour';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { useUpdates } from '@/app/updates';
import { Card, EmptyState, Field, HeaderAdd, ListLink, Page, SectionTitle, Segmented, StatusBadge, Switch } from '@/components/ui';
import { CushionCard, PaydayCard } from './PaydayCard';
import { SYNC_LABEL } from '@/features/backup/status';
import { useSync } from '@/app/sync';
import { describePaySchedule, readCushions, readPaySchedule } from '@/domain/payday';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { clearUpgradeSnapshot } from '@/data/upgradeSnapshot';
import { deviceTimeZone } from '@/domain/dates';
import { CurrencySetup, CurrencySwitch } from '@/components/CurrencyTracking';
import { entryAmount, entryCurrency, linesByEntry } from '@/domain/journal';
import { CategoryEditor } from '@/components/CategoryEditor';
import { CategoryGlyph } from '@/components/categoryIcons';
import { SCHEMA_VERSION, type Category, type JournalEntry, type Settings as S } from '@/domain/types';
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

type SectionId = 'name' | 'currency' | 'region' | 'payday' | 'cushion' | 'reminders' | 'updates';
const SECTION_TITLE: Record<SectionId, string> = {
  name: 'Your name', currency: 'Currency', region: 'Dates and numbers', payday: 'Payday', cushion: 'Cushion',
  reminders: 'Due soon warning', updates: 'App updates',
};

/** Settings is a list of rows, as in the mockup; each row opens its own page (`?section=`). */
export function Settings() {
  const [search] = useSearchParams();
  const section = search.get('section') as SectionId | null;
  if (search.get('section') === 'tags') return <ManageTags />;
  if (search.get('section') === 'appearance') return <SettingsIndex appearance />;
  return section && section in SECTION_TITLE ? <SettingsSection id={section} /> : <SettingsIndex />;
}

function DeviceAppearance() {
  const order = useTabOrder();
  const {tabs}=useTools();
  const keypad = useKeypadPreference();
  const label: Record<string,string> = { '/transactions':'Activity', '/budget':'Planning', '/analytics':'Analytics','/accounts':'Accounts','/people':'People & IOUs','/recurring':'Bills' };
  const [accent,setAccent] = useState(document.documentElement.dataset.accent || 'violet');
  const [start,setStart] = useState(() => {
    try { return localStorage.getItem('pl-start') || '/'; } catch { return '/'; }
  });
  const {toast} = useUI();
  function store(key:string,value:string) {
    try { localStorage.setItem(key,value); } catch { toast('This browser could not save your preference.'); }
  }
  return <div className="mt-4 space-y-3">
    <Switch label="Calculator keypad" hint="Tap an amount to calculate it. Turn off to use your device keyboard." checked={keypad}
      onChange={enabled => {
        try { setKeypadPreference(enabled); } catch { toast('Could not save your keypad preference.'); }
      }} />
    <label className="block">Accent color
      <select className="input" value={accent} onChange={e => {
        setAccent(e.target.value);
        document.documentElement.dataset.accent = e.target.value;
        store('pl-accent',e.target.value);
      }}>
        <option value="violet">Violet</option><option value="teal">Teal</option><option value="blue">Blue</option>
      </select>
    </label>
    <label className="block">Tab order after Home
      <select className="input" value={order.join(',')} onChange={e => {
        try { updateTools({tabs:undefined}); chooseTabOrder(e.target.value); } catch { toast('Could not save your preferred tab.'); }
      }}>
        {tabOrders.map(paths => <option key={paths.join(',')} value={paths.join(',')}>{paths.map(path => label[path]).join(' · ')}</option>)}
      </select>
    </label>
    <details>
      <summary className="py-3 font-semibold">Customize individual tabs</summary>
      {(tabs??order).map((path,i)=><label className="block" key={i}>Tab {i+2}
        <select className="input" value={path} onChange={e=>{
          const next=[...(tabs??order)];
          const swap=next.indexOf(e.target.value);
          if(swap>=0)next[swap]=path;
          next[i]=e.target.value;
          updateTools({tabs:next});
        }}>{Object.entries(label).map(([route,name])=><option key={route} value={route}>{name}</option>)}</select>
      </label>)}
      <button className="btn" onClick={()=>updateTools({tabs:undefined})}>Use standard tabs</button>
    </details>
    <label className="block">Opening screen on this device
      <select className="input" value={start} onChange={e => {
        setStart(e.target.value);
        store('pl-start',e.target.value);
      }}>
        <option value="/">Home</option><option value="/transactions">Activity</option><option value="/budget">Planning</option><option value="/analytics">Analytics</option>
      </select>
    </label>
  </div>;
}

function SettingsIndex({ appearance = false }: { appearance?: boolean }) {
  const L = useLedger();
  const fmt = useFmt();
  const { toast } = useUI();
  const s = L.settings;
  const sync = useSync();
  const save = async (patch: Partial<S>) => {
    try {
      await repo.updateSettings(getDb(), patch);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Couldn’t save that setting.', { tone: 'error' });
    }
  };
  const pay = readPaySchedule(s.payday);
  const cushion = readCushions(s.cushions)[L.base] ?? 0;
  const currencyName = (() => {
    try { return new Intl.DisplayNames([s.locale], { type: 'currency' }).of(L.base) ?? L.base; } catch { return L.base; }
  })();
  const sample = fmt.money(123456, L.base).replace(/^[^\d]*/, '');
  const mode = s.tracking?.mode === 'separate' ? 'Separate currencies' : s.tracking?.mode === 'together' ? 'Currencies together' : currencyName;
  const syncText = sync.connection ? SYNC_LABEL[sync.syncStatus].text : 'Off';
  const row = (id: SectionId, icon: ReactNode, sub: ReactNode, detail?: ReactNode) =>
    <ListLink to={`/settings?section=${id}`} icon={icon} label={SECTION_TITLE[id]} sub={sub} detail={detail} />;
  const look = <>
      <SectionTitle title="Look" />
      <Card>
        <p className="muted mb-2 text-[15px]">Appearance</p>
        <Segmented label="Theme" value={s.theme} onChange={(v) => void save({ theme: v })} options={[{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        <DeviceAppearance />
        <div className="mt-2"><Switch label="Reduce motion" hint="Fewer animations, whatever the device says" checked={s.reducedMotion === 'reduce'} onChange={(v) => void save({ reducedMotion: v ? 'reduce' : 'system' })} /></div>
      </Card>
  </>;
  if (appearance) return <Page title="Personalization" back="/more">{look}</Page>;
  return (
    <Page title="Settings" back="/more">
      <SectionTitle title="Money" />
      <Card>
        {row('currency', <Coins className="size-5" aria-hidden />, `${mode} · ${sample}`, <span className="font-semibold text-ink">{L.base}</span>)}
        {row('payday', <CalendarDays className="size-5" aria-hidden />, pay ? describePaySchedule(pay, (d) => fmt.date(d, 'weekdayName')) : 'Not set: Safe to spend runs to month end')}
        {row('cushion', <Lock className="size-5" aria-hidden />, 'Kept out of Safe to spend', <span className="font-semibold text-ink tnum">{cushion ? fmt.money(cushion, L.base, { whole: cushion % 100 === 0 }) : 'None'}</span>)}
        <ListLink to="/settings?section=tags" icon={<Tags className="size-5" aria-hidden />} label="Manage Tags" sub="Rename, merge or delete tags" />
        {row('region', <Globe className="size-5" aria-hidden />, `${s.locale} · ${s.timeZone.replace(/_/g, ' ')}`)}
      </Card>
      <SectionTitle title="Reminders" />
      <Card>
        {row('reminders', <Bell className="size-5" aria-hidden />, `${s.reminderLeadDays} day${s.reminderLeadDays === 1 ? '' : 's'} before · shown in the app`)}
      </Card>
      {look}
      <SectionTitle title="You and your data" />
      <OfflineScanner />
      <Card>
        {row('name', <UserRound className="size-5" aria-hidden />, s.ownerName?.trim() || 'Used to greet you')}
        <ListLink to="/backup" icon={<DatabaseBackup className="size-5" aria-hidden />} label="Backup & sync" sub={sync.connection ? `Sheet sync: ${syncText}` : 'Sheet sync and Drive backups are off'} />
        {row('updates', <RefreshCw className="size-5" aria-hidden />, `Version ${__APP_VERSION__}`)}
      </Card>
      <p className="muted flex gap-2 px-1 text-[15px]"><Lock className="mt-0.5 size-4 flex-none" aria-hidden />The cushion is money Safe to spend never offers you. Leave it empty to turn it off.</p>
    </Page>
  );
}

function SettingsSection({ id }: { id: SectionId }) {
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
  const sel = (fid: string, label: string, value: string | number, options: [string | number, string][], onChange: (v: string) => void, hint?: string) => (
    <Field label={label} htmlFor={fid} hint={hint}>
      <select id={fid} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
  return (
    <Page title={SECTION_TITLE[id]} back="/settings">
      {id === 'name' && <NameCard titled={false} />}
      {id === 'currency' && <><Card><CurrencySetup key={JSON.stringify(s.tracking)} initial={s.tracking} /></Card><CurrencySwitch /></>}
      {id === 'region' && (
        <Card>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {sel('locale', 'Number and date format', s.locale, [...new Set([s.locale, ...LOCALES])].map((l) => [l, l]), (v) => void save({ locale: v }))}
            {tzs.length
              ? sel('tz', 'Time zone', s.timeZone, [...new Set([s.timeZone, ...tzs])].map((z) => [z, z.replace(/_/g, ' ')]), (v) => void save({ timeZone: v }), `Decides what “today” is. This device: ${deviceTimeZone()}.`)
              : <Field label="Time zone" htmlFor="tz"><input id="tz" className="input" defaultValue={s.timeZone} onBlur={(e) => void save({ timeZone: e.target.value })} /></Field>}
            {sel('week', 'Weeks start on', s.weekStartsOn, [[0, 'Sunday'], [1, 'Monday'], [6, 'Saturday']], (v) => void save({ weekStartsOn: Number(v) }))}
            {sel('month', 'Months start on day', s.monthStartDay, Array.from({ length: 28 }, (_, i) => [i + 1, String(i + 1)] as [number, string]), (v) => void save({ monthStartDay: Number(v) }), 'Reports and budgets use this. Safe to spend follows your payday.')}
          </div>
        </Card>
      )}
      {id === 'payday' && <><CurrencySwitch /><PaydayCard key={L.base} titled={false} /></>}
      {id === 'cushion' && <><CurrencySwitch /><CushionCard key={L.base} titled={false} /></>}
      {id === 'reminders' && (
        <Card>
          {sel('lead', 'Payment “due soon” warning', s.reminderLeadDays, [1, 2, 3, 5, 7, 10, 14].map((d) => [d, `${d} day${d > 1 ? 's' : ''} before`]), (v) => void save({ reminderLeadDays: Number(v) }), 'Reminders appear in the app when you open it.')}
        </Card>
      )}
      {id === 'updates' && <><UpdatesCard titled={false} /><TraceCard /></>}
    </Page>
  );
}

export function NameCard({ titled = true }: { titled?: boolean } = {}) {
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
    <Card title={titled ? 'You' : undefined}>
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
function UpdatesCard({ titled = true }: { titled?: boolean }) {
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
    <Card title={titled ? 'App updates' : undefined} action={u.ready ? <StatusBadge tone="warn">Update ready</StatusBadge> : undefined}>
      <p className="text-sm">PocketLedger version {__APP_VERSION__} · build {__BUILD_ID__}</p>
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

/** Diagnostic log for problems seen only on a phone: record, reproduce, then share the text. */
function TraceCard() {
  const { toast } = useUI();
  const on = useSyncExternalStore(onTrace, tracing);
  const count = useSyncExternalStore(onTrace, () => traceLines().length);
  const share = async () => {
    const text = traceText();
    try {
      if (navigator.share) {
        await navigator.share({ title: 'PocketLedger diagnostic log', text });
        return;
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Log copied');
    } catch {
      toast('Couldn’t copy the log.', { tone: 'error' });
    }
  };
  return (
    <Card title="Diagnostic log">
      <Switch label="Record a diagnostic log" hint="Logs taps, screen changes, sheets, slow frames and the pull-down gesture on this device. No amounts, names or notes." checked={on} onChange={setTracing} />
      <p className="muted mt-2 text-[13px]" aria-live="polite">{on ? `Recording · ${count} lines. Do what goes wrong, then come back here.` : count ? `${count} lines kept.` : 'Turn it on, do what goes wrong, then share the log.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={!count} onClick={() => void share()}>Share or copy log</button>
        <button type="button" className="btn" disabled={!count} onClick={() => { clearTrace(); toast('Log cleared'); }}>Clear</button>
      </div>
    </Card>
  );
}

/** Built-in spending categories grouped as in the mockup; custom ones join "Other". */
const CATEGORY_GROUPS: { title: string; ids: string[] }[] = [
  { title: 'Everyday', ids: ['sys-groceries', 'sys-dining', 'sys-transport', 'sys-shopping', 'sys-health', 'sys-personal', 'sys-entertainment'] },
  { title: 'Home and bills', ids: ['sys-housing', 'sys-utilities', 'sys-household', 'sys-subscriptions', 'sys-interest', 'sys-fees'] },
];

function CategoryRow({ c, count, open, onToggle }: { c: Category; count: number; open: boolean; onToggle: () => void }) {
  const { toast, confirm } = useUI();
  const { state, toneOf } = useLedger();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState('');
  const choices = state.categories.filter(x => x.type === c.type && x.id !== c.id && !x.isArchived && !x.systemKey);
  async function remove() {
    try {
      const { count, signature } = await repo.previewCategoryRemoval(getDb(), c.id);
      const to = choices.find(x => x.id === target);
      if (count && !to) { setMoving(true); return; }
      const message = count
        ? `Move ${count} transaction${count === 1 ? '' : 's'} to ${to!.name} across all currencies, including recently deleted entries. This changes past category reports and budgets. No transactions will be deleted. This can’t be undone.`
        : 'This unused category will be permanently deleted.';
      if (!await confirm({ title: `Delete ${c.name}?`, message, confirmLabel: count ? 'Move and delete' : 'Delete permanently', danger: true })) return;
      await repo.removeCategory(getDb(), c.id, signature, to?.id);
      toast('Category deleted');
    } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t delete category.', { tone: 'error' }); }
  }
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t save.', { tone: 'error' }); }
  };
  return (
    <li className="border-t border-line first:border-t-0">
      <button type="button" className="flex min-h-[60px] w-full items-center gap-3.5 text-left active:opacity-70" aria-expanded={open} onClick={onToggle}>
        <span className={`tone-${toneOf(c.id)} grid size-9 shrink-0 place-items-center rounded-xl bg-[var(--tone-bg)] text-[var(--tone-ink)]`}><CategoryGlyph iconKey={c.iconKey} /></span>
        <span className={`min-w-0 flex-1 break-words text-[17px] ${c.isArchived ? 'muted line-through' : ''}`}>{c.parentCategoryId && state.categories.find(x=>x.id===c.parentCategoryId)?.name + ' › '}{c.name}</span>
        <span className="muted tnum text-[15px]" aria-label={`${count} this month`}>{count}</span>
        <ChevronRight className={`size-4 flex-none text-ink2 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="flex flex-col gap-3 pb-4">
          <button type="button" className="btn justify-start" onClick={() => setEditing(true)}>Edit category</button>
          {editing && <CategoryEditor category={c} onClose={() => setEditing(false)} />}
          {!c.isSystem && !c.systemKey && <>
            {moving && <label className="text-sm">Move existing transactions before deleting
              <select className="input" value={target} onChange={e => setTarget(e.target.value)}>
                <option value="">Choose another category</option>
                {choices.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>}
            <button type="button" className="btn justify-start text-bad" onClick={remove}><Trash2 className="size-4" aria-hidden />Delete category</button>
          </>}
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
  const [adding, setAdding] = useState(false);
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
  return (
    <Page title="Categories" back="/more" action={<HeaderAdd onClick={() => setAdding((v) => !v)} />} subtitle={`${live.length} categories · ${fmt.date(L.today, 'monthName')} counts`}>
      {adding && <CategoryEditor onClose={() => setAdding(false)} />}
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
                      <span className="muted mt-0.5 block text-[15px]">{fmt.date(e.date, 'short')} · deleted {fmt.date((e.deletedAt as string).slice(0, 10), 'short')}</span>
                    </span>
                    <span className="tnum flex-none text-[17px] font-semibold">{it?.sign ?? ''}{fmt.money(it?.amountMinor ?? entryAmount(e, l), it?.currency ?? entryCurrency(e, l))}</span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="muted text-[13px]">Left out of every total</span>
                    <button type="button" className="flex min-h-[38px] items-center gap-1.5 rounded-full bg-accent-t px-4 text-[15px] font-semibold text-selected-ink active:opacity-70 disabled:opacity-50" disabled={action.busy} onClick={() => void action.run(() => restore(e))} aria-label={`Restore ${it?.title ?? 'entry'}`}>Restore</button>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="muted flex items-start gap-3 px-1.5 text-[15px] leading-normal"><RotateCcw className="mt-0.5 size-[18px] flex-none" aria-hidden />Restoring puts a transaction back in every total it was part of, including budgets and Safe to spend.</p>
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
  const L = useLedger();
  const [touring, setTouring] = useState(false);
  const owner = (L.settings.ownerName ?? '').trim();
  return (
    <Page title="Privacy & about" back="/more">
      {touring && createPortal(<Tour initialName={owner} onDone={name => {
        setTouring(false);
        if (name !== owner) void repo.updateSettings(getDb(), { ownerName: name }).catch(() => toast('Couldn’t save your name. Change it in Settings.', { tone: 'error' }));
      }} />, document.body)}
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
          <div className="row"><dt className="muted">App version</dt><dd>{__APP_VERSION__} · build {__BUILD_ID__}</dd></div>
          <div className="row"><dt className="muted">Database schema</dt><dd>v{SCHEMA_VERSION}</dd></div>
          <div className="row"><dt className="muted">Storage</dt><dd>IndexedDB (this device only)</dd></div>
        </dl>
        <button type="button" className="btn btn-ghost -ml-2 mt-2 min-h-11 justify-start text-accent" onClick={() => setTouring(true)}><PlayCircle className="size-4" aria-hidden />Take the tour</button>
      </Card>
      <Card title="Erase all data">
        <p className="muted text-sm">Permanently deletes every account, entry, statement, category change and setting on this device, disconnects Google here and turns off phone reminders. Your Google Sheet, Drive backups and any backup files you saved are not affected.</p>
        <button type="button" className="btn btn-danger mt-3" disabled={action.busy} onClick={() => void action.run(async () => {
          if (await confirm({ title: 'Erase everything?', message: 'This can’t be undone. Export a backup first if you might need this data.', confirmLabel: 'Erase all data', danger: true, requireText: 'DELETE' })) {
            await forgetPushDevice();
            await repo.clearAllData(getDb());
            clearSessionState();
            resetTools();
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
