import { useEffect, useEffectEvent, useRef, type RefObject } from 'react';
import { trace, traceFrames } from '@/app/trace';

/** A pull must start on the header or at the top of the list. Never take
 * over a native scroll already in progress, even if it reaches the top. */
// askFirst: unsaved changes. The panel springs back and close() asks before anything goes, as on iOS.
export function usePullDown(panel: RefObject<HTMLElement | null>, enabled: boolean, close: () => void, askFirst = false) {
  const list = useRef<HTMLDivElement>(null);
  const dismiss = useEffectEvent(close);
  const mustAsk = useEffectEvent(() => askFirst);
  useEffect(() => {
    const el = panel.current;
    const body = list.current;
    if (!enabled || !el || !body) return;
    let start: Touch | undefined;
    let distance = 0;

    let lastY = 0;
    let lastTime = 0;
    let speed = 0;
    let path: number[] = [];
    const reset = () => {
      start = undefined;
      distance = lastY = speed = 0;
      path = [];
      el.removeAttribute('data-pulling');
      el.style.removeProperty('translate');
    };
    const begin = (e: TouchEvent) => {
      reset();
      if (e.target instanceof Element && e.target.closest('[data-reorder-handle], input, textarea, select, [contenteditable=true], [role=slider]')) return;
      if (e.touches?.length !== 1 || (body.contains(e.target as Node) && body.scrollTop > 0)) return;
      start = e.touches[0];
      lastTime = e.timeStamp;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const point = e.touches?.[0];
      if (!point || !e.cancelable || e.touches.length !== 1) {
        if (el.hasAttribute('data-pulling')) trace('pull', `dropped mid-drag at ${distance.toFixed(0)}px (${!e.cancelable ? 'iOS took over the scroll' : 'second finger'}): ${path.join(' ')}`);
        return reset();
      }
      const y = point.clientY - start.clientY;
      if (!el.hasAttribute('data-pulling')) {
        const x = Math.abs(point.clientX - start.clientX);
        // A little finger jitter on a control is still a tap.
        if (Math.max(x, Math.abs(y)) < 6) return;
        if (y <= 0 || x * 1.2 > y) return reset();
        el.setAttribute('data-pulling', '');
        trace('pull', 'starts');
      }
      e.preventDefault();
      distance = Math.max(0, y);
      const elapsed = e.timeStamp - lastTime;
      if (elapsed >= 8) {
        speed = (distance - lastY) / elapsed;
        lastTime = e.timeStamp;
        lastY = distance;
      }
      path.push(Math.round(distance));
      el.style.translate = `0 ${distance}px`;
    };
    const end = (e: TouchEvent) => {
      const flick = distance >= 48 && speed > 0.7 && e.timeStamp - lastTime < 80;
      if (start && el.hasAttribute('data-pulling')) trace('pull', `released at ${distance.toFixed(0)}px, ${speed.toFixed(2)}px/ms: ${path.join(' ')}`);
      if (!flick && distance < Math.min(100, el.clientHeight * 0.15)) {
        if (el.hasAttribute('data-pulling')) traceFrames('pull-back', el, 20);
        return reset();
      }
      if (e.cancelable) e.preventDefault();
      const reduce = document.documentElement.dataset.motion === 'reduce' ||
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduce) {
        reset();
        dismiss();
        return;
      }
      if (mustAsk()) {
        const from = distance;
        reset();
        el.animate?.([{ translate: `0 ${from}px` }, { translate: '0 0' }], { duration: 300, easing: 'cubic-bezier(.32,.72,0,1)' });
        dismiss();
        return;
      }
      traceFrames('pull-close', el, 30);
      start = undefined;
      // Finish the slide from where the finger let go, then close with the panel already off screen.
      // Handing the drag to the exit animation made it restart from the wrong place for a frame.
      const height = el.getBoundingClientRect().height;
      const slide = el.animate?.([{ translate: `0 ${distance}px` }, { translate: `0 ${height}px` }],
        { duration: Math.max(140, Math.min(280, (height - distance) / Math.max(speed, 1.2))), easing: 'cubic-bezier(0.3, 0.48, 0.45, 1)', fill: 'forwards' });
      const done = () => {
        el.style.translate = `0 ${height}px`;
        dismiss();
      };
      if (slide) slide.onfinish = done;
      else done();
    };
    window.addEventListener('blur', reset);
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', reset);
    return () => {
      window.removeEventListener('blur', reset);
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', reset);
    };
  }, [enabled, panel]);
  return list;
}
