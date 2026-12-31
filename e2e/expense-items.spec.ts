import { expect, test } from '@playwright/test';
import { addAccount } from './helpers';
test('itemized purchases save once and reopen with editable item details', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'cash', name: 'Wallet', amount: '100' });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 10000 });
  await click('Add a transaction');
  await page.getByRole('dialog', { name: 'Quick actions' }).getByRole('button', { name: 'Expense' }).click();
  await page.getByRole('radio', { name: 'Itemized' }).click({ timeout: 10000 });
  await page.getByLabel('Merchant', { exact: true }).fill('Test Market');
  await click('Add first item');
  await page.getByLabel('Item name').fill('Apples');
  await page.getByLabel('Item tags').fill('Lunch');
  await page.getByLabel('Item note').fill('Green');
  await page.getByLabel('Item category').selectOption({ label: 'Groceries' });
  for (const k of '2.55') await click(k);
  await click('Add and next');
  await page.getByLabel('Item name').fill('Coffee');
  await page.getByLabel('Item category').selectOption({ label: 'Dining out' });
  await click('3');
  await click('Done');
  await expect(page.locator('.ledger-pad output')).toHaveText('$5.55');
  await click('Save expense, 2 items');
  await expect(page.locator('.ledger-pad')).toHaveCount(0);
  await page.goto('/#/');
  await click('Test Market · 2 items');
  await expect(page.locator('.tx-lines').getByText('Apples')).toBeVisible();
  await page.goto('/#/analytics');
  await page.getByRole('radio', { name: 'Spending', exact: true }).click({ timeout: 15000 });
  await page
    .locator('.analysis-view')
    .getByRole('button', { name: /Groceries/ })
    .last()
    .click({ timeout: 15000 });
  await click('Test Market · 1 item');
  const detail = page.getByRole('dialog');
  await expect(detail.locator('.tx-lines')).toContainText('Apples');
  await expect(detail.locator('.tx-lines')).not.toContainText('Coffee');
  await page.goto('/#/transactions');
  await page.reload();
  await click('Test Market · 2 items');
  await expect(page.locator('.tx-lines').getByText('Coffee')).toBeVisible();
  await page.locator('button:has(.tx-copy)').filter({ hasText: 'Test Market' }).click({ timeout: 10000 });
  await click('View details');
  await expect(page.getByRole('dialog').getByText(/Apples.*Lunch.*Green/)).toBeVisible();
  await click('Edit');
  await page.locator('.item-card').filter({ hasText: 'Coffee' }).click({ timeout: 10000 });
  await click('Remove item');
  await page.getByRole('button', { name: /^Save changes/ }).click();
  await expect(page.locator('.item-list')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('button:has(.tx-copy)').filter({ hasText: 'Test Market' })).toContainText('2.55');
});
