import { quickFeedback } from './haptics';
import { useFormViewport } from './formViewport';
import { useDailyRates } from './rates';
import { People } from '@/features/accounts/People';
import { Tools, Capture } from '@/features/settings/Tools';
import { Investments } from '@/features/analytics/InvestmentsCard';
import { RuleSheet } from '@/features/recurring/RuleSheet';
import { GoalSheet } from '@/features/budget/GoalSheet';
import { ReceiptScanner } from '@/features/transactions/Receipt';
import { QuickActions } from '@/features/transactions/QuickActions';
import { useTools } from './deviceTools';
import { useTabOrder } from './tabOrder';
import { KeypadPreference, useKeypadPreference } from '@/components/AmountInput';
import { useDockSlide } from './useDockSlide';
import { clearDraft, recoverDraft } from './draft';
import { onSessionReset, rememberPositions, savedOffset, useAnalyticsView, useBudgetTab } from './sessionState';
import { useBackHistory } from './backDismiss';
import { PreviousRoute, RouteTracker, type RouteTrail } from './routeHistory';
import { inYou, PushRouter } from './pushRouter';
import { usePaymentPush } from "./PushControls";
import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react';
import { SheetOpen } from './sheetOpen';
import { NavLink, Route, Routes, useLocation, useNavigationType } from 'react-router';
import { MotionConfig } from 'motion/react';
import { downloadBackup } from '@/features/backup/actions';
import { todayIn } from '@/domain/dates';
import { Users, Landmark, CalendarDays, ArrowLeftRight, ChartNoAxesColumn, ChartPie, House, Plus } from 'lucide-react';
import { LedgerProvider, useLedger } from './ledger';
import { UIProvider, useUI, type SheetSpec } from './ui';
import { ConfirmHost, Toaster } from '@/components/ui';
import { requestPersistentStorage } from '@/data/db';
import { Home } from '@/features/home/Home';
import { Activity } from '@/features/activity/Activity';
import { Analytics } from '@/features/analytics/Analytics';
import { Budget } from '@/features/budget/Budget';
import { More, YouSheet } from '@/features/more/More';
import { Notifications } from '@/features/notifications/Notifications';
import { Accounts, CreditCards } from '@/features/accounts/Accounts';
import { AccountDetail } from '@/features/accounts/AccountDetail';
import { AccountSheet } from '@/features/accounts/AccountSheet';
import { HoldingSheet } from '@/features/accounts/HoldingSheet';
import { AdjustSheet, StatementSheet } from '@/features/accounts/StatementSheet';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { EntrySheet } from '@/features/transactions/EntrySheet';
import { TxDetail } from '@/features/transactions/TxDetail';
import { UpdatePrompt } from './UpdatePrompt';
import { ReminderPopup } from './ReminderPopup';
import { UpdateProvider } from './updates';
import { SyncProvider } from './sync';
import { geometry, trace, tracing } from './trace';
import { hideSplash, rememberLookForLaunch, rememberPlace, scrollToRestore } from './splash';
import { pathOfHash, ScrollMemory, TAB_PATHS } from './scrollMemory';

// Screens split into their own files (all precached, so they still open offline). Each is fetched in
// the background soon after start, and once fetched it renders straight away: a screen that had to
// wait on its code showed "Loading…" in place of the whole page for a moment, a flash on first open.
type Loader = () => Promise<ComponentType>;
const preloads: Loader[] = [];
function screen(load: Loader) {
  let ready: ComponentType | undefined;
  const fetchOnce = () => load().then((c) => (ready = c));
  preloads.push(fetchOnce);
  const Lazy = lazy(() => fetchOnce().then((c) => ({ default: c })));
  return function Screen() {
    const Ready = ready;
    return Ready ? <Ready /> : <Lazy />;
  };
}
/** Fetches every split screen once, so opening one later never waits. */
function preloadScreens() { for (const load of preloads) void load().catch(() => undefined); }
const settings = () => import('@/features/settings/Settings');
const BackupSync = screen(() => import('@/features/backup/BackupSync').then((m) => m.default));
const Settings = screen(() => settings().then((m) => m.Settings));
const Categories = screen(() => settings().then((m) => m.Categories));
const Deleted = screen(() => settings().then((m) => m.Deleted));
const About = screen(() => settings().then((m) => m.About));
const Books = screen(() => import('@/features/books/Books').then((m) => m.Books));
const Planner = screen(() => import('@/features/debt/Planner').then((m) => m.Planner));
const Recurring = screen(() => import('@/features/recurring/Recurring').then((m) => m.Recurring));
const VerifyStatements = screen(() => import('@/features/accounts/VerifyStatements').then(m => m.default));
const DebtOverview = screen(() => import('@/features/debt/DebtOverview').then((m) => m.DebtOverview));
const Loading = () => <p className="muted p-4" role="status">Loading…</p>;

const TABS = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/transactions', label: 'Activity', icon: ArrowLeftRight },
  { to: '/analytics', label: 'Analytics', icon: ChartNoAxesColumn },
  { to: '/budget', label: 'Planning', icon: ChartPie },
  { to: '/accounts', label:'Accounts', icon:Landmark },
  { to: '/people', label:'IOUs', icon:Users },
  { to: '/recurring', label:'Bills', icon:CalendarDays },
] as const;

function Resume({ onboarded }: { onboarded: boolean }) {
  const { state } = useLedger();
  const { openSheet, sheet, toast } = useUI();
  const [ready, setReady] = useState(false);
  const checked = useRef(false);
  useLayoutEffect(() => {
    if (checked.current) return;
    checked.current = true;
    if (onboarded && document.documentElement.dataset.launch === 'resume') {
      const result = recoverDraft(state);
      if (result && 'draft' in result) {
        openSheet({ kind: 'entry', restored: result.draft, editId: result.draft.editId });
      } else if (result) {
        clearDraft();
        toast(result.notice);
      }
    } else clearDraft();
    setReady(true);
  }, [onboarded, openSheet, state, toast]);
  return ready && onboarded ? <ReminderPopup blocked={!!sheet} /> : null;
}

function SheetHost() {
  const { sheet, closeSheet } = useUI();
  const [shown, setShown] = useState<SheetSpec | null>(sheet);
  // Every opening is a new sheet, even with the same settings: reopening Add while the last one is
  // still sliding away must start empty, not bring back what was just discarded.
  const [opening, setOpening] = useState(0);
  // Adopt a newly opened sheet during render; clear it only after the exit animation.
  if (sheet && sheet !== shown) { setShown(sheet); setOpening((n) => n + 1); }
  useEffect(() => {
    if (sheet) return;
    const t = window.setTimeout(() => setShown(null), 320);
    return () => window.clearTimeout(t);
  }, [sheet]);
  if (!shown) return null;
  const key = `${opening}:${JSON.stringify(shown)}`;
  const body = (() => {
    switch (shown.kind) {
      case 'goal': return <GoalSheet key={key} id={shown.id} onClose={closeSheet} />;
      case 'rule': return <RuleSheet subscription={shown.subscription} seed={shown.seed} key={key} onClose={closeSheet} />;
      case 'scan': return sheet ? <ReceiptScanner key={key} initial={shown.camera} accountId={shown.accountId} /> : null;
      case 'quick': return <QuickActions key={key} anchor={shown.anchor} onClose={closeSheet} />;
      case 'entry': return <EntrySheet key={key} restored={shown.restored} init={shown.init} editId={shown.editId} onClose={closeSheet} />;
      case 'tx': return <TxDetail key={key} id={shown.id} onClose={closeSheet} />;
      case 'account': return <AccountSheet setup={shown.setup} key={key} id={shown.id} presetType={shown.presetType} onClose={closeSheet} />;
      case 'statement': return <StatementSheet key={key} accountId={shown.accountId} id={shown.id} onClose={closeSheet} />;
      case 'holding': return <HoldingSheet key={key} accountId={shown.accountId} id={shown.id} onClose={closeSheet} />;
      case 'adjust': return <AdjustSheet key={key} accountId={shown.accountId} onClose={closeSheet} />;
      case 'you': return <YouSheet returning={shown.returning} key={key} onClose={closeSheet} />;
    }
  })();
  return <SheetOpen.Provider value={!!sheet}>{body}</SheetOpen.Provider>;
}

function ThemeSync() {
  const { settings } = useLedger();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && !!mq?.matches);
      root.dataset.theme = dark ? 'dark' : 'light';
      root.dataset.motion = settings.reducedMotion === 'reduce' ? 'reduce' : 'system';
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#0e1017' : '#f4f5f9'));
      // iOS may lay the app out again after the status bar colour changes: record where things end up.
      if (tracing()) window.setTimeout(() => trace('geometry', geometry()), 700);
    };
    rememberLookForLaunch(settings.theme, settings.reducedMotion);
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [settings.theme, settings.reducedMotion]);
  return null;
}

function AddButton({ className = '', dock = false }: { className?: string; dock?: boolean }) {
  const { openSheet } = useUI();
  const { state, settings, base } = useLedger();
  const path = useLocation().pathname;
  const account = state.accounts.find(a => !a.isArchived && path === '/accounts/' + a.id && (settings.tracking?.mode !== 'separate' || a.currencyCode === base));
  const quick = (button: HTMLButtonElement, pointer?:{id:number;x:number;y:number}) => {
    const rect = button.getBoundingClientRect();
    openSheet({kind:'quick', anchor:{x:rect.left+rect.width/2,y:rect.top+rect.height/2,pointer,accountId:account?.id}});
  };
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const start = useRef({x:0,y:0});
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return (
    <button data-add type="button" className={`glass-tint grid place-items-center rounded-full transition-transform active:scale-95 ${className}`}
      aria-label="Add a transaction" aria-description={dock ? 'Tap for expense, hold for quick actions' : 'Quick actions'} aria-haspopup="dialog"
      aria-keyshortcuts={dock ? 'ArrowDown Shift+Enter' : undefined}
      onKeyDown={e => {
        if (dock && !e.repeat && (e.key === 'ArrowDown' || (e.key === 'Enter' && e.shiftKey))) {
          e.preventDefault();
          quick(e.currentTarget);
        }
      }}
      onPointerDown={e=>{
        if (!e.isPrimary || e.button !== 0) return;
        const button = e.currentTarget;
        const pointer = {id:e.pointerId,x:e.clientX,y:e.clientY};
        button.setPointerCapture(pointer.id);
        start.current = pointer;
        held.current = false;
        const show = () => {
          held.current = true;
          quickFeedback('open');
          quick(button, pointer);
        };
        if (dock) timer.current = window.setTimeout(show, 300);
        else show();
      }}
      onPointerMove={e=>{
        if (dock && e.currentTarget.hasPointerCapture(e.pointerId) &&
          Math.hypot(e.clientX-start.current.x,e.clientY-start.current.y)>10) held.current = true;
      }}
      onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onContextMenu={e=>e.preventDefault()}
      onClick={e=>{
        if (e.detail && held.current) return;
        if (!dock || e.shiftKey) return quick(e.currentTarget);
        if (!state.accounts.some(a=>!a.isArchived && (settings.tracking?.mode!=='separate'||a.currencyCode===base)))
          return openSheet({kind:'account'});
        openSheet({kind:'entry',init:{mode:'expense',manual:true}});
      }}>
      <Plus className="size-7" aria-hidden />
    </button>
  );
}

function TabLink({ tab: t, onTap }: { tab: (typeof TABS)[number]; onTap: (event: MouseEvent<HTMLAnchorElement>, to: string) => void }) {
  return (
    <NavLink replace onClick={event => onTap(event, t.to)} to={t.to} end={'end' in t}
      draggable={false} className="dock-tab">
      {({ isActive }) => (<><t.icon className="size-6" strokeWidth={isActive ? 2.2 : 1.8} aria-hidden /><span>{t.label}</span></>)}
    </NavLink>
  );
}

function Shell() {
  useFormViewport();
  const keypad = useKeypadPreference();
  usePaymentPush();
  const dockSlide = useDockSlide();
  const order = useTabOrder();
  const {tabs}=useTools();
  const ordered = [TABS[0], ...(tabs??order).map(path=>TABS.find(t=>t.to===path)!).filter(Boolean)];
  useBackHistory();
  const closingDetails = useRef(false);
  const previousRoute = useRef<RouteTrail>({
    tabDistance: 0,
    markClosing: () => { closingDetails.current = true; },
  });
  const L = useLedger();
  useDailyRates(L.today,L.base);
  const loc = useLocation();
  useEffect(() => { void requestPersistentStorage(); }, []);
  // Fetch the split screens once the first one is up, so none waits on its code when opened.
  useEffect(() => { const t = window.setTimeout(preloadScreens, 800); return () => window.clearTimeout(t); }, []);
  const { openSheet, closeSheet, sheet } = useUI();
  const youOpen = sheet?.kind === 'you';
  const detailAccount = L.state.accounts.find(a => loc.pathname === '/accounts/' + a.id);
  const hideDock = youOpen || inYou(loc) || !!detailAccount || loc.pathname.startsWith('/accounts/verify');
  const dock = useRef<HTMLElement>(null);
  const wasHidden = useRef(false);
  useLayoutEffect(() => {
    // CSS waits for the full-screen sheet to leave before starting this entrance.
    if (wasHidden.current && !hideDock && dock.current) dock.current.dataset.returning = '';
    wasHidden.current = hideDock;
  }, [hideDock]);
  // Reopen before paint only when Back reaches the exact tab that launched You.
  // The system gesture and the in-app arrow both produce the same POP.
  const lastLocation = useRef(loc);
  const navType = useNavigationType();
  useLayoutEffect(() => {
    const previous = lastLocation.current;
    lastLocation.current = loc;
    if (previous.key === loc.key) return;
    trace('route', `${navType} ${previous.pathname} -> ${loc.pathname}${(loc.state as { fromYou?: boolean } | null)?.fromYou ? ' (from You)' : ''}`);
    if (tracing()) {
      const t = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => trace('drawn', `${loc.pathname} on screen after ${(performance.now() - t).toFixed(0)}ms`)));
    }
    const closing = closingDetails.current;
    closingDetails.current = false;
    if (youOpen) closeSheet();
    else if (!closing && navType === 'POP' && previous.state?.youParent === loc.key) {
      openSheet({ kind: 'you', returning: true });
    }
  }, [loc, navType, youOpen, closeSheet, openSheet]);
  // The route (including section or account) owns its offset, independent of how it was reached.
  const memory = useRef(new ScrollMemory());
  const [budgetTab] = useBudgetTab();
  const [analyticsView] = useAnalyticsView();
  const scrollKey = loc.pathname === '/budget' ? '/budget#' + budgetTab
    : loc.pathname === '/analytics' ? '/analytics#' + analyticsView : loc.pathname + loc.search; // a Settings page and its list keep separate places
  const stopRestore = useRef<(() => void) | null>(null);
  useEffect(() => onSessionReset(() => {
    stopRestore.current?.();
    memory.current = new ScrollMemory();
  }), []);
  function tapTab(event: MouseEvent<HTMLAnchorElement>, to: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (loc.pathname !== to) {
      // A fling can move the scrollport before its next scroll event arrives.
      const main = document.getElementById('main');
      if (main) memory.current.record(scrollKey, main.scrollTop);
      return;
    }
    event.preventDefault();
    stopRestore.current?.();
    memory.current.record(scrollKey, 0);
    const reduce = L.settings.reducedMotion === 'reduce' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('main')?.scrollTo({ top: 0, behavior: reduce ? 'instant' : 'smooth' });
  }
  const firstScreen = useRef(true);
  // Stop recording the moment a different screen is in the page (before the browser can deliver the
  // scroll event that follows the content swap), so that event is never mistaken for the person scrolling.
  useLayoutEffect(() => { memory.current.unsettle(); }, [scrollKey]);
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    const route = loc.pathname + loc.search;
    const onScroll = () => {
      const hash = location.hash;
      if (pathOfHash(hash) + (hash.match(/\?.*/)?.[0] ?? '') === route) memory.current.record(scrollKey, main.scrollTop);
    };
    const capture = () => memory.current.record(scrollKey, main.scrollTop);
    main.addEventListener('pl-before-route', capture);
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      main.removeEventListener('pl-before-route', capture);
      main.removeEventListener('scroll', onScroll);
    };
  }, [loc.pathname, loc.search, scrollKey]);
  // Before paint: a screen that comes back is drawn where you left it, never for a frame at the top first.
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    const path = scrollKey;
    const resumed = firstScreen.current ? scrollToRestore() : 0;
    firstScreen.current = false;
    const target = resumed || memory.current.get(path, savedOffset(path));
    let frame = 0;
    let tries = 0;
    let cancelled = false;
    let pending: MutationObserver | undefined;
    const stop = () => { pending?.disconnect(); cancelled = true; memory.current.settle(path); }; // the person took over: just follow their scrolling
    // The screen may still be filling in (lazy code, charts, data): wait up to ~2s for it to be tall enough.
    stopRestore.current = stop;
    const apply = () => {
      if (cancelled || !main) return;
      const room = main.scrollHeight - main.clientHeight;

      if (target <= room || tries >= 120) {
        pending?.disconnect();
        main.scrollTo?.(0, Math.min(target, Math.max(room, 0)));
        main.dispatchEvent(new Event('pl-scroll-placed')); // the title bar matches the place before paint
        memory.current.settle(path);
        return;
      }
      // Settings rows can finish rendering between commit and the first frame.
      // Restore immediately when they create enough room for the saved offset.
      if (path === '/settings' && !pending) {
        pending = new MutationObserver(() => {
          if (main.scrollHeight - main.clientHeight >= target) {
            cancelAnimationFrame(frame);
            apply();
          }
        });
        pending.observe(main, { childList: true, subtree: true, characterData: true, attributes: true });
      }
      tries += 1;
      frame = requestAnimationFrame(apply);
    };
    if (target > 0) {
      main?.addEventListener('touchstart', stop, { passive: true, once: true });
      main?.addEventListener('wheel', stop, { passive: true, once: true });
      apply();
    } else {
      main?.scrollTo?.(0, 0);
      main?.dispatchEvent(new Event('pl-scroll-placed'));
      memory.current.settle(path);
    }
    return () => { stopRestore.current = null; pending?.disconnect(); cancelled = true; cancelAnimationFrame(frame); main?.removeEventListener('touchstart', stop); main?.removeEventListener('wheel', stop); };
    // Only a different screen re-runs this. Opening or closing a sheet adds or removes a history entry
    // for the same screen: that must leave its scroll alone (it used to move the page behind the sheet).
  }, [scrollKey]);
  useEffect(() => {
    const save = () => {
      const y = document.getElementById('main')?.scrollTop ?? 0;
      memory.current.record(scrollKey, y);
      rememberPlace(memory.current.get(scrollKey, savedOffset(scrollKey)));
      rememberPositions(memory.current.positions());
    };
    const onHide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
    };
  }, [scrollKey]);
  const needsOnboarding = !L.settings.onboarded && L.state.accounts.length === 0 && loc.pathname !== '/backup';
  // The welcome screen and Home share an address: when setup finishes, Home starts at the top, not
  // where the welcome screen was scrolled to.
  const wasOnboarding = useRef(needsOnboarding);
  useLayoutEffect(() => {
    if (wasOnboarding.current && !needsOnboarding) {
      document.getElementById('main')?.scrollTo?.(0, 0);
      memory.current.forget(scrollKey); // the welcome screen's place is not Home's
    }
    wasOnboarding.current = needsOnboarding;
  }, [needsOnboarding, scrollKey]);
  return (
    <MotionConfig reducedMotion={L.settings.reducedMotion === 'reduce' ? 'always' : 'user'}>
      <KeypadPreference.Provider value={keypad}>
      <ThemeSync />
      <div className="app-frame flex h-full">
        {!needsOnboarding && (
          <nav aria-label="Main" className="hidden w-60 flex-none flex-col gap-1 border-r border-line bg-card p-4 lg:flex">
            <p className="px-3 pb-4 pt-2 text-lg font-bold tracking-tight">PocketLedger</p>
            <AddButton className="mb-4 h-12 w-full rounded-2xl" />
            {ordered.map((t) => (
              <NavLink replace onClick={event => tapTab(event, t.to)} key={t.to} to={t.to} end={'end' in t} className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium ${isActive ? 'bg-accent-t text-accent' : 'text-ink2 hover:bg-chip'}`}>
                <t.icon className="size-5" aria-hidden />{t.label}
              </NavLink>
            ))}
            <NavLink replace to="/more" className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium ${isActive ? 'bg-accent-t text-accent' : 'text-ink2 hover:bg-chip'}`}>
              <span className="grid size-5 place-items-center rounded-full bg-btn text-[11px] font-semibold text-btn-ink" aria-hidden>{(L.settings.ownerName?.trim().charAt(0) || '·').toUpperCase()}</span>You
            </NavLink>
          </nav>
        )}
        {/* Keep history across tab changes, but detach the scrolling node with its
            native inertia. Same-tab filters and sheets keep their mounted state. */}
        {!needsOnboarding && <RouteTracker previousRef={previousRoute} />}
        <main key={TAB_PATHS.includes(loc.pathname) ? loc.pathname : 'detail'} id="main" className="relative h-full flex-1 overflow-y-auto">
          {needsOnboarding ? <><Onboarding /><SplashDone /></> : (
            <Suspense fallback={<Loading />}>
            <SplashDone />
            <PreviousRoute.Provider value={previousRoute}><Routes>
              <Route path="/" element={<Home />} />
              <Route path="/transactions" element={<Activity />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/budget" element={<Budget />} />
              <Route path="/more" element={<More />} />
              <Route path="/accounts" element={<Accounts />} />
              <Route path="/accounts/verify/:accountId?" element={<VerifyStatements />} />
              <Route path="/accounts/:id" element={<AccountDetail />} />
              <Route path="/investments" element={<Investments />} />
              <Route path="/cards" element={<CreditCards />} />
              <Route path="/debt" element={<DebtOverview />} />
              <Route path="/planner" element={<Planner />} />
              <Route path="/recurring" element={<Recurring />} />
              <Route path="/backup" element={<BackupSync />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/categories" element={<Categories />} />
              <Route path="/deleted" element={<Deleted />} />
              <Route path="/people" element={<People/>}/>
              <Route path="/tools" element={<Tools/>}/>
              <Route path="/capture" element={<Capture/>}/>
              <Route path="/books" element={<Books />} />
              <Route path="/about" element={<About />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="*" element={<Home />} />
            </Routes></PreviousRoute.Provider>
            </Suspense>
          )}
        </main>
      </div>
      {!needsOnboarding && !hideDock && (
        <>
          <nav ref={dock} {...dockSlide} aria-label="Main" className="dock fixed inset-x-[14px] z-20 mx-auto grid max-w-[402px] grid-cols-5 items-center rounded-full lg:hidden">
            {ordered.slice(0, 2).map((t) => <TabLink key={t.to} tab={t} onTap={tapTab} />)}
            <AddButton dock className="relative mx-auto size-[56px]" />
            {ordered.slice(2).map((t) => <TabLink key={t.to} tab={t} onTap={tapTab} />)}
          </nav>
        </>
      )}
      <UpdatePrompt />
      <Resume onboarded={!needsOnboarding} />
      <SheetHost />
      <ConfirmHost />
      <Toaster />
      </KeypadPreference.Provider>
    </MotionConfig>
  );
}

/**
 * Rendered next to the first screen, inside its Suspense boundary, so it runs
 * only once that screen has actually rendered (a screen that loads on demand
 * keeps the splash up until it arrives). Later navigation never shows the splash.
 */
function SplashDone() {
  useEffect(() => hideSplash(), []);
  return null;
}

function ErrorBackup() {
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | 'failed'>('idle');
  const save = async () => {
    setState('busy');
    try {
      const r = await downloadBackup(todayIn());
      setState(r === 'saved' ? 'saved' : 'idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <>
      <button type="button" className="btn" disabled={state === 'busy'} onClick={() => void save()}>{state === 'busy' ? 'Saving…' : 'Save a copy of my data first'}</button>
      {state === 'saved' && <p role="status" className="text-sm text-good">Backup file saved.</p>}
      {state === 'failed' && <p role="alert" className="text-sm text-bad">Couldn’t read your data from here. It hasn’t been changed.</p>}
    </>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch() {
    hideSplash({ now: true }); // the error screen must not wait behind the splash
  }
  render() {
    if (!this.state.error) return this.props.children;
    const storage = /indexeddb|database|quota|storage|dexie/i.test(`${this.state.error.name} ${this.state.error.message}`);
    return (
      <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-3 p-6">
        <h1 className="text-2xl font-bold">{storage ? 'PocketLedger can’t open its storage' : 'Something went wrong'}</h1>
        <p className="muted">{storage ? 'This browser blocked or ran out of local storage (private browsing and some embedded views do this). Your existing data has not been changed. Try opening the app in a normal browser window.' : 'The app hit an unexpected error. Your saved data has not been changed. Reloading usually fixes it.'}</p>
        <pre className="overflow-x-auto rounded-xl bg-chip p-3 text-xs">{this.state.error.message}</pre>
        {!storage && <ErrorBackup />}
        <button type="button" className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <UIProvider>
        <UpdateProvider>
          <LedgerProvider fallback={null}>
            <SyncProvider>
              <PushRouter>
                <Shell />
              </PushRouter>
            </SyncProvider>
          </LedgerProvider>
        </UpdateProvider>
      </UIProvider>
    </ErrorBoundary>
  );
}
