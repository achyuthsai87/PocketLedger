import { expect, test } from '@playwright/test';

/** Leave a screen scrolled down, visit another tab, come back: it stays where it was. */
test('a screen keeps its scroll position when you leave and return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 }); // short enough that Home scrolls
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await expect(page.getByRole('heading', { name: 'Safe to spend' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  const top = () => page.evaluate(() => document.getElementById('main')!.scrollTop);
  const room = await page.evaluate(() => document.getElementById('main')!.scrollHeight - document.getElementById('main')!.clientHeight);
  expect(room).toBeGreaterThan(300);

  // Charts load in a moment and can nudge the page, so note where it settles rather than assume.
  await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 400));
  await page.waitForTimeout(500);
  const first = await top();
  expect(first).toBeGreaterThan(300);
  await nav.getByRole('link', { name: 'More' }).click();
  await expect(page).toHaveURL(/#\/more$/);
  await expect.poll(top).toBe(0); // a screen you haven't scrolled starts at the top
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect.poll(top).toBe(first);

  // Back from a page opened from a list also returns to where the list was.
  await page.evaluate(() => document.getElementById('main')!.scrollTo(0, 250));
  await page.waitForTimeout(500);
  const second = await top();
  await nav.getByRole('link', { name: 'Budget' }).click();
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect.poll(top).toBe(second);
});

test('opening an account page starts at the top, and Back returns to the list where you were', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 }); // very short, so the list scrolls
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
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
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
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

