import { expect, test } from '@playwright/test';
import { addAccount, exploreSample } from './helpers';

test('Home shows account counts, privacy controls and account-only monthly spending', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  const main = page.locator('#main');
  const checking = main.getByRole('link', { name: /Sample Checking.*transactions/ }).first();
  await expect(checking).toBeVisible();
  await expect(main.getByText('Hide amounts', { exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'How it’s calculated' }).click();
  await expect(main.getByText('= Safe to spend')).toBeVisible();
  await main.getByRole('button', { name: 'How it’s calculated' }).click();
  await main.getByRole('button', { name: 'Category pie' }).click();
  await expect(main.getByRole('button', { name: 'Daily trend' })).toBeVisible();
  await checking.click();
  await expect(main.getByRole('region', { name: 'Account analytics' })).toBeVisible();
  await expect(main.getByText('Account Total')).toBeVisible();
  await expect(main.getByRole('img', { name: /Balance history/ })).toBeVisible();
  await main.getByRole('group',{name:'Balance history range'}).getByText('All').click();
  await main.getByRole('radio', { name: 'Incoming' }).click();
  await expect(main.getByRole('img', { name: /Income of/ })).toBeVisible();
  await main.getByRole('radio', { name: 'Outgoing' }).click();
  await expect(main.getByRole('button', { name: /Change period, All Time/ })).toBeVisible();
  await main.getByRole('button', { name: /Change period/ }).click();
  await main.getByRole('radio', { name: 'Month', exact: true }).click();
  await main.getByRole('button', { name: 'Previous period' }).click();
  const chart = main.getByRole('img', { name: /Spending of/ });
  await expect(chart).toHaveAccessibleName(/1,062/);
  await expect(main.getByText('Example Apartments', { exact: true })).toBeVisible();
  await expect(main.getByText('Corner Market', { exact: true })).toHaveCount(0);
  await main.getByRole('button', { name: 'View activity' }).click();
  await expect(main.getByRole('region', { name: 'Account activity' })).toBeInViewport();
  await main.getByRole('button', { name: 'All dates' }).click();
  await expect(main.getByText('Corner Market', { exact: true })).toHaveCount(0);
});

test('a card with only opening debt fits custom dates and shows a single owed value', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await addAccount(page, { type: 'credit_card', name: 'Apple', amount: '1574.10', limit: '5000' });
  await page.getByRole('link', { name: /Apple/ }).first().click();
  await page.getByRole('button', { name: /Change period/ }).click();
  await page.getByRole('radio', { name: 'Year', exact: true }).click();
  await page.getByRole('button', { name: /Change period/ }).click();
  await page.getByRole('radio', { name: 'Custom', exact: true }).click();
  const chart = page.getByRole('img', { name: /Debt history/ });
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAccessibleName(/1,574.10/);
  await expect(chart.locator('xpath=ancestor::section[1]').getByText('No change')).toBeVisible();
  const dates = page.locator('#main input[type=date]');
  await expect(dates).toHaveCount(2);
  for (const width of [390, 320, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => dates.evaluateAll(fields => fields.every(field => {
      const rect = field.getBoundingClientRect();
      const label = field.parentElement!.getBoundingClientRect();
      return rect.left >= label.left && rect.right <= label.right + 1 && rect.right <= window.innerWidth;
    }))).toBe(true);
  }
  await page.getByRole('button', { name: 'Add to Apple' }).click();
  await expect(page.getByRole('button', { name: /Paid from Apple/ })).toBeVisible();
});
