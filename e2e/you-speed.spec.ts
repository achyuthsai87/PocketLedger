import { expect, test } from '@playwright/test';
import { exploreSample, openYou } from './helpers';

// A screen opened from the You sheet appears at once, not after the sheet's history slot is rewound.
test('screens open from the You sheet without waiting', async ({ page }) => {
  // This times the app, not the slide: the browser's picture of the old screen takes about 0.5 s
  // in the software-rendered WebKit on CI, so the slide is off here.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await exploreSample(page);
  const times: number[] = [];
  for (const link of ['Money settings', 'Backup & sync', 'Categories']) {
    const sheet = await openYou(page);
    await page.waitForTimeout(400);
    // Timed inside the page, from the click to the new screen's title, so the test runner's own
    // polling on a slow CI machine is not counted.
    await page.evaluate(() => {
      const w = window as unknown as { youSpeed?: Promise<number> };
      w.youSpeed = new Promise<number>((resolve) => {
        document.addEventListener('click', () => {
          const t0 = performance.now();
          const check = () => {
            const h1 = document.querySelector('#main h1');
            if (h1 && !/^(Home|Good|Hi)/.test(h1.textContent ?? '')) resolve(performance.now() - t0);
            else requestAnimationFrame(check);
          };
          check();
        }, { capture: true, once: true });
      });
    });
    await sheet.getByRole('link', { name: new RegExp(`^${link}`) }).click();
    // The screen is on the page now; the slide that carries it over You is not part of the wait.
    times.push(Math.round(await page.evaluate(() => (window as unknown as { youSpeed: Promise<number> }).youSpeed)));
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden({ timeout: 10_000 });
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'You' })).toBeVisible();
    await page.getByRole('dialog', { name: 'You' }).getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden();
  }
  console.log(`[you-speed] ${test.info().project.name}: ${times.join(', ')} ms`);
  for (const t of times) expect(t).toBeLessThan(1500);
});

// A touch on a link is followed when the finger lifts (iPhone delays the click itself), exactly once,
// and the screen sits on top of You's history entry so Back returns to You.
test('a tapped link opens once and Back returns to You', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });
  const touch = await ctx.newPage();
  await touch.addInitScript(() => window.addEventListener('popstate', () => {
    if (location.hash === '#/settings') performance.mark('forward-attempt');
  }, true));
  await exploreSample(touch);
  const initial = await touch.evaluate(() => history.length);
  const sheet = await openYou(touch);
  expect(await touch.evaluate(() => history.length)).toBe(initial + 1);
  const before = await touch.evaluate(() => history.length);
  await sheet.getByRole('link', { name: /^Money settings/ }).tap();
  await expect(touch.getByRole('button', { name: 'Back to You' })).toBeVisible();
  expect(await touch.evaluate(() => history.length)).toBe(before + 1);
  await touch.goBack();
  await expect(touch.getByRole('dialog', { name: 'You' })).toBeVisible();
  await expect(touch.getByRole('dialog', { name: 'You' })).toHaveCSS('transform', 'none');
  const parent = touch.url();
  await touch.evaluate(() => history.forward());
  await expect.poll(() => touch.evaluate(() => performance.getEntriesByName('forward-attempt').length)).toBe(1);
  await expect(touch).toHaveURL(parent);
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
  await ctx.close();
});

// Back returns to the same place: You stays scrolled to the row that was tapped, and the Settings list
// keeps its place after one of its pages (they used to share one saved position, so Back went to the top).
test('Back keeps the scroll position of You and of Settings', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 600 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await exploreSample(page);
  const sheet = await openYou(page);
  await page.waitForTimeout(800); // a person scrolls once the sheet is up
  const body = sheet.locator('.overflow-y-auto').first();
  await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  const youTop = await body.evaluate((el) => el.scrollTop);
  expect(youTop).toBeGreaterThan(50);
  await sheet.getByRole('link', { name: /^Money settings/ }).dispatchEvent('click'); // a click that doesn't scroll the list first
  await expect(page.getByRole('button', { name: 'Back to You' })).toBeVisible();
  await page.waitForTimeout(800);
  const main = page.locator('#main');
  await main.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  const settingsTop = await main.evaluate((el) => el.scrollTop);
  expect(settingsTop).toBeGreaterThan(50);
  await page.getByRole('link', { name: /^Cushion/ }).click();
  await expect(page).toHaveURL(/section=cushion/);
  await page.waitForTimeout(300);
  // Every frame after Back already shows the list where it was, with the pinned bar's small title
  // (it is scrolled past the large one): no frame at the top first, no frame without the small title.
  const frames = await page.evaluate(() => new Promise<{ top: number; small: boolean }[]>((resolve) => {
    const seen: { top: number; small: boolean }[] = [];
    const t0 = performance.now();
    const tick = () => {
      if (!location.hash.includes('section=')) seen.push({
        top: document.getElementById('main')!.scrollTop,
        small: !!document.querySelector('.nav-bar .nav-title[data-shown]'),
      });
      if (performance.now() - t0 < 500) requestAnimationFrame(tick); else resolve(seen);
    };
    requestAnimationFrame(tick);
    history.back();
  }));
  await expect(page).not.toHaveURL(/section=/);
  expect(frames.length).toBeGreaterThan(3);
  expect(Math.min(...frames.map((f) => f.top))).toBeGreaterThan(settingsTop - 5);
  expect(frames.map((f) => f.small)).not.toContain(false);
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'You' })).toBeVisible();
  await expect.poll(() => page.getByRole('dialog', { name: 'You' }).locator('.overflow-y-auto').first().evaluate((el) => el.scrollTop)).toBe(youTop);
  await ctx.close();
});

test('only the You root reserves the left edge, including after Back', async ({ page }) => {
  await exploreSample(page);
  const sheet = await openYou(page);
  const guarded = (x: number) => page.evaluate(clientX => {
    const target = document.elementFromPoint(clientX, 150)!;
    const event = new Event('touchstart', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: [{ clientX, clientY: 150 }] });
    return !target.dispatchEvent(event);
  }, x);
  expect(await guarded(8)).toBe(true);
  expect(await guarded(100)).toBe(false);
  await sheet.getByRole('link', { name: /^Money settings/ }).click();
  await expect(sheet).toBeHidden();
  expect(await guarded(8)).toBe(false);
  await page.goBack();
  await expect(sheet).toBeVisible();
  expect(await guarded(8)).toBe(true);
});

test('native Back restores You at full height on the first frame without replaying the rise', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  await exploreSample(page);
  const you = await openYou(page);
  await you.getByRole('link', { name: /^Money settings/ }).click();
  await expect(you).toBeHidden();
  await expect(page.locator('[data-outgoing]')).toHaveCount(0);
  const frames = await page.evaluate(() => new Promise<boolean[]>(resolve => {
    window.addEventListener('popstate', () => {
      const seen: boolean[] = [];
      const sample = () => {
        const panel = document.querySelector('[data-full-screen]:not([data-outgoing]) > [aria-label="You"]');
        const box = panel?.getBoundingClientRect();
        seen.push(!!box && Math.abs(box.top) < 1 && box.bottom >= innerHeight - 1);
        if (seen.length === 30) resolve(seen);
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }, { once: true });
    history.back();
  }));
  expect(frames.every(Boolean)).toBe(true);
});
