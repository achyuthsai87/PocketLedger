/**
 * Accelerate a clean link tap without racing iOS's compatibility click. Cancel
 * that click at its source, before navigation can put another target in its
 * place. Keyboard, mouse and accessibility clicks keep their native path.
 */
const SLOP = 10;
const LONG_PRESS_MS = 450;

export function installFastTap() {
  let down: { link: HTMLAnchorElement; x: number; y: number; id: number; time: number; dragged: boolean } | undefined;
  const cancel = () => { down = undefined; };
  addEventListener('touchstart', e => {
    cancel();
    const point = e.touches?.[0];
    if (!point || e.touches?.length !== 1 || !(e.target instanceof Element)) return;
    const link = e.target.closest<HTMLAnchorElement>('a[href^="#/"]');
    // Dock links have their own pointer capture and cancellation rules.
    if (!link || link.closest('.dock') || link.target || link.hasAttribute('download')) return;
    down = { link, x: point.clientX, y: point.clientY, id: point.identifier, time: e.timeStamp, dragged: false };
  }, { capture: true, passive: true });

  const moved = (point: Touch | undefined) => !down || !point || point.identifier !== down.id ||
    Math.hypot(point.clientX - down.x, point.clientY - down.y) > SLOP;
  addEventListener('touchmove', e => {
    if (down && (e.touches?.length !== 1 || moved(e.touches?.[0]))) down.dragged = true;
  }, { capture: true, passive: true });
  addEventListener('pointercancel', cancel, true);
  addEventListener('touchcancel', cancel, true);
  addEventListener('touchend', e => {
    const tap = down;
    const point = e.changedTouches?.[0];
    const valid = !moved(point);
    cancel();
    if (!tap || !point || e.touches?.length || !e.cancelable || e.defaultPrevented ||
        e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
    // Let the long-press menu own the release. Never activate a link
    // that moved away while the finger was still on the screen.
    if (tap.dragged || !valid || e.timeStamp - tap.time >= LONG_PRESS_MS || tap.link.closest('[inert], [data-pulling]') ||
        !tap.link.contains(document.elementFromPoint(point.clientX, point.clientY))) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    tap.link.click();
  }, { passive: false });
}
