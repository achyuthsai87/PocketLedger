import { useRef, type PointerEvent, type MouseEvent } from 'react';

type DockPointer = PointerEvent<HTMLElement>;

// Keep preview movement outside React and commit through the existing tab link
// only on release. Pointer capture belongs to the original link so taps still work.
export function useDockSlide() {
  const gesture = useRef<{
    id: number; start: number; y: number; left: number; width: number;
    sliding: boolean; cancelled: boolean;
  } | null>(null);
  const suppressClick = useRef(false);

  function move(event: DockPointer) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId || g.cancelled) return;
    const dx = Math.abs(event.clientX - g.start);
    const dy = Math.abs(event.clientY - g.y);
    if (!g.sliding) {
      if (Math.max(dx, dy) < 7) return;
      suppressClick.current = true;
      if (dy > dx) { g.cancelled = true; return; }
      g.sliding = true;
      event.currentTarget.setAttribute('data-sliding', '');
    }
    const dock = event.currentTarget;
    const x = Math.min(4, Math.max(0, (event.clientX - g.left) / g.width));
    dock.style.setProperty('--slide', x * 100 + '%');
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLAnchorElement>('.dock-tab');
    const link = target && dock.contains(target) ? target : null;
    const previous = dock.querySelector('[data-preview]');
    if (previous !== link) {
      previous?.removeAttribute('data-preview');
      link?.setAttribute('data-preview', '');
    }
    return link;
  }

  function finish(event: DockPointer) {
    const g = gesture.current;
    if (!g || g.id !== event.pointerId) return;
    const link = event.type === 'pointerup' ? move(event) : null;
    gesture.current = null;
    const dock = event.currentTarget;
    dock.removeAttribute('data-sliding');
    dock.style.removeProperty('--slide');
    dock.querySelector('[data-preview]')?.removeAttribute('data-preview');
    if (link && !link.hasAttribute('aria-current')) link.click();
  }

  return {
    onPointerDown(event: DockPointer) {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick.current = false;
      const source = (event.target as Element).closest<HTMLAnchorElement>('.dock-tab');
      if (!source || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const first = event.currentTarget.querySelector('.dock-tab')!.getBoundingClientRect();
      source.setPointerCapture(event.pointerId);
      gesture.current = { id: event.pointerId, start: event.clientX, y: event.clientY,
        left: first.left + first.width / 2, width: first.width, sliding: false, cancelled: false };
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
