import { expect, test } from '@playwright/test';
import { addAccount, openAdd } from './helpers';

async function setUp(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /Together/ }).check();
  await page.getByLabel('First currency').selectOption('USD');
  await page.getByLabel('Other currencies').selectOption('INR');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Bank', amount: '100' });
}

// Without a cash wallet, the account picker makes one in place and uses it for this entry.
test('the account picker adds a Cash wallet and picks it', async ({ page }) => {
  await setUp(page);
  await openAdd(page);
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Amount', { exact: true }).fill('5.00');
  await sheet.getByRole('button', { name: /^Paid from/ }).click();
  await sheet.getByRole('button', { name: 'Add cash' }).click();
  await expect(sheet.getByRole('button', { name: 'Add account' })).toBeVisible();
  await sheet.getByLabel('Cash you had before this').fill('40');
  await sheet.getByRole('button', { name: 'Add wallet and use it' }).click();
  await expect(sheet.getByRole('button', { name: /^Paid from Cash/ })).toBeVisible();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('5.00');
  // Once there is a wallet, the picker stops offering one.
  await sheet.getByRole('button', { name: /^Paid from/ }).click();
  await expect(sheet.getByRole('button', { name: 'Add cash' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Add account' })).toBeVisible();
});

// Any other account can be added from the picker too, and comes back selected.
test('the account picker opens New account over the entry and picks the new account', async ({ page }) => {
  await setUp(page);
  await openAdd(page);
  const entry = page.getByRole('dialog').first();
  await entry.getByLabel('Amount', { exact: true }).fill('7.00');
  await entry.getByRole('button', { name: /^Paid from/ }).click();
  await page.getByRole('dialog', { name: 'Paid from' }).getByRole('button', { name: 'Add account' }).click();
  const acct = page.getByRole('dialog', { name: 'New account' });
  await acct.getByLabel('Type').selectOption('savings');
  await acct.getByLabel(/^Account name$/).fill('Rainy day');
  await acct.getByRole('textbox', { name: 'Opening balance' }).fill('20');
  await acct.getByRole('button', { name: 'Add account' }).click();
  await expect(acct).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Paid from Rainy day/ })).toBeVisible();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('7.00');
});
