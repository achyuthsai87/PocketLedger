import { expect, test } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('create and edit a category in a draft without losing the amount', async ({ page }) => {
  await exploreSample(page);
  await openAdd(page);
  const amount = page.getByLabel('Amount', { exact: true });
  await amount.pressSequentially('1250');
  await page.getByRole('button', { name: 'All categories' }).click();
  await page.getByLabel('Search categories').fill('Café');
  await page.getByRole('button', { name: 'New category' }).click();
  await expect(page.getByLabel('Category name')).toHaveValue('Café');
  await page.getByLabel('Search icons').fill('coffee');
  await page.getByRole('button', { name: 'coffee icon' }).click();
  // Transport already shows blue, so it can't be picked again; green and grey aren't offered at all.
  await expect(page.getByRole('button', { name: 'Blue, used by Transport' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Green' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Plum', exact: true }).click();
  await page.getByRole('button', { name: 'Add category' }).click();
  const tile = page.getByRole('button', { name: 'Café', exact: true });
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  await expect(amount).toHaveValue('12.50');
  await tile.dispatchEvent('contextmenu');
  await page.getByRole('menuitem', { name: 'Edit category' }).click();
  await expect(page.getByRole('button', { name: 'coffee icon' })).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('Category name').fill('Coffee shops');
  await page.getByRole('button', { name: 'Save category' }).click();
  await expect(page.getByRole('button', { name: 'Coffee shops' })).toHaveAttribute('aria-pressed', 'true');
  await expect(amount).toHaveValue('12.50');
});

test('an unused income category can be removed but only after confirmation', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/categories');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('radio', { name: 'Money in' }).click();
  await page.getByLabel('Category name').fill('Side projects');
  await page.getByRole('button', { name: 'Add category' }).click();
  const row = page.getByRole('button', { name: /^Side projects/ });
  await row.click();
  await page.getByRole('button', { name: 'Delete category' }).click();
  await page.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Everyday', { exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
});
