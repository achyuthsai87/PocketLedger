import { expect, test } from '@playwright/test';
import { exploreSample, openYou } from './helpers';

// A screen opened from the You sheet appears at once, not after the sheet's history slot is rewound.
test('screens open from the You sheet without waiting', async ({ page }) => {
  await exploreSample(page);
  const times: number[] = [];
  for (const link of ['Settings', 'Backup & sync', 'Categories']) {
    const sheet = await openYou(page);
    await page.waitForTimeout(400);
    await page.evaluate(() => { performance.clearMarks(); performance.mark('click'); });
    const start = Date.now();
    await sheet.getByRole('link', { name: new RegExp(`^${link}`) }).click();
    await expect(page.locator('#main h1').first()).not.toHaveText(/^(Home|Good|Hi)/, { timeout: 10_000 });
    // The screen is on the page now; the slide that carries it over You is not part of the wait.
    times.push(Date.now() - start);
    await page.waitForTimeout(800);
    console.log('[you-speed marks]', link, await page.evaluate(() => { const t0 = performance.getEntriesByName('click')[0]?.startTime ?? 0; return performance.getEntriesByType('mark').map(m => `${m.name}+${Math.round(m.startTime - t0)}`).join(' '); }));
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
  await exploreSample(touch);
  const sheet = await openYou(touch);
  const before = await touch.evaluate(() => history.length);
  await sheet.getByRole('link', { name: /^Settings/ }).tap();
  await expect(touch.getByRole('button', { name: 'Back to You' })).toBeVisible();
  expect(await touch.evaluate(() => history.length)).toBe(before + 1);
  await touch.goBack();
  await expect(touch.getByRole('dialog', { name: 'You' })).toBeVisible();
  await expect(touch.getByRole('dialog', { name: 'You' })).toHaveCSS('transform', 'none');
  await touch.goBack();
  await expect(touch.getByRole('dialog', { name: 'You' })).toBeHidden();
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
  await sheet.getByRole('link', { name: /^Settings/ }).dispatchEvent('click'); // a click that doesn't scroll the list first
  await expect(page.getByRole('button', { name: 'Back to You' })).toBeVisible();
  await page.waitForTimeout(800);
  const main = page.locator('#main');
  await main.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  const settingsTop = await main.evaluate((el) => el.scrollTop);
  expect(settingsTop).toBeGreaterThan(50);
  await page.getByRole('link', { name: /^App updates/ }).click();
  await expect(page).toHaveURL(/section=updates/);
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
