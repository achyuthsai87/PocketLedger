import { exploreSample } from './helpers';
import { expect, test } from '@playwright/test';

/** Leave a screen scrolled down, visit another tab, come back: it stays where it was. */
test('a screen keeps its scroll position when you leave and return', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 600 }); // short enough that Home scrolls
  await exploreSample(page);
  await expect(page.getByRole('heading', { name: 'Safe to spend' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  const chart = page.getByRole('img', { name: /^Income and spending by month/ });
  // Wait for the lazy chart and fonts before measuring. WebKit on the iPhone
  // profile can report 249 for 250 CSS pixels. Chromium must be exact.
  const tolerance = browserName === 'webkit' ? 1 : 0;
  await chart.waitFor();
  await page.evaluate(async () => { await document.fonts.ready; });
  for (const [tab, target] of [['More', 400], ['Budget', 250]] as const) {
    await page.locator('#main').evaluate((main, y) => main.scrollTo(0, y), target);
    await expect.poll(async () => Math.abs(await top() - target)).toBeLessThanOrEqual(tolerance);
    // Let the scroll listener record the change before navigation.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const before = await top();
    expect(Math.abs(before - target)).toBeLessThanOrEqual(tolerance);
    await nav.getByRole('link', { name: tab }).click();
    await expect(page.getByRole('heading', { name: tab, exact: true, level: 1 })).toBeVisible();
    await expect.poll(top).toBe(0);
    await nav.getByRole('link', { name: 'Home' }).click();
    await expect(page).toHaveURL(/#\/$/);
    await chart.waitFor();
    await expect.poll(async () => Math.abs(await top() - before)).toBeLessThanOrEqual(tolerance);
  }
});

test('opening an account page starts at the top, and Back returns to the list where you were', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 }); // very short, so the list scrolls
  await exploreSample(page);
  await page.goto('/#/accounts');
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  const links = page.locator('#main a[href^="#/accounts/"]');
  await expect(links.first()).toBeVisible();
  await page.waitForTimeout(250); // let the screen finish settling before scrolling it
  const room = await page.evaluate(() => document.getElementById('main')!.scrollHeight - document.getElementById('main')!.clientHeight);
  expect(room).toBeGreaterThan(80);
  await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 80));
  await page.waitForTimeout(500); // late layout can nudge the page; note where it settles
  const before = await top();
  expect(before).toBeGreaterThan(40);
  await links.first().click();
  await expect(page).toHaveURL(/#\/accounts\/.+/);
  await expect.poll(top).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect.poll(top).toBe(before);
});

test('a screen opened by tapping into it starts at the top; the Back arrow returns to where the list was', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 });
  await exploreSample(page);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  await nav.getByRole('link', { name: 'More' }).click();
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page).toHaveURL(/#\/accounts$/);
  const links = page.locator('#main a[href^="#/accounts/"]');
  await expect(links.first()).toBeVisible();
  await page.waitForTimeout(250);
  await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 80));
  await page.waitForTimeout(500);
  const before = await top();
  expect(before).toBeGreaterThan(40);
  // Into an account and back with the on-screen arrow: the list is where it was.
  await links.first().click();
  await expect.poll(top).toBe(0);
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect.poll(top).toBe(before);
  // Out to More and into Accounts again by tapping: a fresh open, at the top.
  await nav.getByRole('link', { name: 'More' }).click();
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect.poll(top).toBe(0);
});

test('primary tabs share one history entry and nested sections still go back', async ({ page }) => {
  await exploreSample(page);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const length = () => page.evaluate(() => history.length);
  const initial = await length();
  for (const tab of ['Transactions', 'Analytics', 'Budget', 'Home', 'More']) {
    const link = nav.getByRole('link', { name: tab });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    expect(await length()).toBe(initial);
  }
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page).toHaveURL(/#\/accounts$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/more$/);
});
