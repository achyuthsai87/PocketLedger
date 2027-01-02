import { groupKeys } from '@/components/groupKeys';
import { useSwipeBack } from './useSwipeBack';
import { isEditor } from '@/app/formViewport';
import { usePullDown } from './usePullDown';
import { trace, traceFrames } from '@/app/trace';
import { useBackDismiss } from '@/app/backDismiss';
import { createPortal } from 'react-dom';
import { useLayerCount, useModalLayer } from '@/app/modalLayer';
import { AnimatePresence, motion } from 'motion/react';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronLeft, ChevronRight, Clock, Scale, Undo2, UserRound } from 'lucide-react';
import { markArrowBack, PreviousRoute } from '@/app/routeHistory';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAction } from '@/app/useAction';
import { useUI, type ToastSpec } from '@/app/ui';
import { SheetOpen } from '@/app/sheetOpen';

import { BACK_STATE } from '@/app/scrollMemory';
import type { Tone } from './categoryTone';

/* ---------- layout ---------- */

const BACK_LABEL: Record<string, string> = {
  '/': 'Home', '/transactions': 'Activity', '/analytics': 'Analytics', '/budget': 'Planning', '/more': 'You',
  '/accounts': 'Accounts', '/cards': 'Credit cards', '/debt': 'Debt', '/settings': 'Money settings', '/recurring': 'Bills',
  '/investments': 'Investments', '/planner': 'Planner', '/backup': 'Backup', '/books': 'Books check', '/deleted': 'Deleted', '/categories': 'Categories',
  '/about': 'About', '/notifications': 'Alerts',
};
const labelFor = (path: string) => BACK_LABEL[path] ?? (path.startsWith('/accounts/') ? 'Account' : 'Back');

/**
 * Back returns to the screen you came from, by its name. Only when this app instance never saw an
 * earlier screen (a direct link or a fresh launch) does it replace this one with the screen's parent.
 */
export function BackButton({ back, compact }: { back: string; compact?: boolean }) {
  const previousRef = useContext(PreviousRoute);
  const [previous, setPrevious] = useState<string | undefined>(undefined);
  // The tracker's layout effect has run by now; update before paint so the label never flickers.
  const location = useLocation();
  useLayoutEffect(() => setPrevious(previousRef?.current.previous), [previousRef, location.key]);
  const navigate = useNavigate();
  const fromYou = !!(location.state as { fromYou?: boolean } | null)?.fromYou;
  const goBack = () => {
    markArrowBack();
    if (previousRef?.current.previous) {
      void navigate(-1);
    } else void navigate(back, { replace: true, state: BACK_STATE });
  };
  const label = previous ? (fromYou ? 'You' : labelFor(previous)) : labelFor(back);
  return (
    <button type="button" onClick={goBack} className={compact ? 'detail-control' : '-ml-2 flex min-h-11 items-center gap-1 px-2 text-[17px] text-accent'} aria-label={label === 'Back' ? 'Back' : `Back to ${label}`}>
      <ChevronLeft className={compact ? 'size-6' : 'size-5'} aria-hidden />{!compact && label}
    </button>
  );
}

/** Shared menu button for the main tabs. */
export function TabHeading({ title, children, heading }: {
  title: string; children?: ReactNode; heading?: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <div className="tab-heading">
      <h1 ref={heading}>{title}</h1>
      {children}
      <Avatar size={40} />
    </div>
  );
}

export function Avatar({ size = 48 }: { size?: number }) {
  const { openSheet } = useUI();
  return (
    <button type="button" data-avatar onClick={() => openSheet({ kind: 'you' })} aria-label="Profile and settings" aria-haspopup="dialog"
      className="grid flex-none place-items-center rounded-full bg-chip text-accent active:scale-95" style={{ width: size, height: size }}>
      <UserRound className="size-5" aria-hidden />
    </button>
  );
}

/**
 * Screens are laid out the same way: a back link (pushed screens) or the avatar (main tabs) on top,
 * then a large title. `avatar` puts the avatar beside the title, as on the four tabs.
 */
export function Page({ title, action, children, back, avatar, subtitle }: { title: string; action?: ReactNode; children: ReactNode; back?: string; avatar?: boolean; subtitle?: ReactNode }) {
  // No entry fade: a screen fading in from transparent shows an empty frame first (a flicker), most
  // of all behind the closing You sheet and in Safari. Screens are drawn at once.
  const heading = useRef<HTMLHeadingElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const compact = useCompactTitle(heading, bar, wide);
  return (
    <div className="page-enter mx-auto w-full max-w-3xl px-[var(--gutter)] pb-40 pt-3 lg:pb-12">
      {/* Detail pages own a fixed heading. Tabs still collapse their large heading on scroll. */}
      {!wide && back && <div className="nav-bar detail-bar fixed inset-x-0 top-0 z-[36] pt-[var(--safe-top)]">
        <div className="detail-row mx-auto grid max-w-3xl items-center gap-2 px-[var(--gutter)]">
          <BackButton back={back} compact />
          <h1 className="nav-title min-w-0 line-clamp-2 [overflow-wrap:anywhere] text-center text-[17px] font-semibold" data-shown>{title}</h1>
          <div className="justify-self-end">{action}</div>
        </div>
      </div>}
      {!wide && !back && <div ref={bar} className="nav-bar pointer-events-none fixed inset-x-0 top-0 z-[36] pt-[var(--safe-top)]">
        <div className="relative flex h-[50px] items-center justify-center">
          <p aria-hidden className="nav-title max-w-[60vw] truncate text-[17px] font-semibold" data-shown={compact || undefined}>{title}</p>
        </div>
      </div>}
      {back ? (
        <>
          {wide ? <>
            <div className="flex min-h-11 items-center justify-between gap-2"><BackButton back={back} />{action}</div>
            <header className="pb-4 pt-3"><h1 className="page-title">{title}</h1></header>
          </> : <div className="h-[76px]" aria-hidden />}
          {subtitle && <p className="muted pb-4 text-[15px]">{subtitle}</p>}
        </>
      ) : avatar ? (
        <header className="pb-3">
          <TabHeading title={title} heading={heading}>{action}</TabHeading>
          {subtitle && <p className="muted mt-1 text-[15px]">{subtitle}</p>}
        </header>
      ) : (
        <header className="flex min-h-14 items-center gap-3 pb-4 pt-5">
          <div className="min-w-0 flex-1">
            <h1 ref={heading} className="page-title">{title}</h1>
            {subtitle && <p className="muted mt-1 text-[15px]">{subtitle}</p>}
          </div>
          {action}

        </header>
      )}
      <div className="flex flex-col gap-[var(--section-gap)]">{children}</div>
    </div>
  );
}

const WIDE = '(min-width: 1024px)';
const subscribeWide = (fn: () => void) => {
  const mq = window.matchMedia?.(WIDE);
  mq?.addEventListener?.('change', fn);
  return () => mq?.removeEventListener?.('change', fn);
};
/** The desktop layout (sidebar, no pinned bar). */
const useWide = () => useSyncExternalStore(subscribeWide, () => !!window.matchMedia?.(WIDE).matches);

/** True once the large title has scrolled up under the pinned bar. */
function useCompactTitle(heading: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, wide: boolean) {
  const [compact, setCompact] = useState(false);
  // Before paint, and again the moment the app restores a screen's scroll place: a screen that comes
  // back scrolled shows the small title from its first frame. Waiting for the observer's first report
  // drew one frame without it, a blink against the iPhone's swipe-back picture.
  useLayoutEffect(() => {
    const el = heading.current;
    const main = document.getElementById('main');
    const height = bar.current?.offsetHeight ?? 0;
    if (!el || !main || !height) return;
    const check = () => setCompact(el.getBoundingClientRect().bottom <= height);
    check();
    main.addEventListener('pl-scroll-placed', check);
    return () => main.removeEventListener('pl-scroll-placed', check);
  }, [heading, bar, wide]);
  useEffect(() => {
    const el = heading.current;
    const main = document.getElementById('main');
    const height = bar.current?.offsetHeight ?? 0;
    if (!el || !main || !height || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      if (e) setCompact(!e.isIntersecting && e.boundingClientRect.top < height);
    }, { root: main, rootMargin: `-${height}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [heading, bar, wide]);
  return compact;
}

/** The "Add" link at the top right of a list screen, the same on every screen (as in the mockups). */
export function HeaderAdd({ onClick, label = 'Add' }: { onClick: () => void; label?: string }) {
  return <button type="button" className="-mr-2 min-h-11 px-2 text-[17px] font-semibold text-accent" onClick={onClick}>{label}</button>;
}

/** A section title above a card or list, with an optional note or link on the right. */
export function SectionTitle({ title, aside }: { title: ReactNode; aside?: ReactNode }) {
  return (
    <div className="-mb-[calc(var(--section-gap)-12px)] flex items-baseline justify-between gap-3 px-1">
      <h2 className="h2">{title}</h2>
      {aside && <span className="muted shrink-0 whitespace-nowrap text-right text-[15px]">{aside}</span>}
    </div>
  );
}

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="row mb-3">
          {title && <h2 className="h2">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Rounded tile holding a line icon: neutral grey with the tint colour, or a status colour. */
export function IconTile({ children, tone = 'accent' }: { children: ReactNode; tone?: 'accent' | 'good' | 'warn' | 'bad' | 'neutral' }) {
  const cls = { accent: 'bg-accent-t text-ink2', good: 'bg-good-t text-good', warn: 'bg-warn-t text-warn', bad: 'bg-bad-t text-bad', neutral: 'bg-chip text-ink2' }[tone];
  return <span className={`grid size-11 flex-none place-items-center rounded-[14px] ${cls}`}>{children}</span>;
}

/** Settings-style icon squares, as in Apple's own Settings: one system colour per kind of place, white glyph. */
const TILE: Record<string, string> = {
  '/accounts': '#007aff', '/cards': '#34c759', '/recurring': '#ff3b30', '/debt': '#ff9500', '/planner': '#5856d6',
  '/backup': '#007aff', '/books': '#34c759', '/deleted': '#8e8e93', '/categories': '#ff9500', '/settings': '#8e8e93', '/about': '#8e8e93',
  currency: '#34c759', payday: '#ff3b30', cushion: '#007aff', region: '#007aff', reminders: '#ff3b30', name: '#8e8e93', updates: '#8e8e93',
};
const tileColor = (to: string) => TILE[new URLSearchParams(to.split('?')[1] ?? '').get('section') ?? ''] ?? TILE[to.split('?')[0]!] ?? '#8e8e93';

/** A row that opens a screen, led by a Settings-style coloured icon square. `plain` is the denser You-sheet row. */
export function ListLink({ to, icon, label, detail, sub, plain }: { to: string; icon: ReactNode; label: string; detail?: ReactNode; sub?: ReactNode; plain?: boolean }) {
  return (
    <Link to={to} className={`flex items-center gap-3.5 border-t border-line first:border-t-0 active:opacity-70 ${plain ? 'min-h-[54px] py-1.5' : 'min-h-[60px] py-2'}`}>
      <span className="grid size-[30px] flex-none place-items-center rounded-[8px] text-white shadow-[inset_0_1px_0_rgb(255_255_255/30%)] [&_svg]:size-[19px] [&_svg]:stroke-2" style={{ background: tileColor(to) }}>{icon}</span>
      {/* The name stays on one line; a long detail wraps instead (amounts are never cut short). */}
      <span className={sub ? 'min-w-0 flex-1' : 'flex-none'}>
        <span className={`block whitespace-nowrap ${plain ? 'text-[17px]' : '[font:var(--type-row)]'}`}>{label}</span>
        {sub && <span className="muted block text-[15px]">{sub}</span>}
      </span>
      {!sub && <span className="min-w-0 flex-1" aria-hidden />}
      {detail && <span className={`muted min-w-0 text-right leading-tight ${plain ? 'text-[13px]' : 'text-[15px]'}`}>{detail}</span>}
      <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
    </Link>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-chip text-ink2">{icon}</span>
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="muted max-w-sm text-sm">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'bad' | 'good' }) {
  return (
    <div className="min-w-0">
      <p className="muted text-[13px]">{label}</p>
      <p className={`tnum truncate text-lg font-semibold ${tone === 'bad' ? 'text-bad' : tone === 'good' ? 'text-good' : ''}`}>{value}</p>
      {sub && <p className="muted text-xs">{sub}</p>}
    </div>
  );
}

/* ---------- inputs ---------- */

export function Field({ label, error, hint, children, htmlFor }: { label: string; error?: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col">
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <p role="alert" className="mt-1 text-[13px] text-bad">{error}</p> : hint ? <p className="muted mt-1 text-[13px]">{hint}</p> : null}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" onKeyDown={groupKeys} aria-label={label} className="segmented grid auto-cols-fr grid-flow-col gap-1 rounded-full p-[3px]">
      {options.map((o, index) => (
        <button key={o.value} type="button" role="radio" tabIndex={o.value === value || (index === 0 && !options.some(option => option.value === value)) ? 0 : -1} aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={`flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3 text-[15px] text-ink transition-colors ${o.value === value ? 'segmented-on font-semibold' : 'font-medium'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-h-12 cursor-pointer items-center justify-between gap-3">
      <span>
        <span className="block text-[17px] font-medium">{label}</span>
        {hint && <span className="muted block text-[15px]">{hint}</span>}
      </span>
      <span className="relative inline-flex h-[31px] w-[51px] flex-none">
        <input id={id} type="checkbox" role="switch" className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="absolute inset-0 rounded-full bg-chip transition-colors peer-checked:bg-[var(--switch-on)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2" />
        <span className="absolute left-0.5 top-0.5 size-[27px] rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/* ---------- money & status ---------- */

export type TxKind = 'income' | 'expense' | 'transfer' | 'refund' | 'adjustment' | 'payment';

const KIND_META: Record<TxKind, { icon: typeof ArrowUpRight; cls: string; label: string }> = {
  income: { icon: ArrowDownLeft, cls: 'bg-good-t text-good', label: 'Income' },
  expense: { icon: ArrowUpRight, cls: 'bg-accent-t text-ink2', label: 'Spending' },
  transfer: { icon: ArrowLeftRight, cls: 'bg-chip text-ink2', label: 'Transfer' },
  payment: { icon: ArrowLeftRight, cls: 'bg-chip text-ink2', label: 'Debt payment' },
  refund: { icon: Undo2, cls: 'bg-good-t text-good', label: 'Refund' },
  adjustment: { icon: Scale, cls: 'bg-chip text-ink2', label: 'Adjustment' },
};

/** Type is shown by icon shape and an accessible label, never by colour alone. */
export function TxIcon({ kind, pending, category }: { kind: TxKind; pending?: boolean; category?: { icon: typeof ArrowUpRight; tone: Tone } }) {
  const m = KIND_META[kind];
  // Spending, refunds and income show their category's icon in its colour, as in the Activity mockup.
  const own = category && (kind === 'expense' || kind === 'refund' || kind === 'income') ? category : null;
  const Icon = pending ? Clock : own ? own.icon : m.icon;
  const look = pending ? 'border border-dashed border-ink2/50 bg-card text-ink2' : own ? `tone-${own.tone} bg-[var(--tone-bg)] text-[var(--tone-ink)]` : m.cls;
  return (
    <span className={`grid size-11 flex-none place-items-center rounded-full ${look}`} role="img" aria-label={pending ? `${m.label}, pending` : m.label}>
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

export function kindLabel(kind: TxKind): string {
  return KIND_META[kind].label;
}

/** A bar filled to `value` (0–1). `marker` draws a tick where an even pace would be. */
export function ProgressBar({ value, tone = 'neutral', label, marker }: { value: number | null; tone?: 'neutral' | 'good' | 'warn' | 'bad'; label: string; marker?: number }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(1, value)) * 100;
  const fill = { neutral: 'bg-accent', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' }[tone];
  return (
    <div className="relative">
      <div className="h-2.5 overflow-hidden rounded-full bg-chip" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(pct)}>
        <div className={`progress-fill h-full origin-left rounded-full ${fill}`} style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      {marker !== undefined && <span aria-hidden className="absolute -top-1 h-[18px] w-[2px] -translate-x-1/2 rounded-full bg-ink" style={{ left: `${Math.max(0, Math.min(1, marker)) * 100}%` }} />}
    </div>
  );
}

export function StatusBadge({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'neutral' | 'accent'; children: ReactNode }) {
  const cls = { good: 'bg-good-t text-good', warn: 'bg-warn-t text-warn', bad: 'bg-bad-t text-bad', neutral: 'bg-chip text-ink2', accent: 'bg-accent-t text-ink2' }[tone];
  return (
    <span className={`inline-flex flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold ${cls}`}>
      {children}
    </span>
  );
}

/* ---------- overlays ---------- */

/** Where a sheet's panel may sit: the visible area (above the keyboard when it is up). In the installed
 * iOS app with no keyboard, that is the whole screen (100vh), whatever height iOS reports this moment. */
function sheetBounds(view: { top: number; height: number }): CSSProperties {
  const root = document.documentElement;
  if (root.hasAttribute('data-ios-app') && view.top <= 0 && view.height >= root.clientHeight - 1) return { top: 0, height: 'var(--app-h)' };
  return { top: view.top, height: view.height };
}

// Nested sheets may unmount in either order when switching entry editors.
const scrollLocks = new WeakMap<HTMLElement, { count: number; overflow: string }>();
function lockPage(main: HTMLElement) {
  const lock = scrollLocks.get(main) ?? { count: 0, overflow: main.style.overflow };
  lock.count++;
  scrollLocks.set(main, lock);
  main.style.overflow = 'hidden';
  return () => {
    if (--lock.count === 0) {
      main.style.overflow = lock.overflow;
      scrollLocks.delete(main);
    }
  };
}

export function Sheet({ dirty = false, busy = false, open: openProp, onClose, title, children, footer, entry, done, returning, pushing, fullScreen = false, historyStep = false, swipeBack = false }: { historyStep?: boolean; swipeBack?: boolean; returning?: boolean; pushing?: boolean; fullScreen?: boolean; dirty?: boolean; busy?: boolean; entry?: "form" | "picker"; open: boolean; onClose: () => void; title: string; children: ReactNode | ((close:()=>void)=>ReactNode); footer?: ReactNode; done?: boolean }) {
  const ctxOpen = useContext(SheetOpen);
  const open = openProp && ctxOpen;
  const ref = useRef<HTMLDivElement>(null);
  const { confirm } = useUI();
  const requestClose = async () => {
    if (busy || pushing) return;
    if (dirty && entry !== 'picker' && !(await confirm({
      title: 'Discard changes?', message: 'Your unsaved changes will be lost.',
      cancelLabel: 'Keep editing', confirmLabel: 'Discard', danger: true,
    }))) return;
    onClose();
  };
  // Animate a complete transform so WebKit can run the slide on the compositor.
  // MotionConfig only auto-reduces individual axes such as y.
  const reduce = reduceMotion();
  const horizontal = fullScreen || !!entry || swipeBack;
  useSwipeBack(ref, open && !pushing && horizontal, requestClose);
  const vertical = open && !pushing && !horizontal;
  const scrollBody = usePullDown(ref, vertical, requestClose, dirty);
  useModalLayer(ref, open, requestClose, dirty, busy);
  useBackDismiss(open && !pushing, requestClose, dirty || busy, historyStep);
  useBackDismiss(open && entry === 'picker', requestClose, busy);
  const [view, setView] = useState<{ top: number; height: number } | null>(null);
  // While a sheet is open the page behind it stays put. On iPhone the keyboard doesn't shrink the page, so Safari
  // scrolls it to reveal the field: follow the visible area instead and keep the sheet inside it.
  useLayoutEffect(() => {
    // Navigation sheets have no keyboard. Keep the inert scroll layer intact
    // and the same fixed overlay bounds through both entrance and exit.
    if (!open || fullScreen) return;
    const main = document.getElementById('main');
    const unlock = main && lockPage(main);
    const vv = window.visualViewport;
    // Standalone WebKit can keep the last keyboard bounds after Done, or
    // deliver the final resize before visualViewport has its settled size.
    const installed = document.documentElement.hasAttribute('data-ios-app');
    let settle = 0;
    let dismissed = false;
    const sync = () => {
      if (!vv) return;
      const editor = isEditor(document.activeElement);
      const reset = installed && dismissed && !editor && vv.scale === 1;
      setView(reset ? null : { top: vv.offsetTop, height: vv.height });
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    };
    const focusChanged = (event: FocusEvent) => {
      if (!isEditor(document.activeElement) && !isEditor(event.target as Element)) return;
      window.clearTimeout(settle);
      // Ignore focus transfers within the keyboard (e.g. Next).
      if (isEditor(document.activeElement)) {
        dismissed = false;
        sync();
      }
      settle = window.setTimeout(() => { dismissed = true; sync(); }, 320);
    };
    sync();
    // A newly mounted transaction can inherit a closing keyboard from the
    // previous editor without ever receiving that editor's focusout.
    if (installed && entry && vv && vv.height < document.documentElement.clientHeight - 100 && !isEditor(document.activeElement)) {
      settle = window.setTimeout(() => { dismissed = true; sync(); }, 320);
    }
    document.addEventListener('focusin', focusChanged);
    document.addEventListener('focusout', focusChanged);
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    return () => {
      window.clearTimeout(settle);
      document.removeEventListener('focusin', focusChanged);
      document.removeEventListener('focusout', focusChanged);
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      unlock?.();
    };
  }, [open, fullScreen, entry]);
  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    trace('sheet', `${title} opens${returning ? ' (returning)' : ''}`);
    traceFrames('sheet-in', el, 30);
    return () => {
      trace('sheet', `${title} closes${pushing ? ' (to a screen)' : ''}`);
      traceFrames('sheet-out', el, 30);
    };
    // Log only on open and close.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const sheet = ref.current;
      if (!sheet || sheet.closest('[inert]') || document.activeElement !== sheet) return;
      sheet.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(t);
  }, [open]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <div data-overlay className={entry === "form" ? "fixed inset-0 z-40 overflow-clip" : "fixed inset-0 z-40 overflow-hidden"} role="presentation">
          {!fullScreen && <motion.div data-entry-backdrop={entry ? true : undefined} className="sheet-backdrop absolute inset-0 touch-none bg-[var(--scrim)]" initial={{ opacity: entry ? 1 : 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.2 }} onClick={requestClose} />}
          {/* Only the panel follows the keyboard. Keep the scrim on the entire layout viewport. */}
          <div data-sheet-viewport data-full-screen={fullScreen || undefined} role="presentation"
            className="pointer-events-none absolute inset-x-0"
            style={view ? sheetBounds(view) : { top: 0, bottom: 0 }}>
            {entry === 'form' && <div data-keyboard-fill aria-hidden="true" />}
            <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} data-entry={entry}
              style={{ '--sheet-offset': `${view?.top ?? 0}px`, '--sheet-inset': `max(0px, var(--safe-top) - ${view?.top ?? 0}px)` } as CSSProperties}
              className="pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex max-h-[92%] max-w-xl flex-col rounded-t-[var(--radius-sheet)] bg-bg shadow-2xl lg:bottom-auto lg:top-[8vh] lg:rounded-[24px]"
              // Coming back to You (Back from a screen opened in it) draws it in place: the iPhone's own back
              // swipe has already shown it, and sliding it in again read as a flicker.
              initial={returning ? false : { transform: reduce ? 'none' : 'translateY(100%)' }}
              animate={{ transform: returning ? 'none' : 'translateY(0%)', transitionEnd: { transform: 'none' }, // A measured rise without a spring overshoot at the status bar.
                transition: reduce ? { duration: 0 } : { type: 'tween', duration: fullScreen || entry ? 0.46 : 0.38, ease: [0.3, 0.64, 0.24, 1] } }}
              exit={{ transform: reduce ? 'none' : pushing ? 'translateX(-100%)' : horizontal ? 'translateX(100%)' : 'translateY(100%)',
                // Dismissals are a short ease, as in Dime (easeInOut 0.2–0.3 s). When a screen slide carries
                // the new screen in, the outgoing layer already holds this sheet: leave at once.
                transition: { type: 'tween', duration: reduce || (pushing && !!document.documentElement.dataset.vt) ? 0 : 0.26, ease: pushing ? [0.2, 0.72, 0.24, 1] : [0.42, 0, 0.58, 1] } }}>
              {typeof children !== 'function' && <div className="flex-none touch-none">
                {!horizontal && <span className="mx-auto mt-2 block h-[5px] w-9 rounded-full bg-line" aria-hidden />}
                {done ? (
                  <div className="flex min-h-12 items-center justify-between gap-2 px-5">
                    <h2 className="min-w-0 text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
                    <button type="button" className="-mr-2 min-h-11 px-2 text-[17px] font-semibold text-accent" onClick={requestClose}>Done</button>
                  </div>
                ) : (
                <div className="grid min-h-12 grid-cols-[minmax(74px,1fr)_minmax(0,auto)_minmax(74px,1fr)] items-center px-3">
                  <button type="button" className="flex min-h-11 items-center justify-self-start px-2 text-[17px] text-accent" onClick={requestClose}>
                    {entry === 'picker' ? <><ChevronLeft className="size-5" aria-hidden />Back</> : 'Cancel'}
                  </button>
                  <h2 className="text-center text-[17px] font-semibold [overflow-wrap:anywhere]">{title}</h2>
                  <span />
                </div>
                )}
              </div>}
              <div data-sheet-body ref={scrollBody} className="flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-2">{typeof children==='function'?children(requestClose):children}</div>
              {footer && <div className="flex-none px-5 pb-[max(16px,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>, document.body
  );
}

function reduceMotion() {
  return document.documentElement.dataset.motion === 'reduce'
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function ConfirmHost() {
  const { confirmSpec: c } = useUI();
  return c && <ConfirmDialog key={c.id} c={c} />;
}

function ConfirmDialog({ c }: { c: NonNullable<ReturnType<typeof useUI>['confirmSpec']> }) {
  const reduce = reduceMotion();
  const { resolveConfirm } = useUI();
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, true, () => resolveConfirm(false));
  useBackDismiss(true, () => resolveConfirm(false));
  const [typed, setTyped] = useState('');
  return (
    <div data-overlay className="fixed inset-0 z-[90] grid place-items-center p-6" role="presentation">
      <motion.div className="absolute inset-0 bg-[var(--scrim)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduce ? { duration: 0 } : undefined} onClick={() => resolveConfirm(false)} />
      <motion.div ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg"
        className="relative w-full max-w-sm rounded-[28px] bg-card p-5 shadow-2xl" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: reduce ? 0 : 0.16 }}>
        <h2 id="confirm-title" className="text-lg font-semibold">{c.title}</h2>
        <p id="confirm-msg" className="muted mt-1 text-[15px]">{c.message}</p>
        {c.requireText && (
          <div className="mt-3">
            <label className="label" htmlFor="confirm-text">Type {c.requireText} to confirm</label>
            <input id="confirm-text" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" />
          </div>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" className="btn" onClick={() => resolveConfirm(false)} data-initial>{c.cancelLabel ?? 'Cancel'}</button>
          <button type="button" className={`btn ${c.danger ? 'btn-danger' : 'btn-primary'}`} disabled={!!c.requireText && typed.trim().toUpperCase() !== c.requireText} onClick={() => resolveConfirm(true)}>
            {c.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function Notice({ item }: { item: ToastSpec }) {
  const { dismissToast } = useUI();
  const [focused, setFocused] = useState(false);
  const { busy, run } = useAction();
  const { id, message, tone, action } = item;
  const blocked = useLayerCount() > 0;
  const remaining = useRef(tone === 'error' ? 7000 : action ? 8000 : 3200);
  useEffect(() => {
    if (focused || (blocked && action)) return;
    const start = Date.now();
    const timer = window.setTimeout(() => dismissToast(id), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current -= Date.now() - start;
    };
  }, [focused, id, dismissToast, blocked, action]);

  return (
    <motion.div inert={blocked && !!action} initial={reduceMotion() ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
      onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
      className={`pointer-events-auto flex min-h-12 max-w-md items-center gap-3 rounded-2xl px-4 py-1 shadow-xl text-btn-ink ${tone === 'error' ? 'bg-bad' : 'bg-btn'}`}>
      <button disabled={blocked} type="button" className="min-h-11 text-left text-[15px] wrap-anywhere" aria-label={`Dismiss: ${message}`} onClick={() => dismissToast(id)}>{message}</button>
      {action && (
        <button type="button" className="min-h-11 shrink-0 rounded-lg bg-white/20 px-3 font-semibold" disabled={busy}
          onClick={() => void run(async () => {
            dismissToast(id);
            await action.run();
          }, 'Undone')}>
          {action.label}
        </button>
      )}
    </motion.div>
  );
}

export function Toaster() {
  const { toasts } = useUI();
  const visible = toasts.slice(0, 3);
  return (
    <div className="toaster pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+112px)] z-[60] flex flex-col gap-2 px-4 lg:bottom-6">
      <div className="flex flex-col items-center gap-2" role="status">
        {visible.filter(t => t.tone !== 'error').map(t => <Notice key={t.id} item={t} />)}
      </div>
      <div className="flex flex-col items-center gap-2" role="alert">
        {visible.filter(t => t.tone === 'error').map(t => <Notice key={t.id} item={t} />)}
      </div>
    </div>
  );
}
