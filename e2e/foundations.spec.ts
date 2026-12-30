import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('narrow pages keep scrolling inside the transaction filter strip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await exploreSample(page);
  const main = page.locator('#main');
  await page.goto('/#/transactions');
  const filters = page.getByRole('button', { name: /^Filters/ });
  await filters.click();
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  for (const name of ['Groceries', 'Dining out', 'Sample Visa']) {
    await sheet.getByRole('button', { name, exact: true }).click();
  }
  await expect(sheet.locator('.filter-footer .btn-primary')).toBeInViewport({ ratio: 1 });
  await sheet.getByRole('button', { name: /Show .*transaction/ }).click();
  const strip = page.locator('.filter-rail');
  const clear = page.getByRole('button', { name: 'Reset filters' });
  await expect(clear).toBeInViewport({ ratio: 1 });
  const left = await clear.evaluate((el) => el.getBoundingClientRect().left);
  await strip.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(await clear.evaluate((el) => el.getBoundingClientRect().left)).toBe(left);
  await expect(filters).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Show all applied filters' }).click();
  await expect(strip.getByRole('button')).toHaveCount(3);
  expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Remove Dining out' }).click();
  await expect(strip.getByRole('button')).toHaveCount(2);
  await clear.click();
  await expect(strip).toHaveCount(0);
  expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});
