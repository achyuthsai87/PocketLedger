import { useEffect, useRef, type PointerEvent, type MouseEvent } from 'react';

type DockPointer = PointerEvent<HTMLElement>;

// Keep preview movement outside React and commit through the existing tab link
// only on release. Pointer capture belongs to the original link so taps still work.
export function useDockSlide() {
  const gesture = useRef<{
    source: HTMLAnchorElement; id: number; start: number; y: number; left: number; width: number;
    tabs: { link: HTMLAnchorElement; rect: DOMRect }[];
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
    const dx = Math.abs(event.clientX - g.start);
    const dy = Math.abs(event.clientY - g.y);
    if (!g.sliding) {
      if (Math.max(dx, dy) < 7) return;
      suppressClick.current = true;
      dock.removeAttribute('data-pressed');
      if (dx < dy * 1.4) {
        // Let an ambiguous start settle into a horizontal slide, but never
        // turn a vertical gesture or a diagonal release into a tap.
        if (dy >= dx || event.type === 'pointerup') g.cancelled = true;
        return;
      }
      g.sliding = true;
    }
    const { clientX, clientY } = event;
    const target = g.tabs.find(({ rect }) =>
      clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom
    )?.link;
    // Resolve release synchronously even if the last frame hasn't painted.
    if (event.type === 'pointerup') return target;
    g.x = Math.min(4, Math.max(0, (clientX - g.left) / g.width));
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
    dock.removeAttribute('data-pressed');
    dock.style.removeProperty('--press-offset');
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
    if (link && link !== g.source && !link.hasAttribute('aria-current')) link.click();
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
      const source = (event.target as Element).closest<HTMLAnchorElement>('.dock-tab');
      if (!source || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const dock = event.currentTarget;
      const tabs = Array.from(dock.querySelectorAll<HTMLAnchorElement>('.dock-tab'),
        link => ({ link, rect: link.getBoundingClientRect() }));
      const first = tabs[0]!.rect;
      const index = Array.from(dock.children).indexOf(source);
      dock.style.setProperty('--press-offset', index * 100 + '%');
      dock.setAttribute('data-pressed', '');
      source.setPointerCapture(event.pointerId);
      gesture.current = { source, id: event.pointerId, start: event.clientX, y: event.clientY,
        tabs, x: index, left: first.left + first.width / 2, width: first.width, sliding: false, cancelled: false };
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
