import { expect, test } from '@playwright/test';

// A card's billing-cycle and due days come from a picker of the days of the month, never typed.
test('card statement and due days are picked, saved and shown again', async ({ page }) => {
  // Keep the 31st away from today so the payment reminder doesn't cover the editor.
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00'));
  await page.goto('/');
  await page.getByRole('radio', { name: /Together/ }).check();
  await page.getByLabel('First currency').selectOption('USD');
  await page.getByLabel('Other currencies').selectOption('INR');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Type').selectOption('credit_card');
  await sheet.getByLabel(/^Card name$/).fill('Visa');
  await sheet.getByLabel('Current outstanding balance').fill('200');
  const close = sheet.getByLabel('Billing cycle closes on the');
  await expect(close).toHaveJSProperty('tagName', 'SELECT');
  await expect(close.locator('option')).toHaveCount(32);
  await close.selectOption({ label: '3rd' });
  await sheet.getByLabel('Payment due on the').selectOption({ label: '31st' });
  await expect(sheet.getByText('In shorter months this is the last day.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Add account' }).click();
  await expect(sheet).toHaveCount(0);
  await page.goto('/#/cards');
  await page.locator('#main a[href^="#/accounts/"]').first().click();
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  await expect(page.getByLabel('Billing cycle closes on the')).toHaveValue('3');
  await expect(page.getByLabel('Payment due on the')).toHaveValue('31');
});
