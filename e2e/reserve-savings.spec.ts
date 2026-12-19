import { expect, test } from '@playwright/test';
import { addAccount, exploreSample, slid } from './helpers';

test('Reserve Tier Savings persists as savings and can return to ordinary savings', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await addAccount(page, { type: 'reserve_savings', name: 'Rainy day', amount: '125' });
  const row = page.getByRole('link', { name: /Rainy day/ });
  await expect(row).toBeVisible();
  await page.reload();
  await row.click();
  await slid(page);
  await expect(page.getByText('Reserve Tier Savings', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit account' }).click();
  const type = page.locator('#acc-type');
  await expect(type).toHaveValue('reserve_savings');
  await type.selectOption('savings');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(type).toBeHidden();
  await expect(page.getByText('Savings', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Reserve Tier Savings')).toHaveCount(0);
});
