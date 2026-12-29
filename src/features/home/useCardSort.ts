import { useEffect, useRef, type PointerEvent } from 'react';

// Preview with transforms only. Keep the original order until release so a
// cancelled gesture never changes the saved dashboard or remounts cards.
export function useCardSort(enabled: boolean, commit: (from: number, to: number) => void) {
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), [enabled]);

  return function start(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0 || cancel.current) return;
    const handle = event.currentTarget;
    const container = handle.closest<HTMLElement>('[data-sheet-body]');
    const item = handle.closest<HTMLElement>('[data-sort-row]');
    if (!container || !item) return;
    const body = container, row = item;
    const rows = Array.from(body.querySelectorAll<HTMLElement>('[data-sort-row]'));
    const from = rows.indexOf(row);
    if (rows.length < 2 || from < 0) return;
    const rects = rows.map(node => node.getBoundingClientRect());
    const origin = rects[from]!;
    const bounds = body.getBoundingClientRect();
    const scroll = body.scrollTop;
    const pointer = event.pointerId;
    const initial = event.clientY;
    let y = initial, x = event.clientX, to = from, frame = 0;
    let lifted = false;
    const reduced = document.documentElement.dataset.motion === 'reduce' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 0 : 170;
    const inside = () => x >= bounds.left && x <= bounds.right && y >= bounds.top - 20 && y <= bounds.bottom + 20;

    function paint() {
      frame = 0;
      if (!lifted) return;
      const edge = Math.min(60, bounds.height / 5);
      const speed = Math.max(0, y - bounds.bottom + edge) - Math.max(0, bounds.top + edge - y);
      const before = body.scrollTop;
      if (inside() && speed) body.scrollTop += Math.sign(speed) * Math.min(12, Math.ceil(Math.abs(speed) / 5));
      if (before !== body.scrollTop) frame = requestAnimationFrame(paint);
      const delta = Math.max(rects[0]!.top - origin.top, Math.min(rects.at(-1)!.bottom - origin.bottom,
        y - initial + body.scrollTop - scroll));
      to = from;
      for (const [i, rect] of rects.entries()) {
        const mid = rect.top + rect.height / 2;
        if (i < from && origin.top + delta < mid) to = Math.min(i, to);
        if (i > from && origin.bottom + delta > mid) to = i;
      }
      rows.forEach((node,i) => {
        const shift = i === from ? delta : i >= to && i < from ? origin.height :
          i <= to && i > from ? -origin.height : 0;
        node.style.transform = 'translateY(' + shift + 'px)';
      });
      row.style.opacity = inside() ? '1' : '.55';
    }
    function lift() {
      if (lifted) return;
      lifted = true;
      rows.forEach(node => {
        if (node !== row) node.style.transition = 'transform ' + duration + 'ms ease-out';
      });
      row.dataset.lifted = '';
      paint();
    }
    const timer = window.setTimeout(lift, 240);
    function move(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointer) return;
      x = e.clientX;
      y = e.clientY;
      if (!lifted && Math.abs(y - initial) > 4) lift();
      if (lifted && !frame) frame = requestAnimationFrame(paint);
    }
    function end(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointer) return;
      move(e);
      cancelAnimationFrame(frame);
      paint();
      finish(inside());
    }
    function abort() { finish(false); }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        abort();
      }
    }
    function finish(drop: boolean) {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      cancel.current = null;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('lostpointercapture', abort);
      handle.removeEventListener('pointercancel', abort);
      window.removeEventListener('blur', abort);
      window.removeEventListener('resize', abort);
      window.removeEventListener('keydown', escape, true);
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
      if (!lifted) return;
      const delta = row.getBoundingClientRect().top - origin.top + body.scrollTop - scroll;
      delete row.dataset.lifted;
      row.style.opacity = '';
      rows.forEach(node => {
        node.style.transition = '';
        node.style.transform = '';
      });
      const target = !drop ? 0 : to > from ? rects[to]!.bottom - origin.bottom : rects[to]!.top - origin.top;
      if (drop && from !== to) commit(from, to);
      if (drop && duration) row.animate([{transform:'translateY(' + (delta - target) + 'px)'}, {transform:'none'}],
        {duration, easing:'cubic-bezier(.22,.78,.25,1)'});
    }
    handle.setPointerCapture(pointer);
    cancel.current = abort;
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('lostpointercapture', abort);
    handle.addEventListener('pointercancel', abort);
    window.addEventListener('blur', abort);
    window.addEventListener('resize', abort);
    window.addEventListener('keydown', escape, true);
  };
}
