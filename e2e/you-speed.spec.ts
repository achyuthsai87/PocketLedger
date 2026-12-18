import { expect, test } from '@playwright/test';
import { exploreSample, openYou } from './helpers';

// A screen opened from the You sheet appears at once, not after the sheet's history slot is rewound.
test('screens open from the You sheet without waiting', async ({ page }) => {
  await exploreSample(page);
  const times: number[] = [];
  for (const link of ['Settings', 'Backup & sync', 'Categories']) {
    const sheet = await openYou(page);
    await page.waitForTimeout(400);
    const start = Date.now();
    await sheet.getByRole('link', { name: new RegExp(`^${link}`) }).click();
    await expect(page.locator('#main h1').first()).not.toHaveText(/^(Home|Good|Hi)/, { timeout: 10_000 });
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden({ timeout: 10_000 });
    times.push(Date.now() - start);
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
