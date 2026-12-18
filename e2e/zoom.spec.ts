import { expect, test } from '@playwright/test';

/**
 * Zoom stays at 100%. A headless browser can't perform a real pinch or touch scroll, so these
 * tests check what decides it: the guard in index.html stops pinch gestures and two-finger moves
 * from the first moment, leaves one-finger moves (scrolling) and taps alone; once the app loads,
 * touch-action lets fingers pan but not zoom; and no field is small enough to make an iPhone zoom
 * in when you tap it.
 */
test.skip(({ isMobile }) => !isMobile, 'phone behaviour');

test('pinching is stopped from the first moment and after the app loads; one-finger moves are left alone', async ({ page }) => {
  const probe = () => page.evaluate(() => {
    const stopped = (e: Event) => { document.body.dispatchEvent(e); return e.defaultPrevented; };
    // WebKit exposes Touch but rejects its constructor. Dispatch the same
    // cancelable input with the touches list the document listener reads.
    const finger = (id: number, x: number) => ({ identifier: id, target: document.body, clientX: x, clientY: 300 });
    const touch = (type: string, touches: ReturnType<typeof finger>[]) => {
      const init = { bubbles: true, cancelable: true };
      try {
        return new TouchEvent(type, { ...init, touches: touches.map((item) => new Touch(item)) });
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        return Object.assign(new Event(type, init), { touches });
      }
    };
    return {
      gestures: ['gesturestart', 'gesturechange', 'gestureend'].map((type) => stopped(new Event(type, { bubbles: true, cancelable: true }))),
      twoFingerMove: stopped(touch('touchmove', [finger(1, 120), finger(2, 260)])),
      oneFingerMove: stopped(touch('touchmove', [finger(1, 120)])), // scrolling
      oneFingerTouch: stopped(touch('touchstart', [finger(1, 120)])), // tapping
      scale: window.visualViewport?.scale,
    };
  });
  const expected = { gestures: [true, true, true], twoFingerMove: true, oneFingerMove: false, oneFingerTouch: false, scale: 1 };
  // Hold the app's scripts back for a moment so "before the app has loaded" is the same on a fast or slow machine
  // (it used to depend on timing, and failed now and then in CI).
  await page.route(/\/assets\/.*\.js$/, async (route) => { await new Promise((r) => setTimeout(r, 2_000)); await route.continue(); });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#splash')).toHaveCount(1); // the app hasn't taken over yet…
  // …and zoom is already locked. (The page scale isn't meaningful before the page has laid out, so it's checked once the app is up.)
  expect({ ...(await probe()), scale: 1 }).toEqual(expected);
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Activity' }).click();
  await expect(page).toHaveURL(/#\/transactions$/);
  expect(await probe()).toEqual(expected);
  await expect(page.locator('#main input').first()).toBeAttached(); // the screen's own fields can appear a moment after the route changes
  // Fingers may pan, never zoom: on the page, the scrolling area, the tab bar, buttons and fields.
  const parts = ['html', 'body', '#main', 'nav a', '#main button', '#main input'];
  const touchAction = await page.evaluate((sel) => sel.map((s) => {
    const el = document.querySelector(s);
    return `${s}: ${el ? getComputedStyle(el).touchAction : 'missing'}`;
  }), parts);
  expect(touchAction).toEqual(parts.map((s) => `${s}: pan-y`));
});

test('no field is small enough to make an iPhone zoom in when you tap it', async ({ page }) => {
  const tooSmall = () => page.evaluate(() =>
    [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]), select, textarea')]
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${el.tagName.toLowerCase()}#${el.id || el.getAttribute('name') || el.getAttribute('aria-label') || '?'} ${getComputedStyle(el).fontSize}`));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().waitFor();
  let checked = 0;
  for (const path of ['/#/', '/#/transactions', '/#/budget', '/#/settings?section=region', '/#/settings?section=payday', '/#/settings?section=cushion', '/#/backup?section=google', '/#/backup?section=export', '/#/categories', '/#/accounts']) {
    await page.goto(path);
    // Settings and Backup load on demand: count their fields only once the screen's title is in.
    await page.locator('#main h1').first().waitFor();
    await page.waitForTimeout(300);
    checked += await page.locator('input, select, textarea').count();
    expect(await tooSmall(), path).toEqual([]);
  }
  await page.goto('/#/');
  await page.getByRole('button', { name: 'Add a transaction' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  checked += await page.getByRole('dialog').locator('input, select, textarea').count();
  expect(await tooSmall(), 'add a transaction').toEqual([]);
  expect(checked).toBeGreaterThan(10);
});
