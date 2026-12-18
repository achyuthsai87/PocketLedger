/**
 * Links in the app follow the finger at once. On iPhone, Safari holds back the click on a link by
 * about 400 ms after the finger lifts (measured with the diagnostic log; buttons take about 85 ms).
 * A short, still touch on an in-app link is followed on pointerup instead, and the late native
 * click for it is dropped. Scrolls (pointercancel), moves over 10 px and long presses are left alone.
 */
const SLOP = 10;
const LONG_PRESS_MS = 450;

let down: { a: HTMLAnchorElement; x: number; y: number; t: number } | null = null;
let followed: { a: HTMLAnchorElement; t: number } | null = null;

const linkOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLAnchorElement>('a[href^="#/"]') : null;

export function installFastTap() {
  addEventListener('pointerdown', (e) => {
    down = null;
    if (e.pointerType !== 'touch' || !e.isPrimary) return;
    const a = linkOf(e.target);
    if (a) down = { a, x: e.clientX, y: e.clientY, t: performance.now() };
  }, true);
  addEventListener('pointermove', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > SLOP) down = null;
  }, true);
  addEventListener('pointercancel', () => { down = null; }, true);
  addEventListener('pointerup', (e) => {
    const start = down;
    down = null;
    if (!start || e.pointerType !== 'touch' || linkOf(e.target) !== start.a) return;
    if (performance.now() - start.t > LONG_PRESS_MS || Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) return;
    followed = { a: start.a, t: performance.now() };
    start.a.click();
  }, true);
  addEventListener('click', (e) => {
    if (!followed || !e.isTrusted) return;
    const late = linkOf(e.target) === followed.a && performance.now() - followed.t < 1000;
    followed = null;
    if (!late) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
