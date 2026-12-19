/**
 * Follow the iPhone's Display & Text Size setting. iOS Safari sizes the font keyword
 * -apple-system-body from that setting (17px at the default size), and the built CSS multiplies
 * every font size by --ts (see vite.config.ts). Elsewhere the keyword doesn't exist and --ts stays 1.
 * The largest accessibility sizes are capped where screens still fit a phone.
 */
const DEFAULT_BODY = 17;
const MIN = 14 / DEFAULT_BODY;
const MAX = 23 / DEFAULT_BODY;

export function textScaleFor(bodyPx: number): number {
  if (!Number.isFinite(bodyPx) || bodyPx <= 0) return 1;
  return Math.round(Math.min(Math.max(bodyPx / DEFAULT_BODY, MIN), MAX) * 1000) / 1000;
}

function measure(): number {
  if (typeof CSS === 'undefined' || !CSS.supports('font', '-apple-system-body')) return 1;
  const probe = document.createElement('span');
  probe.style.cssText = 'font: -apple-system-body; position: absolute; visibility: hidden;';
  document.body.appendChild(probe);
  const px = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  return textScaleFor(px);
}

export function installTextScale() {
  const apply = () => {
    const ts = measure();
    if (ts === 1) document.documentElement.style.removeProperty('--ts');
    else document.documentElement.style.setProperty('--ts', String(ts));
  };
  apply();
  // The setting can change while the app is in the background.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) apply(); });
}
