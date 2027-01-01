import { useEffect, useEffectEvent, type RefObject } from 'react';

// Reserve vertical movement for native scrolling, including nested item lists.
export function useSwipeBack(panel: RefObject<HTMLElement | null>, enabled: boolean, close: () => void) {
  const back = useEffectEvent(close);
  useEffect(() => {
    const el = panel.current;
    if (!enabled || !el) return;
    let origin: Touch | undefined;
    function cancel() { origin = undefined; }
    function begin(e: TouchEvent) {
      cancel();
      const t = e.touches?.[0];
      if (!t || e.touches.length !== 1 || t.clientX - el!.getBoundingClientRect().left > 44) return;
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role=slider],.overflow-x-auto,[data-reorder-handle],[inert]')) return;
      origin = t;
    }
    function move(e: TouchEvent) {
      if (!origin) return;
      const t = e.touches?.[0];
      if (!t || t.identifier !== origin.identifier || e.touches.length !== 1) return cancel();
      const dx = t.clientX - origin.clientX;
      const dy = Math.abs(t.clientY - origin.clientY);
      if (dx < -8 || (dy > 8 && dy > dx)) return cancel();
      if (dx > 10 && dx > 2 * dy && e.cancelable) e.preventDefault();
    }
    function finish(e: TouchEvent) {
      const start = origin;
      cancel();
      const t = e.changedTouches?.[0];
      if (!start || !t || t.identifier !== start.identifier || e.touches.length) return;
      const dx = t.clientX - start.clientX;
      if (dx < 65 || dx < 2 * Math.abs(t.clientY - start.clientY)) return;
      if (e.cancelable) e.preventDefault();
      back();
    }
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('touchend', finish, { passive: false });
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchcancel', cancel);
      el.removeEventListener('touchend', finish);
    };
  }, [enabled, panel]);
}
