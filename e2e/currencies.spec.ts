import { expect, test } from '@playwright/test';
import { addAccount, entry, openAdd } from './helpers';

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
  await page.getByRole('button', { name: 'Spending', exact:true }).click();
  await expect(page.locator('.activity-total')).toContainText('USD −$4.50');
  await expect(page.locator('.activity-total')).toContainText('INR −₹300.00');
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

test('a currency without its own sign shows its code clear of the amount', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('PEN');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  const sheet = page.getByRole('dialog');
  const opening = sheet.getByLabel('Opening balance', { exact: true });
  const clear = () => opening.evaluate((el: HTMLInputElement) => {
    const sign = el.parentElement!.querySelector('[data-money-sign]')!.getBoundingClientRect();
    return el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft) - sign.right;
  });
  expect(await clear()).toBeGreaterThan(2);
  await sheet.getByLabel('Account name').fill('Lima');
  await opening.fill('1500');
  await sheet.getByRole('button', { name: 'Add account' }).click();
  await expect(sheet).toBeHidden();
  await openAdd(page);
  const entry = page.getByRole('dialog');
  await entry.getByLabel('Amount', { exact: true }).fill('1234567.89');
  const sign = (await entry.locator('[data-money-sign]').first().boundingBox())!;
  const amount = (await entry.getByLabel('Amount', { exact: true }).boundingBox())!;
  expect(amount.x).toBeGreaterThanOrEqual(sign.x + sign.width);
  expect(sign.x).toBeGreaterThanOrEqual(0);
  expect(amount.x + amount.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});
test('changing account currency clears entered amounts', async ({ page }) => {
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
  await openAdd(page);
  const sheet = page.getByRole('dialog');
  for (const mode of ['Expense','Income']) {
    await page.getByRole('radio',{name:mode,exact:true}).click();
    const source = sheet.getByRole('button',{name:mode==='Expense'?/^Paid from /:/^Received in /});
    await source.click();
    await sheet.getByRole('button').filter({hasText:'Bank'}).first().click();
    const amount = page.getByLabel('Amount',{exact:true});
    await amount.fill('100000.00');
    await source.click();
    await sheet.getByRole('button').filter({hasText:'Wallet'}).first().click();
    await expect(amount).toHaveValue('');
  }
});
