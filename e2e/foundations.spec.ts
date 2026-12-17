import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('narrow pages keep scrolling inside the transaction filter strip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await exploreSample(page);
  const main = page.locator('#main');
  await expect(page.getByRole('heading', { name: 'Recent' })).toBeVisible();
  await expect.poll(() => main.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  const strip = page.getByRole('radiogroup', { name: 'Type' });
  await expect(strip).toBeVisible();
  // The chips and the filter button scroll together inside one strip; the page itself never moves sideways.
  expect(await strip.locator('..').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});
