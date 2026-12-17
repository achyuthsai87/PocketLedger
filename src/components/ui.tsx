import { useBackDismiss } from '@/app/backDismiss';
import { createPortal } from 'react-dom';
import { useLayerCount, useModalLayer } from '@/app/modalLayer';
import { AnimatePresence, motion } from 'motion/react';
import { useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, Clock, Scale, Undo2, X } from 'lucide-react';
import { PreviousRoute } from '@/app/routeHistory';
import { Link, useNavigate } from 'react-router';
import { useAction } from '@/app/useAction';
import { useUI, type ToastSpec } from '@/app/ui';
import { SheetOpen } from '@/app/sheetOpen';
import { BACK_STATE } from '@/app/scrollMemory';

/* ---------- layout ---------- */

function BackButton({ back }: { back: string }) {
  const previous = useContext(PreviousRoute);
  const navigate = useNavigate();
  const goBack = () => {
    if (previous?.current === back) void navigate(-1);
    else void navigate(back, { replace: true, state: BACK_STATE });
  };
  return (
    <button type="button" onClick={goBack} className="btn btn-ghost -ml-3 px-3" aria-label="Back">
      <ChevronRight className="size-5 rotate-180" aria-hidden />
    </button>
  );
}

export function Page({ title, action, children, back }: { title: string; action?: ReactNode; children: ReactNode; back?: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }} className="mx-auto w-full max-w-3xl px-[var(--gutter)] pb-32 pt-2 lg:pb-12">
      <header className="flex min-h-14 items-center gap-2 py-2">
        {back && <BackButton back={back} />}
        <h1 className="page-title flex-1">{title}</h1>
        {action}
      </header>
      <div className="flex flex-col gap-[var(--section-gap)]">{children}</div>
    </motion.div>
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

export function ListLink({ to, icon, label, detail }: { to: string; icon: ReactNode; label: string; detail?: ReactNode }) {
  return (
    <Link to={to} className="flex min-h-14 items-center gap-3 border-t border-line px-1 py-2 first:border-t-0 active:bg-chip">
      <span className="grid size-9 place-items-center rounded-xl bg-chip">{icon}</span>
      <span className="flex-1 [font:var(--type-row)]">{label}</span>
      {detail && <span className="muted text-sm">{detail}</span>}
      <ChevronRight className="size-4 text-ink2" aria-hidden />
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
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-[14px] bg-chip p-1">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={`flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] px-2 text-[15px] font-semibold transition-colors ${o.value === value ? 'bg-card text-ink shadow-sm' : 'text-ink2'}`}>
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
        <span className="block text-[15px]">{label}</span>
        {hint && <span className="muted block text-[13px]">{hint}</span>}
      </span>
      <span className="relative inline-flex h-[31px] w-[51px] flex-none">
        <input id={id} type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="absolute inset-0 rounded-full bg-chip transition-colors peer-checked:bg-transfer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2" />
        <span className="absolute left-0.5 top-0.5 size-[27px] rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/* ---------- money & status ---------- */

export type TxKind = 'income' | 'expense' | 'transfer' | 'refund' | 'adjustment' | 'payment';

const KIND_META: Record<TxKind, { icon: typeof ArrowUpRight; cls: string; label: string }> = {
  income: { icon: ArrowDownLeft, cls: 'bg-income-t text-income', label: 'Income' },
  expense: { icon: ArrowUpRight, cls: 'bg-expense-t text-expense', label: 'Spending' },
  transfer: { icon: ArrowLeftRight, cls: 'bg-transfer-t text-transfer', label: 'Transfer' },
  payment: { icon: ArrowLeftRight, cls: 'bg-transfer-t text-transfer', label: 'Debt payment' },
  refund: { icon: Undo2, cls: 'bg-income-t text-income', label: 'Refund' },
  adjustment: { icon: Scale, cls: 'bg-chip text-ink2', label: 'Adjustment' },
};

/** Type is shown by icon shape and an accessible label, never by colour alone. */
export function TxIcon({ kind, pending }: { kind: TxKind; pending?: boolean }) {
  const m = KIND_META[kind];
  const Icon = pending ? Clock : m.icon;
  return (
    <span className={`grid size-10 flex-none place-items-center rounded-full ${m.cls}`} role="img" aria-label={pending ? `${m.label}, pending` : m.label}>
      <Icon className="size-5" aria-hidden />
    </span>
  );
}

export function kindLabel(kind: TxKind): string {
  return KIND_META[kind].label;
}

export function ProgressBar({ value, tone = 'neutral', label }: { value: number | null; tone?: 'neutral' | 'good' | 'warn' | 'bad'; label: string }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(1, value)) * 100;
  const fill = { neutral: 'bg-ink', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' }[tone];
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-chip" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(pct)}>
      <motion.div className={`h-full rounded-full ${fill}`} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }} />
    </div>
  );
}

export function StatusBadge({ tone, children }: { tone: 'good' | 'warn' | 'bad' | 'neutral'; children: ReactNode }) {
  const cls = { good: 'bg-good-t text-good', warn: 'bg-warn-t text-warn', bad: 'bg-bad-t text-bad', neutral: 'bg-chip text-ink2' }[tone];
  const Icon = tone === 'good' ? CheckCircle2 : tone === 'neutral' ? Clock : AlertTriangle;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-semibold ${cls}`}>
      <Icon className="size-3.5" aria-hidden />
      {children}
    </span>
  );
}

/* ---------- overlays ---------- */

export function Sheet({ dirty = false, busy = false, open: openProp, onClose, title, children, footer, entry }: { dirty?: boolean; busy?: boolean; entry?: "form" | "picker"; open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ctxOpen = useContext(SheetOpen);
  const open = openProp && ctxOpen;
  const ref = useRef<HTMLDivElement>(null);
  const { confirm } = useUI();
  const requestClose = async () => {
    if (busy) return;
    if (dirty && entry !== 'picker' && !(await confirm({
      title: 'Discard changes?', message: 'Your unsaved changes will be lost.',
      cancelLabel: 'Keep editing', confirmLabel: 'Discard', danger: true,
    }))) return;
    onClose();
  };
  useModalLayer(ref, open, requestClose, dirty, busy);
  useBackDismiss(open, requestClose, dirty || busy);
  useBackDismiss(open && entry === 'picker', requestClose, busy);
  const [view, setView] = useState<{ top: number; height: number } | null>(null);
  // While a sheet is open the page behind it stays put. On iPhone the keyboard doesn't shrink the page, so Safari
  // scrolls it to reveal the field: follow the visible area instead and keep the sheet inside it.
  useEffect(() => {
    if (!open) return;
    const main = document.getElementById('main');
    const prevOverflow = main?.style.overflow ?? '';
    if (main) main.style.overflow = 'hidden';
    const vv = window.visualViewport;
    const sync = () => {
      if (!vv) return;
      setView({ top: vv.offsetTop, height: vv.height });
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    };
    sync();
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      if (main) main.style.overflow = prevOverflow;
    };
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
        <div data-overlay className="fixed inset-x-0 z-40 overflow-hidden" role="presentation" style={view ? { top: view.top, height: view.height } : { top: 0, bottom: 0 }}>
          <motion.div className="absolute inset-0 touch-none bg-[var(--scrim)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={requestClose} />
          <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} data-entry={entry}
            style={entry ? { '--entry-top': `${view?.top ?? 0}px` } as CSSProperties : undefined}
            className="absolute inset-x-0 bottom-0 mx-auto flex max-h-[92%] max-w-xl flex-col rounded-t-[var(--radius-sheet)] bg-card shadow-2xl lg:bottom-auto lg:top-[8vh] lg:rounded-[24px]"
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'tween', duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
            <div className="row h-14 flex-none touch-none border-b border-line px-2">
              <button type="button" className="btn btn-ghost" onClick={requestClose} aria-label={entry === "picker" ? "Back" : "Close"}>{entry === "picker" ? <ChevronLeft aria-hidden /> : <X className="size-5" aria-hidden />}</button>
              <h2 className="h2 truncate">{title}</h2>
              <span className="w-[52px]" />
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
            {footer && <div className="flex-none border-t border-line px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>, document.body
  );
}

export function ConfirmHost() {
  const { confirmSpec: c } = useUI();
  return c && <ConfirmDialog key={c.id} c={c} />;
}

function ConfirmDialog({ c }: { c: NonNullable<ReturnType<typeof useUI>['confirmSpec']> }) {
  const { resolveConfirm } = useUI();
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, true, () => resolveConfirm(false));
  useBackDismiss(true, () => resolveConfirm(false));
  const [typed, setTyped] = useState('');
  return (
    <div data-overlay className="fixed inset-0 z-[90] grid place-items-center p-6" role="presentation">
      <motion.div className="absolute inset-0 bg-[var(--scrim)]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => resolveConfirm(false)} />
      <motion.div ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg"
        className="relative w-full max-w-sm rounded-[22px] bg-card p-5 shadow-2xl" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.16 }}>
        <h2 id="confirm-title" className="text-lg font-semibold">{c.title}</h2>
        <p id="confirm-msg" className="muted mt-1 text-[15px]">{c.message}</p>
        {c.requireText && (
          <div className="mt-3">
            <label className="label" htmlFor="confirm-text">Type {c.requireText} to confirm</label>
            <input id="confirm-text" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" />
          </div>
        )}
        <div className="mt-5 flex justify-end gap-2">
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
    <motion.div inert={blocked && !!action} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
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
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+148px)] z-[60] flex flex-col gap-2 px-4 lg:bottom-6">
      <div className="flex flex-col items-center gap-2" role="status">
        {visible.filter(t => t.tone !== 'error').map(t => <Notice key={t.id} item={t} />)}
      </div>
      <div className="flex flex-col items-center gap-2" role="alert">
        {visible.filter(t => t.tone === 'error').map(t => <Notice key={t.id} item={t} />)}
      </div>
    </div>
  );
}
