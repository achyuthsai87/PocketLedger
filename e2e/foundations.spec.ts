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
  const filters = page.getByRole('button', { name: 'Filters' });
  await expect(filters).toBeInViewport({ ratio: 1 });
  const left = await filters.evaluate(el => el.getBoundingClientRect().left);
  // Only the type chips scroll. The separate Filters button must remain reachable.
  await strip.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  // Scroll offsets round to whole pixels while chip widths can be fractional.
  await expect(strip.getByRole('radio').last()).toBeInViewport({ ratio: 0.99 });
  await expect(filters).toBeInViewport({ ratio: 1 });
  expect(await filters.evaluate(el => el.getBoundingClientRect().left)).toBe(left);
  expect(await main.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
});
