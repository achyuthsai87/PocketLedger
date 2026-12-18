import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';

/** A pull must start on the header or at the top of the list. Never take
 * over a native scroll already in progress, even if it reaches the top. */
export function usePullDown(panel: RefObject<HTMLElement | null>, enabled: boolean, close: () => void) {
  const list = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(close);
  useEffect(() => {
    const el = panel.current;
    const body = list.current;
    if (!enabled || !el || !body) return;
    let start: Touch | undefined;
    let distance = 0;

    const reset = () => {
      start = undefined;
      distance = 0;
      el.removeAttribute('data-pulling');
      el.style.removeProperty('translate');
    };
    const begin = (e: TouchEvent) => {
      reset();
      if (e.touches.length !== 1 || (body.contains(e.target as Node) && body.scrollTop > 0)) return;
      start = e.touches[0];
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const point = e.touches[0];
      if (!point || !e.cancelable || e.touches.length !== 1) return reset();
      const y = point.clientY - start.clientY;
      if (!el.hasAttribute('data-pulling')) {
        if (y <= 0 || Math.abs(point.clientX - start.clientX) > y) return reset();
        el.setAttribute('data-pulling', '');
      }
      e.preventDefault();
      distance = Math.max(0, y);
      el.style.translate = `0 ${distance}px`;
    };
    const end = (e: TouchEvent) => {
      if (distance < Math.min(100, el.clientHeight * 0.15)) return reset();
      if (e.cancelable) e.preventDefault();
      start = undefined;
      // Keep the drag offset while the exit transform finishes the slide.
      dismiss();
    };
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', reset);
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', reset);
    };
  }, [enabled, panel]);
  return list;
}
