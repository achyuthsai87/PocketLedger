import { useEffect, useRef, type PointerEvent, type MouseEvent } from 'react';

type DockPointer = PointerEvent<HTMLElement>;

// Keep preview movement outside React and commit through the existing tab link
// only on release. Pointer capture belongs to the original link so taps still work.
export function useDockSlide() {
  const gesture = useRef<{
    source: HTMLElement; id: number; start: number; left: number; width: number;
    tabs: HTMLAnchorElement[];
    target?: HTMLAnchorElement; preview?: HTMLAnchorElement;
    frame?: number; x: number;
    sliding: boolean; cancelled: boolean;
  } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => () => {
    const pending = gesture.current?.frame;
    if (pending !== undefined) cancelAnimationFrame(pending);
  }, []);

  function move(event: DockPointer) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId || g.cancelled) return;
    const dock = event.currentTarget;
    if (!g.sliding) {
      if (Math.abs(event.clientX - g.start) <= 8) return;
      suppressClick.current = true;
      g.sliding = true;
    }
    // Follow the pointer continuously. Slot 2 belongs to Add, so the
    // nearest tab jumps from slot 1 to 3 just after the midpoint.
    g.x = Math.min(4, Math.max(0, (event.clientX - g.left) / g.width));
    const target = g.tabs[g.x <= .5 ? 0 : g.x <= 2 ? 1 : g.x <= 3.5 ? 2 : 3];
    if (event.type === 'pointerup') return target;
    g.target = target;
    if (g.frame !== undefined) return;
    g.frame = requestAnimationFrame(() => {
      g.frame = undefined;
      if (!dock.hasAttribute('data-sliding')) dock.setAttribute('data-sliding', '');
      dock.style.setProperty('--slide', g.x * 100 + '%');
      if (g.preview !== g.target) {
        g.preview?.removeAttribute('data-preview');
        g.target?.setAttribute('data-preview', '');
        g.preview = g.target;
      }
    });
  }

  function finish(event: DockPointer) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    if (event.type !== 'pointerup') suppressClick.current = true;
    const link = event.type === 'pointerup' ? move(event) : null;
    gesture.current = null;
    const dock = event.currentTarget;
    if (g.frame !== undefined) cancelAnimationFrame(g.frame);
    dock.removeAttribute('data-sliding');
    dock.style.removeProperty('--slide');
    g.preview?.removeAttribute('data-preview');
    // A clean touch commits on lift. Safari can otherwise wait before
    // delivering a click. The capture handler discards that extra click.
    if (event.type === 'pointerup' && event.pointerType === 'touch' && !g.cancelled && !g.sliding) {
      suppressClick.current = true;
      if (g.source.contains(document.elementFromPoint(event.clientX, event.clientY))) g.source.click();
      return;
    }
    link?.click();
  }

  return {
    onPointerDown(event: DockPointer) {
      if (gesture.current) {
        gesture.current.cancelled = true;
        suppressClick.current = true;
        return;
      }
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick.current = false;
      if ((event.target as Element).closest('[data-add]')) return;
      const source = (event.target as Element).closest<HTMLAnchorElement>('.dock-tab') ?? event.currentTarget;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const dock = event.currentTarget;
      const tabs = Array.from(dock.querySelectorAll<HTMLAnchorElement>('.dock-tab'));
      const { left, width } = dock.getBoundingClientRect();
      source.setPointerCapture(event.pointerId);
      gesture.current = { source, id: event.pointerId, start: event.clientX,
        tabs, x: 0, left: left + width / 10, width: width / 5, sliding: false, cancelled: false };
    },
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    onClickCapture(event: MouseEvent<HTMLElement>) {
      // Ignore the original pointer click, preserving keyboard and link.click().
      if (suppressClick.current && event.detail > 0) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
  };
}
