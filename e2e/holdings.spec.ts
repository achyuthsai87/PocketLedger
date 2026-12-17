import { exploreSample } from './helpers';
import { expect, test } from '@playwright/test';

/** Investment holdings, end to end: add, see gain, survive a reload, never touch the balance by themselves. */
test('an investment account lists holdings with gain, and they survive a reload', async ({ page }) => {
  await exploreSample(page);
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /^Accounts/ }).first().click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Account name').fill('Brokerage');
  await page.locator('#acc-type').selectOption({ label: 'Investment' });
  await page.getByRole('textbox', { name: 'Opening balance' }).fill('1000');
  await page.getByRole('button', { name: 'Add account' }).click();
  await page.getByRole('link', { name: /Brokerage/ }).first().click();

  await expect(page.getByText('No holdings yet')).toBeVisible();
  const accountUrl = page.url();
  await page.getByRole('button', { name: 'Add holding' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(accountUrl);
  await page.getByRole('button', { name: 'Add holding' }).first().click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill('Index fund');
  await page.getByLabel('Units held').fill('2.5');
  await page.getByRole('textbox', { name: 'Total paid (cost)' }).fill('800');
  await page.getByRole('textbox', { name: 'Worth now' }).fill('950');
  await page.getByRole('button', { name: 'Add holding' }).last().click();

  await expect(page.getByRole('button', { name: 'Edit Index fund' })).toBeVisible();
  await expect(page.getByText('+$150.00').first()).toBeVisible();
  await expect(page.getByText(/recorded balance is \$1,000\.00/)).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Index fund' })).toBeVisible();
  await expect(page.getByText(/2\.5 units/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
