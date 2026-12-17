import { test, expect } from '@playwright/test';
import { exploreSample } from './helpers';

test('Activity keeps filters visible and a hold offers safe transaction actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await exploreSample(page);
  const dock = page.getByRole('navigation', { name: 'Main' }).last();
  const activity = dock.getByRole('link', { name: 'Activity' });
  await activity.click();
  await expect(activity).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Filters' })).toBeInViewport({ ratio: 1 });
  const row = page.getByRole('button', { name: /City Transit/ }).first();
  await row.click({ delay: 600 });
  await expect(page.getByText('Transaction options')).toBeVisible();
  await page.getByRole('button', { name: 'Delete transaction' }).click();
  await expect(page.getByText('Delete this entry?')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'View details' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.getByText('Transaction options')).toHaveCount(0);
});
