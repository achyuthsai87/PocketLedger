/**
 * The launch splash is part of index.html, so it is on screen from the first
 * paint, before this code has loaded. The app takes it away once its first
 * screen (or the error screen) has rendered.
 *
 * Nothing waits for the animation: the app underneath is usable the moment
 * this is called (the splash stops catching taps at once) and the splash
 * fades out over LEAVE_MS. If the P is still being written, the writing speeds
 * up (at most MAX_RATE times, so it never looks rushed) to finish within
 * FINISH_MS of that fade. With reduced motion the splash simply goes.
 */
const FINISH_MS = 200;
const LEAVE_MS = 320;
const MAX_RATE = 4;

function reducedMotion(): boolean {
  return document.documentElement.dataset.motion === 'reduce' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function hideSplash(): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('splash');
  if (!el || el.dataset.state === 'leaving') return;
  el.dataset.state = 'leaving';
  el.setAttribute('aria-hidden', 'true');
  if (reducedMotion()) {
    el.remove();
    return;
  }
  try {
    const mine = (document.getAnimations?.() ?? []).filter((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      return !!target && el.contains(target);
    });
    // One rate for the whole sequence keeps its choreography; the bowl is the last stroke of the P.
    const bowl = mine.find((a) => (a.effect as KeyframeEffect | null)?.target?.classList.contains('splash-ink-bowl'));
    const left = bowl ? Number(bowl.effect?.getComputedTiming().endTime) - Number(bowl.currentTime ?? 0) : 0;
    const rate = Number.isFinite(left) ? Math.min(MAX_RATE, Math.max(1, left / FINISH_MS)) : 1;
    if (rate > 1) for (const a of mine) a.playbackRate = rate;
  } catch {
    // Finishing the drawing early is only cosmetic.
  }
  window.setTimeout(() => el.remove(), LEAVE_MS + 80);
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
