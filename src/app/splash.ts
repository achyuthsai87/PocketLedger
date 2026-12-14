/**
 * The launch splash is part of index.html, so it is on screen from the first
 * paint, before this code has loaded. index.html also decides whether this is
 * opening the app or coming back to it (<html data-launch="fresh|resume">).
 *
 * Opening: the whole animation plays at its own pace. The app calls
 * hideSplash() once its first screen has rendered; the splash then waits for
 * the logo and name to finish (if they haven't) and fades into the app.
 * Coming back (the app wasn't closed): there is no splash; it goes at once.
 * With reduced motion, or for an error screen, it also goes at once.
 */
const LEAVE_MS = 340;

function reducedMotion(): boolean {
  return document.documentElement.dataset.motion === 'reduce' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function leave(el: HTMLElement): void {
  el.dataset.state = 'leaving'; // stops catching taps and fades (index.html)
  el.setAttribute('aria-hidden', 'true');
  window.setTimeout(() => el.remove(), LEAVE_MS + 80);
}

export function hideSplash(opts: { now?: boolean } = {}): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('splash');
  if (!el) return;
  if (opts.now || document.documentElement.dataset.launch === 'resume' || reducedMotion()) {
    el.remove();
    return;
  }
  if (el.dataset.state) return; // already finishing or leaving
  el.dataset.state = 'finishing';
  // The logo and the name: the loading line and the long-wait note are not waited for.
  const sequence = (document.getAnimations?.() ?? []).filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target;
    return !!target && el.contains(target) && !!target.closest('.splash-logo, .splash-wordmark') && Number.isFinite(Number(a.effect?.getComputedTiming().endTime));
  });
  const left = Math.max(0, ...sequence.map((a) => Number(a.effect?.getComputedTiming().endTime) - Number(a.currentTime ?? 0)));
  if (!sequence.length || left <= 0) {
    leave(el);
    return;
  }
  let gone = false;
  const go = () => {
    if (!gone) { gone = true; leave(el); }
  };
  void Promise.all(sequence.map((a) => a.finished.catch(() => undefined))).then(go);
  window.setTimeout(go, left + 400); // in case the browser never reports the end
}

/** The theme and motion choices, kept where index.html can read them before the app loads. */
export function rememberLookForLaunch(theme: string, motion: string): void {
  try {
    localStorage.setItem('pl-theme', theme);
    localStorage.setItem('pl-motion', motion);
  } catch {
    // Private modes can refuse storage; the splash then follows the system theme.
  }
}

/* ---------- where you were, for coming back to the app ---------- */

const PLACE_KEY = 'pl-place';

/** Remember the screen and how far down it was scrolled (this app session only). */
export function rememberPlace(scrollY: number): void {
  try {
    sessionStorage.setItem(PLACE_KEY, JSON.stringify({ hash: location.hash || '#/', y: Math.max(0, Math.round(scrollY)) }));
  } catch {
    // Not remembering is harmless.
  }
}

/** On coming back to the app, how far down this screen was; otherwise 0. */
export function scrollToRestore(): number {
  try {
    if (document.documentElement.dataset.launch !== 'resume') return 0;
    const place = JSON.parse(sessionStorage.getItem(PLACE_KEY) ?? 'null') as { hash?: string; y?: number } | null;
    return place && place.hash === (location.hash || '#/') ? Math.max(0, Number(place.y) || 0) : 0;
  } catch {
    return 0;
  }
}
