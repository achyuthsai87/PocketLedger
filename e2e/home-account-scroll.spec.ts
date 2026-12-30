import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('Home remembers horizontal account scrolling across navigation and reload', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  const row = page.getByRole('region', { name: 'Account balances' });
  await row.scrollIntoViewIfNeeded();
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

test('the last three tiles fit and the dock clears the scroll area', async ({ page }) => {
  await exploreSample(page);
  const row = page.getByRole('region', { name: 'Account balances' });
  await expect(row.getByRole('button', { name: 'Add account' })).toBeVisible();
  for (const width of [390, 320, 430]) {
    await page.setViewportSize({ width, height: 650 });
    await row.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect.poll(() => row.evaluate(el => {
      const frame = el.getBoundingClientRect();
      const tiles = Array.from(el.children).slice(-3).map(child => child.getBoundingClientRect());
      return Math.abs(tiles[0]!.left - frame.left) < 1 && Math.abs(tiles[2]!.right - frame.right) < 1 &&
        tiles.every(tile => Math.abs(tile.width - tiles[0]!.width) < 1);
    })).toBe(true);
    const dock = await page.getByRole('navigation', { name: 'Main' }).last().boundingBox();
    const main = await page.locator('#main').boundingBox();
    expect(main!.y + main!.height).toBeLessThanOrEqual(dock!.y);
    if (width === 390) {
      const expenses = page.getByRole("link", { name: /^Expenses .*Open analytics/ });
      await expenses.scrollIntoViewIfNeeded();
      await expect(expenses).toBeInViewport({ ratio: 0.99 });
    }
  }
});
