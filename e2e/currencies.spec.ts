import { expect, test } from '@playwright/test';
import { addAccount, entry } from './helpers';

test('personal setup starts blank and separate views survive reload without mixing cash', async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('button', { name: 'Add my first account' });
  await expect(start).toBeDisabled();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await page.getByRole('radio', { name: /Separate/ }).check();
  const first = page.getByLabel('First currency');
  await expect(first).toHaveValue('');
  await first.selectOption('INR');
  await expect(start).toBeDisabled();
  await page.getByLabel('Other currencies').selectOption('USD');
  await start.click();
  await addAccount(page, { type: 'cash', name: 'Wallet', amount: '3000' });
  const active = page.getByLabel('Active currency');
  await expect(active).toHaveValue('INR');
  await expect(page.getByRole('link', { name: /Available cash.*3,000/ })).toBeVisible();
  await active.selectOption('USD');
  await expect(active).toHaveValue('USD');
  await page.reload();
  await expect(active).toHaveValue('USD');
  await expect(page.getByRole('link', { name: /Available cash.*3,000/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add account', exact: true }).click();
  await addAccount(page, { type: 'checking', name: 'Bank', amount: '50' });
  await expect(page.getByRole('link', { name: /Available cash .*50\.00/ })).toBeVisible();
  await active.selectOption('INR');
  await expect(page.getByRole('link', { name: /Available cash.*3,000/ })).toBeVisible();
});

test('Together shows labelled totals and changing to one currency keeps the other ledger', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /Together/ }).check();
  await page.getByLabel('First currency').selectOption('USD');
  await page.getByLabel('Other currencies').selectOption('INR');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Bank', amount: '100' });
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Currency', { exact: true }).selectOption('INR');
  await addAccount(page, { type: 'cash', name: 'Wallet', amount: '2000' });
  for (const [account, amount] of [['Bank', '4.50'], ['Wallet', '300.00']] as const) {
    await entry(page, { mode: 'Expense', amount, account, category: 'Dining out', submit: 'Save expense' });
  }
  await page.goto('/#/transactions');
  await expect(page.getByText('USD · Spent')).toBeVisible();
  await expect(page.getByText('INR · Spent')).toBeVisible();
  await page.goto('/#/settings?section=currency');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByRole('button', { name: 'Save currencies' }).click();
  await expect(page.getByText('Currency preferences saved')).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByRole('link', { name: /Bank/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Wallet/ })).toHaveCount(0);
  await page.goto('/#/settings?section=currency');
  await page.getByRole('radio', { name: /Together/ }).check();
  await page.getByLabel('Other currencies').selectOption('INR');
  await page.getByRole('button', { name: 'Save currencies' }).click();
  await expect(page.getByLabel('Active currency')).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByRole('link', { name: /Wallet/ })).toContainText('1,700.00');
});
