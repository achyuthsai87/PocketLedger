import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import iconSvg from '../../src/brand/pocketledger-icon.svg?raw';
import faviconSvg from '../../public/favicon.svg?raw';
import { hideSplash, rememberLookForLaunch, rememberPlace, scrollToRestore } from '@/app/splash';

const html = new DOMParser().parseFromString(indexHtml, 'text/html');
const icon = new DOMParser().parseFromString(iconSvg, 'image/svg+xml');
const logo = html.querySelector('#splash svg.splash-logo') as SVGSVGElement;
const style = html.querySelector('head style')?.textContent ?? '';
const headScript = [...html.querySelectorAll('head script')].map((s) => s.textContent ?? '').find((t) => t.includes('pl-theme')) ?? '';

/* ---------- a small SVG path flattener (M H V L A Z, absolute) ---------- */
type Pt = [number, number];
function flatten(d: string): Pt[][] {
  const tok = d.match(/[MHVLAZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const out: Pt[][] = [];
  let i = 0, cmd = '', cur: Pt = [0, 0], start: Pt = [0, 0], sub: Pt[] = [];
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[A-Z]/i.test(tok[i] as string)) cmd = tok[i++] as string;
    if (cmd === 'M') { if (sub.length) out.push(sub); cur = [num(), num()]; start = cur; sub = [cur]; cmd = 'L'; continue; }
    if (cmd === 'Z') { sub.push(start); out.push(sub); sub = []; cur = start; continue; }
    if (cmd === 'H') cur = [num(), cur[1]];
    else if (cmd === 'V') cur = [cur[0], num()];
    else if (cmd === 'L') cur = [num(), num()];
    else if (cmd === 'A') {
      let rx = num(), ry = num(); num(); const fa = num(), fs = num(); const end: Pt = [num(), num()];
      // SVG spec F.6.5: endpoint to centre parameterisation (no rotation in these paths)
      const x1 = (cur[0] - end[0]) / 2, y1 = (cur[1] - end[1]) / 2;
      const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
      if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
      const k = (fa !== fs ? 1 : -1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
      const cx = (k * rx * y1) / ry + (cur[0] + end[0]) / 2, cy = (-k * ry * x1) / rx + (cur[1] + end[1]) / 2;
      const a1 = Math.atan2((cur[1] - cy) / ry, (cur[0] - cx) / rx);
      let da = Math.atan2((end[1] - cy) / ry, (end[0] - cx) / rx) - a1;
      if (fs && da < 0) da += 2 * Math.PI;
      if (!fs && da > 0) da -= 2 * Math.PI;
      for (let s = 1; s <= 180; s++) sub.push([cx + rx * Math.cos(a1 + (da * s) / 180), cy + ry * Math.sin(a1 + (da * s) / 180)]);
      cur = end;
      continue;
    }
    sub.push(cur);
  }
  if (sub.length) out.push(sub);
  return out;
}
function insideEvenOdd(p: Pt, polys: Pt[][]): boolean {
  let inside = false;
  for (const poly of polys) {
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
      const [xa, ya] = poly[a] as Pt, [xb, yb] = poly[b] as Pt;
      if (ya > p[1] !== yb > p[1] && p[0] < ((xb - xa) * (p[1] - ya)) / (yb - ya) + xa) inside = !inside;
    }
  }
  return inside;
}
/** How deep inside a butt-capped stroke of this width the point is (negative: not covered). */
function depthInStroke(p: Pt, line: Pt[], width: number): number {
  let best = -Infinity;
  // Inner vertices of the flattened curve: a real stroke along a smooth curve has no gaps there.
  for (let s = 1; s < line.length - 1; s++) best = Math.max(best, width / 2 - Math.hypot(p[0] - (line[s] as Pt)[0], p[1] - (line[s] as Pt)[1]));
  for (let s = 1; s < line.length; s++) {
    const [ax, ay] = line[s - 1] as Pt, [bx, by] = line[s] as Pt;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    if (!len2) continue;
    const t = ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2;
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    const dist = Math.abs((p[0] - ax) * dy - (p[1] - ay) * dx) / Math.sqrt(len2);
    best = Math.max(best, width / 2 - dist);
  }
  return best;
}
const length = (line: Pt[]) => line.reduce((n, p, k) => (k ? n + Math.hypot(p[0] - (line[k - 1] as Pt)[0], p[1] - (line[k - 1] as Pt)[1]) : 0), 0);
const rule = (selector: string) => {
  const m = new RegExp(`${selector.replace(/[.[\]=]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(style);
  return Object.fromEntries((m?.[1] ?? '').split(';').map((x) => x.split(':').map((y) => y.trim())).filter((x) => x.length === 2)) as Record<string, string>;
};

describe('the splash logo is the app icon', () => {
  it('draws exactly the icon’s shapes, in its colours', () => {
    expect(logo.getAttribute('viewBox')).toBe(icon.documentElement.getAttribute('viewBox'));
    const [iRect, sRect] = [icon.querySelector('rect'), logo.querySelector('rect')];
    for (const a of ['width', 'height', 'rx', 'fill']) expect(sRect?.getAttribute(a)).toBe(iRect?.getAttribute(a));
    const [iP, sP] = [icon.querySelector('path'), logo.querySelector('path:not(.splash-ink)')];
    for (const a of ['d', 'fill', 'fill-rule']) expect(sP?.getAttribute(a)).toBe(iP?.getAttribute(a));
    const [iDot, sDot] = [icon.querySelector('circle'), logo.querySelector('circle.splash-dot')];
    expect(sDot?.parentElement?.getAttribute('transform')).toBe(`translate(${iDot?.getAttribute('cx')} ${iDot?.getAttribute('cy')})`);
    for (const a of ['r', 'fill']) expect(sDot?.getAttribute(a)).toBe(iDot?.getAttribute(a));
    expect(iRect?.getAttribute('fill')).toBe('#191919');
    expect(iDot?.getAttribute('fill')).toBe('#00b894');
  });

  it('the browser-tab icon is the same drawing', () => {
    const fav = new DOMParser().parseFromString(faviconSvg, 'image/svg+xml');
    expect(fav.documentElement.getAttribute('viewBox')).toBe(icon.documentElement.getAttribute('viewBox'));
    for (const [sel, attrs] of [['rect', ['width', 'height', 'rx', 'fill']], ['path', ['d', 'fill', 'fill-rule']], ['circle', ['cx', 'cy', 'r', 'fill']]] as const) {
      for (const a of attrs) expect(fav.querySelector(sel)?.getAttribute(a), `${sel} ${a}`).toBe(icon.querySelector(sel)?.getAttribute(a));
    }
  });

  it('the P is uncovered by strokes in the tile’s own colour that hide every part of it, with room to spare', () => {
    const P = flatten(logo.querySelector('path:not(.splash-ink)')?.getAttribute('d') ?? '');
    const stem = flatten(logo.querySelector('.splash-ink-stem')?.getAttribute('d') ?? '')[0] as Pt[];
    const bowl = flatten(logo.querySelector('.splash-ink-bowl')?.getAttribute('d') ?? '')[0] as Pt[];
    const wStem = parseFloat(rule('.splash-ink-stem')['stroke-width'] ?? '0');
    const wBowl = parseFloat(rule('.splash-ink-bowl')['stroke-width'] ?? '0');
    expect(rule('.splash-ink').stroke).toBe(logo.querySelector('rect')?.getAttribute('fill'));
    // Every white point: the stem's stroke hides the stem (left of x = 189.5), the bowl's stroke everything else.
    let checked = 0, worst = Infinity, leaks = 0;
    for (let x = 136; x <= 366; x += 1) {
      for (let y = 96; y <= 401; y += 1) {
        const p: Pt = [x + 0.5, y + 0.5];
        if (!insideEvenOdd(p, P)) continue;
        checked++;
        worst = Math.min(worst, p[0] < 189.5 ? depthInStroke(p, stem, wStem) : depthInStroke(p, bowl, wBowl));
        if (p[0] < 189 && depthInStroke(p, bowl, wBowl) > 0) leaks++; // the bowl's stroke must never hide the stem
      }
    }
    expect(checked).toBeGreaterThan(20_000);
    expect(worst).toBeGreaterThanOrEqual(6); // ≥ 6 units (> 1 screen pixel) beyond every white edge
    expect(leaks).toBe(0);
  }, 30_000);

  it('each stroke pulls back completely, and at rest shows nothing (the finished frame is the plain icon)', () => {
    for (const [cls, sel] of [['.splash-ink-stem', '.splash-ink-stem'], ['.splash-ink-bowl', '.splash-ink-bowl']] as const) {
      const line = flatten(logo.querySelector(sel)?.getAttribute('d') ?? '')[0] as Pt[];
      const r = rule(cls);
      const [dash, gap] = (r['stroke-dasharray'] ?? '').split(/\s+/).map(Number);
      expect(dash).toBeGreaterThan(length(line) + 1);
      expect(gap).toBe(dash);
      expect(Number(r['stroke-dashoffset'])).toBe(dash); // resting value = fully pulled back
    }
    expect(style).toMatch(/@keyframes splash-ink\s*\{\s*from\s*\{\s*stroke-dashoffset:\s*0;/);
  });

  it('the page colour before the app loads matches the splash in both themes (the app’s own colours are checked in the browser tests)', () => {
    expect(headScript).toContain(`'${rule('[data-theme=dark] #splash')['--s-bg']}'`);
    expect(headScript).toContain(`'${rule('#splash')['--s-bg']}'`);
  });

  it('respects reduced motion, both the system setting and the app’s own', () => {
    expect(style).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*#splash \.splash-logo, #splash \.splash-logo \*, #splash \.splash-wordmark \{ animation: none; \}/);
    expect(style).toContain(':root[data-motion=reduce] #splash .splash-logo, :root[data-motion=reduce] #splash .splash-logo *, :root[data-motion=reduce] #splash .splash-wordmark { animation: none; }');
  });
});

describe('theme before the first paint', () => {
  const run = (stored: Record<string, string>, systemDark: boolean) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(stored)) localStorage.setItem(k, v);
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark') && systemDark }));
    const root = document.documentElement;
    root.removeAttribute('data-theme');
    root.removeAttribute('data-motion');
    document.head.innerHTML = '<meta name="theme-color" content="#f5f4f8" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#131118" media="(prefers-color-scheme: dark)">';
    new Function(headScript)();
    return { theme: root.dataset.theme, motion: root.dataset.motion, meta: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute('content')) };
  };
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it('follows your choice in Settings, else the system', () => {
    expect(run({ 'pl-theme': 'dark' }, false)).toEqual({ theme: 'dark', motion: undefined, meta: ['#131118', '#131118'] });
    expect(run({ 'pl-theme': 'light' }, true)).toEqual({ theme: 'light', motion: undefined, meta: ['#f5f4f8', '#f5f4f8'] });
    expect(run({ 'pl-theme': 'system' }, true).theme).toBe('dark');
    expect(run({}, false).theme).toBe('light');
    expect(run({}, true).theme).toBe('dark');
    expect(run({ 'pl-motion': 'reduce' }, false).motion).toBe('reduce');
  });

  it('the app keeps those two values up to date', () => {
    rememberLookForLaunch('dark', 'reduce');
    expect([localStorage.getItem('pl-theme'), localStorage.getItem('pl-motion')]).toEqual(['dark', 'reduce']);
  });
});

describe('opening the app or coming back to it', () => {
  const launch = (o: { standalone?: boolean; url?: string } = {}) => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') && !!o.standalone }));
    Object.defineProperty(window.navigator, 'standalone', { value: o.standalone, configurable: true });
    if (o.url) history.replaceState(null, '', o.url);
    new Function(headScript)();
    return { launch: document.documentElement.dataset.launch, hash: location.hash };
  };
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); history.replaceState(null, '', '/'); });
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

  it('the first page load of a session is an opening; reloads after that are coming back', () => {
    expect(launch().launch).toBe('fresh');
    expect(launch().launch).toBe('resume');
    expect(launch().launch).toBe('resume');
    sessionStorage.clear(); // the app was closed: a new session
    expect(launch().launch).toBe('fresh');
  });

  it('home-screen app: opening always starts at Home; coming back keeps (or restores) the screen you left', () => {
    expect(launch({ standalone: true, url: '/#/transactions' })).toEqual({ launch: 'fresh', hash: '' });
    expect(launch({ standalone: true, url: '/#/budget' })).toEqual({ launch: 'resume', hash: '#/budget' });
    // iOS reloaded the app at its start address: back to the saved screen
    sessionStorage.setItem('pl-place', JSON.stringify({ hash: '#/transactions', y: 640 }));
    expect(launch({ standalone: true, url: '/' })).toEqual({ launch: 'resume', hash: '#/transactions' });
  });

  it('in a browser tab the address is always respected', () => {
    expect(launch({ url: '/#/transactions' })).toEqual({ launch: 'fresh', hash: '#/transactions' });
    sessionStorage.setItem('pl-place', JSON.stringify({ hash: '#/budget', y: 0 }));
    expect(launch({ url: '/' })).toEqual({ launch: 'resume', hash: '' });
  });

  it('remembers how far down the screen was, and gives it back only when coming back to the same screen', () => {
    history.replaceState(null, '', '/#/transactions');
    rememberPlace(812.4);
    document.documentElement.dataset.launch = 'resume';
    expect(scrollToRestore()).toBe(812);
    history.replaceState(null, '', '/#/budget');
    expect(scrollToRestore()).toBe(0);
    history.replaceState(null, '', '/#/transactions');
    document.documentElement.dataset.launch = 'fresh';
    expect(scrollToRestore()).toBe(0);
  });
});

describe('handing over to the app', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="splash"><div class="splash-stage"><svg class="splash-logo"><path class="splash-ink"/></svg><p class="splash-wordmark"></p><div class="splash-progress"></div></div></div><div id="root"></div>';
    document.documentElement.removeAttribute('data-motion');
    document.documentElement.dataset.launch = 'fresh';
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  /** Stand-ins for the splash's running CSS animations. */
  const fakeAnimations = (endsIn: number) => {
    let finish = () => {};
    const finished = new Promise<void>((r) => { finish = r; });
    const anim = (selector: string, end: number) => ({
      effect: { target: document.querySelector(selector), getComputedTiming: () => ({ endTime: end }) },
      currentTime: 300,
      finished,
    });
    // the logo and the name are waited for; the loading line is not
    vi.stubGlobal('document', Object.assign(document, { getAnimations: () => [anim('.splash-ink', 300 + endsIn), anim('.splash-wordmark', 300 + endsIn), anim('.splash-progress', 99_999)] }));
    return finish;
  };

  it('opening: when the app is ready first, the whole animation still plays, then the splash fades and is gone', async () => {
    const finish = fakeAnimations(1500);
    hideSplash();
    const el = document.getElementById('splash');
    expect(el?.dataset.state).toBe('finishing'); // still on screen, still catching taps
    finish();
    for (let i = 0; i < 10; i++) await Promise.resolve(); // let the promise chain settle
    expect(el?.dataset.state).toBe('leaving');
    expect(el?.getAttribute('aria-hidden')).toBe('true');
    vi.advanceTimersByTime(419);
    expect(document.getElementById('splash')).not.toBeNull();
    vi.advanceTimersByTime(2);
    expect(document.getElementById('splash')).toBeNull();
    expect(() => hideSplash()).not.toThrow(); // later calls do nothing
    delete (document as { getAnimations?: unknown }).getAnimations;
  });

  it('opening: if the browser never reports the end, it still leaves just after the animation', () => {
    fakeAnimations(1500);
    hideSplash();
    vi.advanceTimersByTime(1899);
    expect(document.getElementById('splash')?.dataset.state).toBe('finishing');
    vi.advanceTimersByTime(2);
    expect(document.getElementById('splash')?.dataset.state).toBe('leaving');
    delete (document as { getAnimations?: unknown }).getAnimations;
  });

  it('opening when the animation has already finished: it fades out straight away', () => {
    hideSplash();
    expect(document.getElementById('splash')?.dataset.state).toBe('leaving');
  });

  it('coming back to the app, or an error screen: gone at once', () => {
    document.documentElement.dataset.launch = 'resume';
    hideSplash();
    expect(document.getElementById('splash')).toBeNull();
    document.body.innerHTML = '<div id="splash"></div>';
    document.documentElement.dataset.launch = 'fresh';
    hideSplash({ now: true });
    expect(document.getElementById('splash')).toBeNull();
  });

  it('with reduced motion it goes immediately', () => {
    document.documentElement.dataset.motion = 'reduce';
    hideSplash();
    expect(document.getElementById('splash')).toBeNull();
    document.body.innerHTML = '<div id="splash"></div>';
    document.documentElement.removeAttribute('data-motion');
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    hideSplash();
    expect(document.getElementById('splash')).toBeNull();
  });
});
