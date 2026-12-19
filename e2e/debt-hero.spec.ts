import { test, expect } from '@playwright/test';
import { setUpLedger } from './helpers';

test('Debt names the debt the debt-free date waits on', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/debt');
  await expect(page.getByText('Add the rate and minimum payment for Visa to see when you’ll be debt-free.')).toBeVisible();
  await expect(page.locator('#main').getByText('$50.00').first()).toBeVisible();
});
