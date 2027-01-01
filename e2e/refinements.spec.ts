import { test, expect } from '@playwright/test';
import { exploreSample } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await exploreSample(page);
});

test('Analytics explains a split, skips empty days and opens the actual account', async ({ page }) => {
  await page.goto('/#/analytics');
  const view = page.locator('.analysis-view');
  await view.getByRole('button', { name: /^Groceries / }).press('Enter');
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: /Big Box Store.*42\.00/ })).toBeVisible();
  await sheet.getByText('Done', { exact: true }).click();
  await page.getByRole('radio', { name: 'Spending', exact: true }).click();
  await page.getByRole('button',{name:'Calendar',exact:true}).click();
  await expect(view.locator('.heat button').first()).toBeDisabled();
  await expect(view.locator('.heat button').nth(17)).toBeEnabled();
  await expect(view.locator('.panel').first()).toHaveCSS('animation-name', 'none');
  await page.getByRole('radio', { name: 'Net worth', exact: true }).click();
  await view.getByRole('button', { name: /Sample Checking/ }).click();
  await expect(page).toHaveURL(/accounts\//);
});

test('Activity opens dates directly and preserves the day when inspecting filters', async ({ page }) => {
  await page.goto('/#/transactions');
  await page.getByRole('button', { name: 'December 2026' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Activity period')).toBeVisible();
  await expect(sheet.getByText('Frequency')).toHaveCount(0);
  await sheet.getByText('Done', { exact: true }).click();
  const bars = page.locator('.activity-bars button');
  await expect(bars.first()).toBeDisabled();
  await bars.nth(5).click();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await sheet.getByText('Done', { exact: true }).click();
  await expect(bars.nth(5)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.editable-row')).toHaveCount(1);
});

test('Keypad only enables useful operators and opens the person field for a loan', async ({ page }) => {
  await page.getByRole('button', { name: 'Add a transaction' }).click({delay:400});
  await page.getByRole('dialog', { name: 'Quick actions' }).getByRole('button', { name: 'Transfer' }).click();
  const pad = page.locator('.ledger-pad');
  await expect(pad.getByRole('button', { name: 'Equals' })).toBeDisabled();
  await pad.getByRole('radio', { name: 'Lent' }).click();
  await pad.getByRole('button', { name: /Person/ }).click();
  await expect(page.getByRole('textbox', { name: 'Person' })).toBeFocused();
});
