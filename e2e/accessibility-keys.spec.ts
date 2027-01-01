import { test, expect } from '@playwright/test';
import { exploreSample } from './helpers';

test('dock shortcuts and keypad radio navigation work at large text sizes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await exploreSample(page);
  await page.evaluate(() => document.documentElement.style.setProperty('--ts', '1.353'));
  const add = page.getByRole('button', { name: 'Add a transaction' });
  await add.press('ArrowDown');
  const quick = page.getByRole('dialog', { name: 'Quick actions' });
  await expect(quick).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(quick).toHaveCount(0);
  await expect(add).toBeFocused();
  await add.press('Enter');
  const types = page.getByRole('radiogroup', { name: 'Entry type' });
  const expense = types.getByRole('radio', { name: 'Expense' });
  await expect(expense).toBeChecked();
  await expense.press('ArrowLeft');
  const transfer = types.getByRole('radio', { name: 'Transfer' });
  await expect(transfer).toBeChecked();
  await expect(transfer).toBeFocused();
  await expect(transfer).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('button', { name: 'Details', exact: true })).toBeInViewport({ ratio: 0.99 });
  await transfer.press('Home');
  await expect(expense).toBeChecked();
  await expect(types.locator('[tabindex="0"]')).toHaveCount(1);
});

test('analytics arrow navigation keeps one selected tab', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/analytics');
  const views = page.getByRole('radiogroup', { name: 'Analytics view' });
  await views.getByRole('radio', { name: 'Overview' }).press('ArrowRight');
  await expect(views.getByRole('radio', { name: 'Spending' })).toBeChecked();
  await expect(views.getByRole('radio', { name: 'Spending' })).toBeFocused();
  await expect(views.locator('[tabindex="0"]')).toHaveCount(1);
});

test('account menu and period picker return focus to the control that opened them', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  const add = page.getByRole('button', { name: 'Add to Sample Visa' });
  await add.press('ArrowDown');
  const menu = page.getByRole('group', { name: 'Account actions' });
  await expect(menu.getByRole('button', { name: 'New charge' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('button', { name: 'Scan receipt' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  const trigger = page.getByRole('button', { name: /^Change period,/ });
  await trigger.click();
  await page.getByRole('radio', { name: 'Month', exact: true }).press('Home');
  await expect(page.getByRole('radio', { name: 'Day', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});
