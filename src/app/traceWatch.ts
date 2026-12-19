/**
 * Behaviour detectors for the diagnostic log. They run only while recording is on, and they flag
 * what a person sees go wrong, so a log can be read without a description:
 *
 * - JUMP: after a screen change, Back, a sheet or a return to the app, the page title, the scroll
 *   position or the tab bar snaps to a new place or moves and comes back (a blink), with no finger on
 *   the screen. A smooth movement over many frames (an animation) is not flagged.
 * - BLANK: the screen shows no content for some frames after a screen change.
 * - FLASH: a sheet, menu, dialog, pop-up or toast appears and disappears within 0.3 s.
 * - LOST-PLACE: Back returns to a screen or to the You sheet at a different scroll position.
 * - DEAD-TAP: a tap that changes nothing on screen within half a second.
 * - MISSED-TAP: a still, short touch on a button or link that never became a tap.
 * - COLOUR-FLASH: the theme switches and switches back within a second.
 * - scroll: one line per scroll (what scrolled, from where to where, how long, how smooth), with
 *   SCROLL-JANK when frames were dropped while it moved, and STUCK-SCROLL when a finger swiped a
 *   scrollable area and nothing moved.
 *
 * Nothing here reads amounts, names or notes: only positions, element roles and short labels.
 */

type Log = (kind: string, detail?: string) => void;
let log: Log = () => {};
let installed = false;
let active = false;

const OVERLAY = '[role=dialog],[role=alertdialog],[role=menu],[data-overlay],.toaster > *';

function name(el: Element | null | undefined): string {
  if (!el) return '?';
  const text = el.getAttribute('aria-label') || el.querySelector('h1,h2,h3')?.textContent || (el as HTMLElement).innerText || '';
  const clean = text.replace(/\s+/g, ' ').replace(/[-−+]?[$€£₹¥]\s?[\d.,]+/g, '#').trim().slice(0, 32);
  const role = el.getAttribute('role') || (el.hasAttribute('data-overlay') ? 'overlay' : el.tagName.toLowerCase());
  return `${role} "${clean}"`;
}

// ---- finger state: movement while a finger is down (or a wheel) is the person, not a bug ----
let touching = false;
let lastHand = -Infinity;
const hand = () => { lastHand = performance.now(); };

// ---- anything changed on screen (for dead taps) ----
let mutations = 0;

// ---- JUMP and BLANK: watch the page for ~0.6 s after an event ----
type Track = { key: string; id: unknown; label: string; values: number[] };
let watchUntil = 0;
let watchReason = '';
let watching = false;
let tracks = new Map<string, Track>();
let blankFrames = 0;
let watchStarted = 0;

function title(): Element | null {
  const main = document.getElementById('main');
  return main?.querySelector('h1') ?? null;
}

/** `id` names what is being followed (an element, or the screen for the scroll position): when it
 * changes, a new screen is showing, so its history starts afresh. */
function sample(key: string, id: unknown, label: string, value: number | undefined) {
  if (value === undefined || id == null) return;
  let t = tracks.get(key);
  if (!t || t.id !== id) {
    if (t) judge(t);
    t = { key, id, label, values: [] };
    tracks.set(key, t);
  }
  const v = Math.round(value);
  if (t.values[t.values.length - 1] !== v) t.values.push(v);
}

function judge(t: Track) {
  const v = t.values;
  if (v.length < 2) return;
  if (lastHand > watchStarted) return; // the person scrolled or dragged while it was watched
  const steps = v.slice(1).map((x, i) => x - v[i]!);
  const big = steps.filter(s => Math.abs(s) > 6);
  if (!big.length) return;
  const reverses = steps.some((s, i) => i > 0 && Math.sign(s) !== Math.sign(steps[i - 1]!) && Math.abs(s) > 6 && Math.abs(steps[i - 1]!) > 6);
  // Snapped: one or two big steps, not a smooth run of many small ones (an animation or smooth scroll).
  // The scroll position of a screen coming back is set once by design: only a blink (there and
  // back) counts. The title and the tab bar should never snap.
  const snapped = t.key !== 'scroll' && steps.length <= 2 && Math.abs(v[v.length - 1]! - v[0]!) > 20;
  if (reverses || snapped) {
    const what = t.key === 'title' ? `title "${t.label}" top` : t.key === 'scroll' ? `page scroll ${t.label}`
      : t.key === 'small' ? `small title "${t.label}" shown (100) / hidden (0)` : 'tab bar top';
    log('JUMP', `${what} ${v.slice(0, 12).join(' → ')}${v.length > 12 ? ' …' : ''} · after ${watchReason}`);
  }
}

function sampleAll() {
  const main = document.getElementById('main');
  const h = title();
  sample('title', h, (h?.textContent ?? '').trim().slice(0, 24), h?.getBoundingClientRect().top);
  // The scroll position belongs to the screen showing: the route plus its title element.
  sample('scroll', h ? `${route()}|${h.textContent}` : null, route(), main?.scrollTop);
  const dock = document.querySelector('nav.dock');
  sample('dock', dock, '', dock?.getBoundingClientRect().top);
  // The small title in the pinned bar: on a screen that comes back scrolled it must be there from the
  // first frame (100 = shown, 0 = hidden), never appear a frame late or blink.
  const small = document.querySelector('.nav-bar .nav-title');
  sample('small', small, (small?.textContent ?? '').trim().slice(0, 24), small ? (small.hasAttribute('data-shown') ? 100 : 0) : undefined);
  return main;
}

function watchFrame() {
  if (!active) { watching = false; return; }
  const now = performance.now();
  const main = sampleAll();
  if (main && !main.querySelector('h1,h2,[role=heading]') && !(main.textContent ?? '').trim()) blankFrames += 1;
  if (now < watchUntil) { requestAnimationFrame(watchFrame); return; }
  watching = false;
  for (const t of tracks.values()) judge(t);
  tracks = new Map();
  if (blankFrames > 2) log('BLANK', `the screen showed nothing for ${blankFrames} frames · after ${watchReason}`);
  blankFrames = 0;
}

function watchLayout(reason: string) {
  watchReason = reason;
  watchUntil = performance.now() + 600;
  if (watching) return;
  watching = true;
  watchStarted = performance.now();
  tracks = new Map();
  blankFrames = 0;
  // Sample from the next frame on, never now: an event can be logged in the middle of a render,
  // when the page is between two states that are never drawn.
  requestAnimationFrame(watchFrame);
}

// ---- LOST-PLACE: where each screen and sheet was, to check Back lands there ----
const screenScroll = new Map<string, number>();
const sheetScroll = new Map<string, number>();
let popAt = 0;
const route = () => location.hash || '#/';
const sheetBody = (d: Element) => d.querySelector('.overflow-y-auto');

function checkPlace(where: string, expected: number | undefined, actual: () => number | undefined) {
  if (expected === undefined || expected < 40) return;
  window.setTimeout(() => {
    const now = actual();
    if (now === undefined || lastHand > popAt) return;
    if (Math.abs(now - expected) > 40) log('LOST-PLACE', `${where} came back at ${Math.round(now)} instead of ${Math.round(expected)}`);
  }, 700);
}

// ---- FLASH: overlays that live under 0.3 s ----
const born = new WeakMap<Element, number>();

function onMutations(records: MutationRecord[]) {
  mutations += records.length;
  if (!active) return;
  const now = performance.now();
  for (const r of records) {
    if (r.type === 'attributes' && r.target === document.documentElement && r.attributeName === 'data-theme') themeChanged();
    for (const n of r.addedNodes) {
      if (!(n instanceof Element)) continue;
      const found = n.matches(OVERLAY) ? [n] : [...n.querySelectorAll(OVERLAY)].slice(0, 4);
      for (const el of found) {
        born.set(el, now);
        if (el.getAttribute('role') === 'dialog' && popAt > now - 1000) {
          const label = el.getAttribute('aria-label') ?? '';
          checkPlace(`sheet "${label}"`, sheetScroll.get(label), () => sheetBody(el)?.scrollTop);
        }
      }
    }
    for (const n of r.removedNodes) {
      if (!(n instanceof Element)) continue;
      const found = n.matches(OVERLAY) ? [n] : [...n.querySelectorAll(OVERLAY)].slice(0, 4);
      for (const el of found) {
        const at = born.get(el);
        if (at !== undefined && now - at < 300) log('FLASH', `${name(el)} was on screen for only ${Math.round(now - at)}ms`);
      }
    }
  }
}

// ---- COLOUR-FLASH ----
let themeAt = 0;
let themeWas = '';
function themeChanged() {
  const now = performance.now();
  const theme = document.documentElement.dataset.theme ?? '';
  if (themeWas && theme !== themeWas) {
    log('theme', `${themeWas} → ${theme}`);
    if (now - themeAt < 1000) log('COLOUR-FLASH', `the theme switched twice within ${Math.round(now - themeAt)}ms`);
  }
  themeAt = now;
  themeWas = theme;
}

// ---- DEAD-TAP and MISSED-TAP ----
let down: { x: number; y: number; at: number; el: Element | null; moved: boolean } | null = null;
let lastClick = 0;
let lastTapTarget: Element | null = null;
let lastTapAt = 0;
const INTERACTIVE = 'a,button,[role=button],[role=radio],[role=switch],[role=tab],[role=menuitem],input,select,textarea,label';

function onClick(e: MouseEvent) {
  lastClick = performance.now();
  const target = (e.target as Element | null)?.closest(INTERACTIVE);
  if (!target || target.matches('input,select,textarea,label')) return; // typing and pickers change nothing visible at once
  // A link to the screen already showing (the current tab, at the top) does nothing by design.
  if (target.matches('a[href]') && target.getAttribute('href') === route()) return;
  // One tap can arrive twice (the fast tap on links, then the browser's own click): judge it once.
  if (target === lastTapTarget && performance.now() - lastTapAt < 1000) return;
  lastTapTarget = target;
  lastTapAt = performance.now();
  const before = mutations;
  const hash = route();
  const main = document.getElementById('main');
  const scroll = main?.scrollTop ?? 0;
  const what = name(target).replace(/^\w+ /, `${target.tagName.toLowerCase()} `);
  window.setTimeout(() => {
    if (mutations === before && route() === hash && (main?.scrollTop ?? 0) === scroll) log('DEAD-TAP', `${what} changed nothing on screen`);
  }, 500);
}

function onDown(e: PointerEvent) {
  touching = true;
  down = { x: e.clientX, y: e.clientY, at: performance.now(), el: (e.target as Element | null)?.closest(INTERACTIVE) ?? null, moved: false };
}
function onMove(e: PointerEvent) {
  if (touching) hand();
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) down.moved = true;
}
function onUp() {
  touching = false;
  const d = down;
  down = null;
  if (!d?.el || d.moved || performance.now() - d.at > 600) return;
  const upAt = performance.now();
  window.setTimeout(() => {
    if (lastClick < d.at && d.el?.isConnected) log('MISSED-TAP', `${name(d.el).replace(/^\w+ /, `${d.el.tagName.toLowerCase()} `)} was touched but the tap never arrived`);
  }, Math.max(0, 450 - (performance.now() - upAt)));
}

// ---- scroll: one line per scroll, and its smoothness ----
type Scroll = { el: Element; from: number; to: number; start: number; lastEvent: number; frames: number[]; lastFrame: number; byHand: boolean };
let scrolling: Scroll | null = null;
let lastScreenChange = -Infinity;

function scrollName(el: Element): string {
  if (el instanceof HTMLElement && el.id === 'main') return `screen ${route()}`;
  const dialog = el.closest('[role=dialog],[role=alertdialog]');
  if (dialog) return `sheet "${dialog.getAttribute('aria-label') ?? ''}"`;
  if (el === document.scrollingElement || el === document.documentElement || el === document.body) return 'page (should not scroll)';
  return `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? ` "${el.getAttribute('aria-label')}"` : ''}`;
}

function scrollFrame(now: number) {
  const s = scrolling;
  if (!s || !active) return;
  s.frames.push(now - s.lastFrame);
  s.lastFrame = now;
  if (now - s.lastEvent > 160) { endScroll(s); return; }
  requestAnimationFrame(scrollFrame);
}

function endScroll(s: Scroll) {
  scrolling = null;
  const moved = Math.round(s.to - s.from);
  if (!moved) return;
  const gaps = s.frames.slice(1);
  const worst = gaps.length ? Math.round(Math.max(...gaps)) : 0;
  // A frame over 25 ms is at least one missed frame at 60 Hz (more on a 120 Hz iPhone).
  const dropped = gaps.filter(g => g > 25).length;
  const ms = Math.round(s.lastEvent - s.start);
  // Timed from its first movement (the line is written once it has settled).
  log('scroll', `${scrollName(s.el)} ${Math.round(s.from)} → ${Math.round(s.to)} (${moved > 0 ? 'down' : 'up'} ${Math.abs(moved)}) in ${ms}ms · ${s.byHand ? 'finger' : 'by the app'} · worst frame ${worst}ms${dropped ? ` · ${dropped} slow frames` : ''}`);
  // Only a scroll by finger can stutter: the app's own jumps to a place are a single step.
  if (s.byHand && (worst > 50 || dropped > 3)) log('SCROLL-JANK', `${scrollName(s.el)} stuttered: ${dropped} slow frames, worst ${worst}ms`);
}

function onScroll(e: Event) {
  if (!active) return;
  const el = e.target === document ? document.scrollingElement : e.target as Element | null;
  if (!el) return;
  const top = (el as HTMLElement).scrollTop;
  if (el instanceof HTMLElement && el.id === 'main') screenScroll.set(route(), top);
  else {
    const dialog = el.closest('[role=dialog]');
    const label = dialog?.getAttribute('aria-label');
    if (label && sheetBody(dialog!) === el) sheetScroll.set(label, top);
  }
  touchScrolled = true;
  const now = performance.now();
  if (scrolling && scrolling.el !== el) endScroll(scrolling);
  if (!scrolling) {
    // Right after a screen change the scroll is the app placing the screen, whatever the finger did last.
    const placing = now - lastScreenChange < 400;
    scrolling = { el, from: lastTop.get(el) ?? top, to: top, start: now, lastEvent: now, frames: [], lastFrame: now, byHand: !placing && (touching || now - lastHand < 1200) };
    requestAnimationFrame(scrollFrame);
  }
  scrolling.to = top;
  scrolling.lastEvent = now;
  lastTop.set(el, top);
}
const lastTop = new WeakMap<Element, number>();

// ---- STUCK-SCROLL: a finger swiped a scrollable area and nothing scrolled ----
let swipe: { y: number; x: number; box: Element | null; top: number } | null = null;
let touchScrolled = false;
function scrollBox(el: Element | null): Element | null {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}
function onTouchStart(e: TouchEvent) {
  if (!active || e.touches.length !== 1) { swipe = null; return; }
  const t = e.touches[0]!;
  const box = scrollBox(e.target as Element);
  swipe = { y: t.clientY, x: t.clientX, box, top: box?.scrollTop ?? 0 };
  if (box) lastTop.set(box, box.scrollTop);
  touchScrolled = false;
}
function onTouchEnd(e: TouchEvent) {
  const s = swipe;
  swipe = null;
  const t = e.changedTouches[0];
  if (!active || !s?.box || !t) return;
  const dy = t.clientY - s.y;
  if (Math.abs(dy) < 40 || Math.abs(t.clientX - s.x) > Math.abs(dy)) return;
  const box = s.box;
  // At the top, a pull down is the sheet's pull-to-close or the bounce; at the bottom, a push up is the bounce.
  const atTop = s.top <= 0 && dy > 0;
  const atEnd = s.top >= box.scrollHeight - box.clientHeight - 1 && dy < 0;
  if (atTop || atEnd) return;
  window.setTimeout(() => {
    if (!touchScrolled && box.scrollTop === s.top) log('STUCK-SCROLL', `${scrollName(box)} did not move for a ${Math.round(Math.abs(dy))}px swipe ${dy < 0 ? 'up' : 'down'} at ${Math.round(s.top)}`);
  }, 120);
}

/** What happened just before a slow frame, so a freeze can be tied to its cause. */
let recent: { kind: string; detail: string; at: number } | null = null;
export function slowContext(): string {
  if (!recent) return '';
  const ago = performance.now() - recent.at;
  return ago < 1500 ? ` · ${Math.round(ago)}ms after ${recent.kind}${recent.detail ? ` ${recent.detail.slice(0, 40)}` : ''}` : '';
}

/** Every logged event passes through here: some start a watch for jumps and lost places. */
export function noteEvent(kind: string, detail: string) {
  if (!active) return;
  // Context for slow frames: the last ordinary event, never another flag.
  if (kind !== 'press' && !/^[A-Z]/.test(kind)) recent = { kind, detail, at: performance.now() };
  if (kind === 'route' || kind === 'popstate') lastScreenChange = performance.now();
  if (kind === 'popstate') {
    popAt = performance.now();
    // popstate precedes React replacing the outgoing tab's scroll container.
    const destination = route();
    checkPlace(`screen ${destination}`, screenScroll.get(destination), () =>
      route() === destination ? document.getElementById('main')?.scrollTop : undefined);
  }
  if (kind === 'route' || kind === 'popstate' || kind === 'sheet' || kind === 'visible' || kind === 'layers') watchLayout(`${kind}${detail ? ` ${detail.slice(0, 40)}` : ''}`);
}

/** Start the detectors (once), and switch them on or off with the log. */
export function installWatchers(write: Log, on: boolean) {
  log = write;
  active = on;
  if (!on || installed) return;
  installed = true;
  themeWas = document.documentElement.dataset.theme ?? '';
  new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  addEventListener('pointerdown', onDown, true);
  addEventListener('pointermove', onMove, { capture: true, passive: true });
  addEventListener('pointerup', onUp, true);
  addEventListener('pointercancel', () => { touching = false; down = null; hand(); }, true);
  addEventListener('wheel', hand, { capture: true, passive: true });
  addEventListener('touchmove', hand, { capture: true, passive: true });
  addEventListener('click', onClick, true);
  // Each scroll: one line, its smoothness, and where each screen and sheet is (for the Back check).
  addEventListener('scroll', onScroll, { capture: true, passive: true });
  addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
  addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
}
