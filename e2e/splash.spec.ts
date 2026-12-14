import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { setUpLedger } from './helpers';

/**
 * The launch splash (index.html + src/app/splash.ts). To hold it on screen,
 * some tests block the app's JavaScript bundle: the splash is plain HTML and
 * CSS, so it plays exactly as it does while a slow app loads.
 */
const ICON_SVG = readFileSync(new URL('../src/brand/pocketledger-icon.svg', import.meta.url), 'utf8');
const ICON_PNG = readFileSync(new URL('../public/pwa-512.png', import.meta.url));
const APP_JS = /\/assets\/index-[^/]+\.js$/;

type SplashLog = { atStart: null | { bg: string; theme?: string }; events: [string, number, string?][] };
declare global { interface Window { __splash: SplashLog } }

/** Records the splash's life from the very start: present at first paint, leaving, removed, ever added again. */
function watchSplash() {
  const t0 = performance.now();
  window.__splash = { atStart: null, events: [] };
  document.addEventListener('DOMContentLoaded', () => {
    const s = document.getElementById('splash');
    window.__splash.atStart = s ? { bg: getComputedStyle(s).backgroundColor, theme: document.documentElement.dataset.theme } : null;
  });
  new MutationObserver((muts) => {
    for (const m of muts) {
      const now = Math.round(performance.now() - t0);
      if (m.type === 'attributes' && (m.target as Element).id === 'splash') window.__splash.events.push(['leaving', now, getComputedStyle(m.target as Element).pointerEvents]);
      m.removedNodes.forEach((n) => { if ((n as Element).id === 'splash') window.__splash.events.push(['removed', now]); });
      if (document.readyState === 'complete') m.addedNodes.forEach((n) => { if ((n as Element).id === 'splash') window.__splash.events.push(['added', now]); });
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] });
}
const splashLog = (page: Page) => page.evaluate(() => window.__splash);

/** Pause every splash animation at one moment of the sequence. */
const at = (page: Page, ms: number) => page.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; } }, ms);
/** Finish the logo (the loading line loops, so it is left alone). */
const finish = (page: Page) => page.evaluate(() => { for (const a of document.getAnimations()) if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish(); });

/** The finished logo at the icon's own size, pinned to whole pixels at the top left. */
async function logo512(page: Page) {
  await page.addStyleTag({ content: '.splash-stage { position: fixed; left: 0; top: 0; } .splash-logo { width: 512px !important; height: 512px !important; }' });
  return page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 } });
}

/**
 * Decode screenshots in the page and compare them. With a mask: only inside the icon's
 * rounded square, 2 px in from its edge (the PNG's edge pixels are filtered, not geometry).
 */
async function compare(page: Page, a: Buffer, b: Buffer, mask?: Buffer) {
  return page.evaluate(async ([a, b, m]) => {
    const load = async (s: string) => {
      const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const x = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
      x.drawImage(bmp, 0, 0);
      return x.getImageData(0, 0, bmp.width, bmp.height);
    };
    const [A, B, M] = await Promise.all([load(a), load(b), m ? load(m) : Promise.resolve(null)]);
    if (A.width !== B.width || A.height !== B.height) return { size: `${A.width}x${A.height} vs ${B.width}x${B.height}`, max: 255, mean: 255, p999: 255 };
    const solid = (x: number, y: number) => !M || (x >= 0 && y >= 0 && x < M.width && y < M.height && (M.data[(y * M.width + x) * 4 + 3] as number) >= 250);
    const inside = (x: number, y: number) => [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [2, -2], [-2, 2]].every(([dx, dy]) => solid(x + (dx as number), y + (dy as number)));
    const d: number[] = [];
    for (let i = 0; i < A.data.length; i += 4) {
      if (M && !inside((i / 4) % A.width, Math.floor(i / 4 / A.width))) continue;
      d.push(Math.max(Math.abs((A.data[i] as number) - (B.data[i] as number)), Math.abs((A.data[i + 1] as number) - (B.data[i + 1] as number)), Math.abs((A.data[i + 2] as number) - (B.data[i + 2] as number))));
    }
    d.sort((x, y) => x - y);
    return { size: 'same', max: d[d.length - 1] as number, mean: d.reduce((s, v) => s + v, 0) / d.length, p999: d[Math.floor(d.length * 0.999)] as number };
  }, [a.toString('base64'), b.toString('base64'), mask?.toString('base64') ?? ''] as const);
}

/** Brightest pixel in the left (stem) and right (bowl) parts of the 96 px logo. */
async function whiteIn(page: Page) {
  const shot = await page.locator('.splash-logo').screenshot();
  return page.evaluate(async (s) => {
    const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const x = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
    x.drawImage(bmp, 0, 0);
    const img = x.getImageData(0, 0, bmp.width, bmp.height);
    const k = bmp.width / 512; // icon units → pixels
    const max = (x0: number, x1: number, y0: number, y1: number) => {
      let m = 0;
      for (let y = Math.floor(y0 * k); y < y1 * k; y++) for (let x = Math.floor(x0 * k); x < x1 * k; x++) m = Math.max(m, img.data[(y * bmp.width + x) * 4] as number);
      return m;
    };
    return { stem: max(141.5, 186, 104, 392), bowl: max(196, 360, 104, 326) };
  }, shot.toString('base64'));
}

async function held(browser: Browser, opts: Parameters<Browser['newContext']>[0] = {}, init?: () => void) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 1, ...opts });
  const page = await ctx.newPage();
  if (init) await page.addInitScript(init);
  await page.addInitScript(watchSplash);
  await page.route(APP_JS, (r) => r.abort());
  await page.goto('/');
  await expect(page.locator('#splash .splash-logo')).toBeVisible();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // every animation has started
  return { ctx, page };
}

test('the splash is up from the first paint, hands over as soon as the app is ready, and never shows while you move around', async ({ page }) => {
  await page.addInitScript(watchSplash);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Add my first account' })).toBeVisible();
  await expect(page.locator('#splash')).toHaveCount(0);
  const log = await splashLog(page);
  expect(log.atStart).not.toBeNull(); // part of the page itself, before any app code ran
  expect(log.events.map((e) => e[0])).toEqual(['leaving', 'removed']);
  expect(log.events[0]?.[2]).toBe('none'); // the app takes taps the moment it is ready

  await setUpLedger(page);
  await page.evaluate(() => { window.__splash.events = []; });
  for (const tab of ['Transactions', 'Analytics', 'Budget', 'More', 'Home']) {
    await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: tab }).click();
  }
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Settings/ }).click();
  await expect(page.getByLabel('Theme')).toBeVisible();
  expect((await splashLog(page)).events).toEqual([]);
  await expect(page.locator('#splash')).toHaveCount(0);
});

test('the P is written stroke by stroke, and the finished logo is exactly the app icon', async ({ browser }) => {
  const { ctx, page } = await held(browser);
  // The tile first, with the P still hidden; then the stem; then the bowl.
  await at(page, 110);
  let w = await whiteIn(page);
  expect(w.stem).toBeLessThan(120);
  expect(w.bowl).toBeLessThan(120);
  await at(page, 420);
  w = await whiteIn(page);
  expect(w.stem).toBeGreaterThan(240);
  expect(w.bowl).toBeLessThan(120);
  await at(page, 1000);
  w = await whiteIn(page);
  expect(w.bowl).toBeGreaterThan(240);

  // Finished, at the icon's own size: the same pixels as the icon file, and as the home-screen icon.
  await finish(page);
  const got = await logo512(page);
  await page.addStyleTag({ content: '.splash-stage { visibility: hidden; }' }); // the reference is drawn on the bare page
  await page.evaluate((svg) => {
    const d = document.createElement('div');
    d.id = 'ref';
    d.style.cssText = 'position:fixed;left:0;top:0;width:512px;height:512px;z-index:2147483647';
    d.innerHTML = svg.replace('<svg ', '<svg width="512" height="512" style="display:block" ');
    document.body.append(d);
  }, ICON_SVG);
  const ref = await page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 } });
  const vsFile = await compare(page, got, ref, ICON_PNG);
  expect(vsFile.size).toBe('same');
  expect(vsFile.max).toBeLessThanOrEqual(2);
  const vsIcon = await compare(page, got, ICON_PNG, ICON_PNG);
  expect(vsIcon.mean).toBeLessThan(1);
  expect(vsIcon.p999).toBeLessThan(48);
  await ctx.close();
});

test('reduced motion: the finished logo and name, still, from the first frame (system setting or the app’s own)', async ({ browser }) => {
  for (const [opts, init] of [[{ reducedMotion: 'reduce' as const }, undefined], [{}, () => localStorage.setItem('pl-motion', 'reduce')]] as const) {
    const { ctx, page } = await held(browser, opts, init);
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => !(a.effect as KeyframeEffect).target?.closest('.splash-progress')).length);
    expect(moving).toBe(0);
    const w = await whiteIn(page);
    expect(w.stem).toBeGreaterThan(240);
    expect(w.bowl).toBeGreaterThan(240);
    await expect(page.getByText('PocketLedger', { exact: true })).toHaveCSS('opacity', '1');
    await ctx.close();
  }
  // Handing over with reduced motion: gone at once, no fade.
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.addInitScript(watchSplash);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Add my first account' })).toBeVisible();
  const [leaving, removed] = (await splashLog(page)).events;
  expect([leaving?.[0], removed?.[0]]).toEqual(['leaving', 'removed']);
  expect((removed?.[1] ?? 0) - (leaving?.[1] ?? 0)).toBeLessThan(50);
  await ctx.close();
});

test('a slow start: the logo completes, a quiet line shows it is still working (no spinner), and the app takes over when ready', async ({ page }) => {
  await page.addInitScript(watchSplash);
  let release = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  await page.route(APP_JS, async (r) => { await gate; await r.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  const line = page.locator('.splash-progress');
  await expect(line).toHaveCSS('opacity', '1', { timeout: 8000 });
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime)).every((a) => a.playState === 'finished'))).toBe(true);
  // The moving part only slides sideways.
  const t = await page.locator('.splash-progress i').evaluate((el) => getComputedStyle(el).transform);
  expect(t).toMatch(/^matrix\(1, 0, 0, 1, [\d.]+, 0\)$|^none$/);
  release(); // the app arrives
  await expect(page.getByRole('button', { name: 'Add my first account' })).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#splash')).toHaveCount(0);
});

test('if the app never arrives, a Reload link appears after a long wait', async ({ page }) => {
  await page.clock.install();
  await page.route(APP_JS, (r) => r.abort());
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeHidden();
  await page.clock.runFor(12_100);
  await expect(page.getByText('This is taking longer than usual.')).toBeVisible();
  const reloaded = page.waitForEvent('framenavigated');
  await page.getByRole('button', { name: 'Reload' }).click();
  await reloaded;
});

test('opens in your theme from the first frame; the logo itself never changes colour', async ({ browser }) => {
  const cases = [
    { scheme: 'light' as const, stored: 'dark', bg: 'rgb(11, 11, 11)' },
    { scheme: 'dark' as const, stored: 'light', bg: 'rgb(245, 245, 244)' },
    { scheme: 'dark' as const, stored: null, bg: 'rgb(11, 11, 11)' },
  ];
  const logos: Buffer[] = [];
  for (const c of cases) {
    const { ctx, page } = await held(browser, { colorScheme: c.scheme }, c.stored ? new Function(`localStorage.setItem('pl-theme', '${c.stored}')`) as () => void : undefined);
    expect((await splashLog(page)).atStart?.bg).toBe(c.bg);
    // Around the logo: exactly the app's own colours for this theme, so the hand-over is seamless.
    const colours = await page.evaluate(() => {
      const css = getComputedStyle(document.documentElement);
      const probe = (v: string) => { const el = document.createElement('i'); el.style.color = `var(${v})`; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; };
      return {
        page: [getComputedStyle(document.getElementById('splash') as Element).backgroundColor, getComputedStyle(document.body).backgroundColor],
        name: [getComputedStyle(document.querySelector('.splash-wordmark') as Element).color, probe('--ink')],
        line: [getComputedStyle(document.querySelector('.splash-progress') as Element).backgroundColor, probe('--line')],
        slider: [getComputedStyle(document.querySelector('.splash-progress i') as Element).backgroundColor, probe('--ink2')],
        token: css.getPropertyValue('--bg').trim(),
      };
    });
    for (const k of ['page', 'name', 'line', 'slider'] as const) expect(colours[k][0], k).toBe(colours[k][1]);
    await finish(page);
    logos.push(await logo512(page));
    if (logos.length > 1) {
      const d = await compare(page, logos[0] as Buffer, logos[logos.length - 1] as Buffer, ICON_PNG); // inside the tile
      expect(d.max).toBeLessThanOrEqual(2);
    }
    await ctx.close();
  }

  // The app remembers the choice for the next launch.
  const ctx = await browser.newContext({ colorScheme: 'light' });
  const page = await ctx.newPage();
  await page.addInitScript(watchSplash);
  await setUpLedger(page);
  await page.goto('/#/settings');
  await page.getByLabel('Theme').selectOption('dark');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pl-theme'))).toBe('dark');
  await page.reload();
  await expect(page.getByLabel('Theme')).toHaveValue('dark');
  expect((await splashLog(page)).atStart).toEqual({ bg: 'rgb(11, 11, 11)', theme: 'dark' });
  await ctx.close();
});

test('if this device’s storage can’t be opened, you see why (never an endless splash)', async ({ browser }) => {
  const cases: [string, () => void][] = [
    ['storage missing', () => Object.defineProperty(window, 'indexedDB', { get: () => undefined })],
    ['storage refused', () => { indexedDB.open = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }; }],
  ];
  for (const [name, init] of cases) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.addInitScript(init);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'PocketLedger can’t open its storage' }), name).toBeVisible();
    await expect(page.getByText(/Couldn’t open this device’s storage/), name).toBeVisible();
    await expect(page.locator('#splash'), name).toHaveCount(0);
    await ctx.close();
  }
});
