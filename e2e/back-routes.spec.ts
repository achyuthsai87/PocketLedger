import { expect, test, type Page } from '@playwright/test';
import { exploreSample, openYou } from './helpers';

// Back returns to the screen you came from, never to a fixed parent you didn't visit.
const path = (page: Page) => new URL(page.url()).hash.replace(/^#/, '').split('?')[0];
const back = (page: Page, label: string) => page.getByRole('button', { name: `Back to ${label}`, exact: true }).click();

test.beforeEach(async ({ page }) => { await exploreSample(page); });

test('screens opened from the You sheet go back to it, both with the arrow and the browser', async ({ page }) => {
  await page.goto('/#/analytics');
  for (const link of ['Backup & sync', 'Credit cards', 'Settings', 'Payoff planner']) {
    const sheet = await openYou(page);
    await sheet.getByRole('link', { name: new RegExp(`^${link}`) }).click();
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden();
    await back(page, 'You');
    await expect.poll(() => path(page)).toBe('/analytics');
    await expect(page.getByRole('dialog', { name: 'You' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'You' })).toBeHidden();
    await expect.poll(() => path(page)).toBe('/analytics');
  }
});

test('a card opened from Credit cards goes back to Credit cards', async ({ page }) => {
  await page.goto('/#/cards');
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await expect.poll(() => path(page)).toMatch(/^\/accounts\/.+/);
  await back(page, 'Credit cards');
  await expect.poll(() => path(page)).toBe('/cards');
});

test('the planner opened from Debt goes back to Debt, then Debt to the screen before', async ({ page }) => {
  await page.goto('/#/analytics');
  await page.goto('/#/debt');
  await page.getByRole('link', { name: /Payoff planner/ }).click();
  await expect.poll(() => path(page)).toBe('/planner');
  await back(page, 'Debt');
  await expect.poll(() => path(page)).toBe('/debt');
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await back(page, 'Debt');
  await expect.poll(() => path(page)).toBe('/debt');
});

test('a direct link with no earlier screen falls back to the parent', async ({ page }) => {
  await page.goto('/#/backup');
  await page.reload();
  await back(page, 'You');
  await expect.poll(() => path(page)).toBe('/more');
});

test('You and its destinations keep the status area clear throughout navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.addStyleTag({ content: ':root { --safe-top: 59px !important; }' });
  const main = page.locator('#main');
  await expect(main).toHaveCSS('overflow-y', 'auto');
  const statusArea = () => page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 59 } });
  const before = await statusArea();
  const sheet = await openYou(page);
  await expect(main).toHaveAttribute('inert', '');
  await expect(main).toHaveCSS('overflow-y', 'auto');
  await expect(sheet).toHaveCSS('transform', 'none');
  expect((await statusArea()).equals(before), 'You changed the status area').toBe(true);
  expect((await sheet.boundingBox())!.y).toBeGreaterThanOrEqual(71);
  await expect.poll(() => main.evaluate(el => el.getBoundingClientRect().top)).toBe(59);
  await sheet.getByRole('link', { name: /^Settings/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Back to You' })).toBeVisible();
  await main.evaluate(el => { el.scrollTop = 120; });
  await expect.poll(() => main.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect((await main.boundingBox())!.y).toBe(59);
  expect((await statusArea()).equals(before), 'Settings changed the status area').toBe(true);
});

test('You leaves the top edge unchanged when iOS reserves its own status bar', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.addStyleTag({ content: ':root { --safe-top: 0px !important; }' });
  const edge = () => page.screenshot({ clip: { x: 0, y: 0, width: 402, height: 8 } });
  const before = await edge();
  const sheet = await openYou(page);
  await expect(sheet).toHaveCSS('transform', 'none');
  expect((await edge()).equals(before), 'You tinted the top edge').toBe(true);
  await sheet.getByRole('link', { name: /^Accounts/ }).click();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await expect(sheet).toBeHidden();
  expect((await edge()).equals(before), 'Accounts changed the top edge').toBe(true);
});
