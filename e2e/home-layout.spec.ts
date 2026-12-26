import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('Home fits three balances and orders the monthly overview before bills and activity', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  const row = page.getByRole('region', {name:'Account balances'});
  const cards = row.getByRole('link');
  await expect(cards.nth(2)).toBeVisible();
  expect(await row.evaluate(el => el.children[2]!.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1)).toBe(true);
  const main = page.locator('#main');
  await expect(main).toContainText(/Safe to spend.*Income.*Expenses.*Monthly budgets.*Spending overview.*Upcoming bills.*Recent transactions.*Customize Home/s);
  await expect(main.locator('[data-sparkline]')).toBeVisible();
  await page.getByRole('button', {name:'Customize Home'}).click();
  await page.getByRole('checkbox',{name:'Spending overview'}).uncheck();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload();
  await expect(row).toBeVisible();
  await expect(main.locator('[data-sparkline]')).toHaveCount(0);
});
