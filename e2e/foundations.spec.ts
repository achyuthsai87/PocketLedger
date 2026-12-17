import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('narrow pages keep scrolling inside the transaction filter strip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await exploreSample(page);
  const main = page.locator('#main');
  const recent = main.locator('section').filter({ has: page.getByRole('heading', { name: 'Recent' }) });
  await expect(recent).toBeVisible();
  await expect.poll(() => recent.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByRole('link', { name: 'Transactions', exact: true }).click();
  const strip = page.getByRole('radiogroup', { name: 'Type' });
  await expect(strip).toBeVisible();
  expect(await strip.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});
