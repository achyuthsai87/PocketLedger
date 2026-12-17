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
