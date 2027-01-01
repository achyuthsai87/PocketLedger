import { groupKeys } from '@/components/groupKeys';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useBackDismiss } from '@/app/backDismiss';
import { useModalLayer } from '@/app/modalLayer';

export interface MenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
}
/** Items in groups; a wider gap separates groups, as in iOS menus. Empty groups are dropped. */
export type MenuGroups = (MenuItem | false | null | undefined)[][];

function feedback() {
  try { navigator.vibrate?.(8); } catch { /* Vibration can be blocked by the host. */ }
}

const HOLD_MS = 450;
const MOVE_SLOP = 10;
const GAP = 10;
const EDGE = 12;

interface Open { rect: { top: number; left: number; width: number; height: number; right: number; bottom: number }; inset: number; preview: HTMLElement; groups: MenuItem[][]; alignRight: boolean; label: string }

/**
 * A long press (or right-click) on a row lifts that row in place over a blurred screen and shows a menu of
 * actions beside it, like an iOS context menu. A tap on the row still does what it always did.
 *
 * Spread `trigger` on the row. `menu` is the overlay; render it anywhere.
 */
export function useContextMenu(build: () => MenuGroups, opts: { activity?:boolean; label: string; onPreview?: () => void; /** Rows inside a padded card: lift them with the card's side padding around them. */ inset?: boolean }) {
  const [open, setOpen] = useState<Open | null>(null);
  const hold = useRef<{ timer: number; x: number; y: number; el: HTMLElement } | null>(null);
  const fired = useRef(false);
  const buildRef = useRef(build);
  useLayoutEffect(() => { buildRef.current = build; });

  const cancel = useCallback(function cancelHold() {
    if (!hold.current) return;
    window.clearTimeout(hold.current.timer);
    delete hold.current.el.dataset.pressing;
    window.removeEventListener('blur', cancelHold);
    window.removeEventListener('scroll', cancelHold, true);
    hold.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const show = useCallback((el: HTMLElement, x: number) => {
    cancel();
    const groups = buildRef.current().map((g) => g.filter((i): i is MenuItem => !!i)).filter((g) => g.length);
    if (!groups.length) return;
    fired.current = true;
    feedback();
    const b = el.getBoundingClientRect();
    const inset = opts.inset ? parseFloat(getComputedStyle(el).getPropertyValue('--card-pad')) || 16 : 0;
    const rect = { top: b.top, height: b.height, left: b.left - inset, width: b.width + 2 * inset, right: b.right + inset, bottom: b.bottom };
    const preview = el.cloneNode(true) as HTMLElement;
    for (const n of [preview, ...preview.querySelectorAll<HTMLElement>('[id]')]) n.removeAttribute('id');
    delete preview.dataset.pressing;
    setOpen({ rect, inset, preview, groups, alignRight: x > window.innerWidth / 2, label: opts.label });
  }, [cancel, opts.label, opts.inset]);

  const trigger = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      cancel();
      fired.current = false;
      if (!e.isPrimary || e.button !== 0) return;
      const el = e.currentTarget;
      el.dataset.pressing = '';
      window.addEventListener('blur', cancel);
      window.addEventListener('scroll', cancel, true);
      const x = e.clientX;
      hold.current = { el, x, y: e.clientY, timer: window.setTimeout(() => show(el,x), HOLD_MS) };
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const h = hold.current;
      if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > MOVE_SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerLeave: cancel,
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      e.preventDefault();
      if (!open) show(e.currentTarget, e.clientX || e.currentTarget.getBoundingClientRect().left);
    },
    // The press that opened the menu must not also count as a tap on the row.
    onClickCapture: (e: React.MouseEvent<HTMLElement>) => {
      if (fired.current && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      }
      fired.current = false;
    },
    'data-context-menu': '',
  };

  const close = useCallback(() => setOpen(null), []);
  // Mounted only while open or closing: a list of thousands of rows must not carry a portal each.
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);
  // Hand the Back slot directly to the next sheet or confirmation in this
  // commit. Ordinary dismissals still animate through AnimatePresence.
  const choose = () => { setMounted(false); close(); };
  const menu = mounted ? createPortal(
    <AnimatePresence onExitComplete={() => setMounted(false)}>{open && <MenuLayer activity={!!opts.activity} key="menu" open={open} close={close} choose={choose} onPreview={opts.onPreview} />}</AnimatePresence>,
    document.body,
  ) : null;
  return { trigger, menu };
}

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

function MenuLayer({ activity, open, close, choose, onPreview }: { activity:boolean; open: Open; choose: () => void; close: () => void; onPreview?: (() => void) | undefined }) {
  const reduce = document.documentElement.dataset.motion === 'reduce' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const panel = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const previewHost = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ previewTop: number; menuTop: number; left: number; width: number; below: boolean } | null>(null);
  useModalLayer(panel, true, close);
  useBackDismiss(true, close);

  useLayoutEffect(() => {
    const host = previewHost.current;
    if (!host) return;
    host.replaceChildren(open.preview);
    return () => host.replaceChildren();
  }, [open.preview]);

  // Measure the menu before the first paint: below the row if it fits, above if not, else slide the row up.
  useLayoutEffect(() => {
    const m = menuRef.current;
    if (!m) return;
    const vh = window.innerHeight, vw = window.innerWidth;
    const top = Math.max(EDGE, parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0);
    const bottom = vh - EDGE;
    m.style.maxHeight = Math.max(46, bottom - top - GAP - Math.min(open.rect.height, vh * 0.4)) + 'px';
    const h = m.offsetHeight, r = open.rect;
    const width = activity ? Math.min(310, vw - 2 * EDGE, Math.max(180,r.width - 48)) : Math.min(260, vw - 2 * EDGE);
    const left = activity ? Math.max(EDGE,Math.min(vw-width-EDGE,r.left+(r.width-width)/2)) : open.alignRight ? Math.max(EDGE, Math.min(r.right, vw - EDGE) - width) : Math.min(Math.max(r.left, EDGE), vw - EDGE - width);
    const height = Math.min(r.height, vh * 0.4);
    let previewTop = Math.max(top, Math.min(r.top, bottom - height)), below = true;
    if (previewTop + height + GAP + h <= bottom) below = true;
    else if (previewTop - GAP - h >= top) below = false;
    else previewTop = Math.max(top, vh - EDGE - h - GAP - height);
    const menuTop = below ? previewTop + height + GAP : previewTop - GAP - h;
    setPlace({ previewTop, menuTop, left, width, below });
  }, [open, activity]);

  const picked = useRef(false);
  // The menu is hidden until measured, so initial focus may have been ignored.
  const positioned = !!place;
  useLayoutEffect(() => {
    if (positioned) menuRef.current?.querySelector<HTMLElement>('[data-initial]')?.focus({ preventScroll: true });
  }, [positioned]);

  const pick = (item: MenuItem) => {
    if (picked.current) return;
    picked.current = true;
    choose();
    item.onSelect();
  };
  const r = open.rect;
  const height = Math.min(r.height, window.innerHeight * 0.4);
  return (
    // A portal still passes React events up to the row it came from (a swipe row would take the press): stop them here.
    <div data-overlay data-activity-menu={activity || undefined} ref={panel} tabIndex={-1} className="fixed inset-0 z-[70] outline-none" role="presentation"
      onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onClick={stop} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <motion.div className={activity ? "absolute inset-0" : "absolute inset-0 bg-[var(--scrim)] backdrop-blur-[14px]"} onClick={close}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.2 }} />
      <motion.div aria-hidden className="context-preview absolute overflow-hidden rounded-[var(--radius-card)] bg-card shadow-[0_18px_50px_rgb(0_0_0/0.28)]"
        style={{ left: r.left, width: r.width, height, top: 0, paddingInline: open.inset }}
        initial={{ y: r.top, scale: 0.97 }} animate={{ y: place?.previewTop ?? r.top, scale: activity ? 1 : 1.02 }} exit={{ y: r.top, scale: 1, opacity: 0 }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 30 }}
        onClick={() => { if (onPreview) pick({ label: '', icon: null, onSelect: onPreview }); else close(); }}>
        <div ref={previewHost} className="pointer-events-none" />
      </motion.div>
      <motion.div ref={menuRef} role="menu" onKeyDown={groupKeys} aria-label={open.label}
        className="context-menu absolute overflow-y-auto overscroll-contain rounded-[var(--radius-control)] shadow-[0_12px_40px_rgb(0_0_0/0.22)]"
        style={{ top: place?.menuTop ?? r.bottom + GAP, left: place?.left ?? r.left, width: place?.width ?? 260, visibility: place ? 'visible' : 'hidden', transformOrigin: `${open.alignRight ? 'right' : 'left'} ${place?.below === false ? 'bottom' : 'top'}` }}
        initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
        transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 34 }}>
        {open.groups.map((g, gi) => (
          <div key={gi} role="group" className={gi ? 'border-t-[7px] border-[var(--menu-gap)]' : ''}>
            {g.map((item, i) => (
              <button key={item.label} type="button" role="menuitem" data-initial={gi === 0 && i === 0 ? '' : undefined}
                className={`flex min-h-[46px] w-full items-center justify-between gap-4 px-4 text-left text-[17px] outline-none focus-visible:bg-[var(--menu-press)] active:bg-[var(--menu-press)] ${i ? 'border-t border-[var(--menu-line)]' : ''} ${item.destructive ? 'text-bad' : ''}`}
                onClick={() => pick(item)}>
                <span>{item.label}</span>
                <span className="flex-none [&_svg]:size-[20px]" aria-hidden>{item.icon}</span>
              </button>
            ))}
          </div>
        ))}
      </motion.div>
    </div>
  );
}
