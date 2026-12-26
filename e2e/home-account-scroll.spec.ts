import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('Home remembers horizontal account scrolling across navigation and reload', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  const row = page.getByRole('region', { name: 'Account balances' });
  const offset = () => row.evaluate(el => Math.round(el.scrollLeft));
  await row.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  const end = await offset();
  expect(end).toBeGreaterThan(0);
  // Locator.click can scroll the card into alignment before pointerdown.
  // Tap its visible center without changing the horizontal offset under test.
  const card = row.getByRole('link').last();
  await expect(card).toBeInViewport({ ratio: 0.95 });
  const box = await card.boundingBox();
  if (!box) throw new Error('Account card is missing');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(row).toBeHidden();
  await page.goBack();
  await expect.poll(offset).toBe(end);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'Activity' }).click();
  await expect(row).toBeHidden();
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect.poll(offset).toBe(end);
  await page.reload();
  await expect.poll(offset).toBe(end);
});
