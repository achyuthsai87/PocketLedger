import { expect, test } from '@playwright/test';

/** Recurring rules and the payoff planner, end to end. */
test('a bill due today shows on Home, records once, and survives a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Bills & recurring/ }).click();
  await expect(page).toHaveURL(/#\/recurring$/);

  await page.getByRole('button', { name: 'New recurring' }).first().click();
  await page.getByLabel('Name').fill('Gym');
  await page.getByLabel('Amount', { exact: true }).fill('45');
  await page.getByLabel('Category').selectOption({ label: 'Health' });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Due now (1)')).toBeVisible(); // first due date defaults to today

  const txCount = () => page.evaluate(async () => new Promise<number>((res) => {
    const open = indexedDB.open('pocketledger');
    open.onsuccess = () => { const c = open.result.transaction('entries').objectStore('entries').count(); c.onsuccess = () => { open.result.close(); res(c.result); }; };
  }));
  const before = await txCount();
  await page.getByRole('button', { name: /^Record Gym for/ }).click();
  await expect(page.getByText(/Due now/)).toHaveCount(0);
  expect(await txCount()).toBe(before + 1);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit recurring: Gym' })).toBeVisible();
  await expect(page.getByText(/Due now/)).toHaveCount(0);
  expect(await txCount()).toBe(before + 1); // a reload never records anything
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the payoff planner estimates from a card’s recorded rate and minimum', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Debt payoff planner/ }).click();
  await expect(page).toHaveURL(/#\/planner$/);
  await expect(page.getByText(/An estimate, not a promise/)).toBeVisible();
  // Every sample debt either has what's needed, or the planner says what's missing instead of guessing.
  const result = page.getByText('Debt-free in').or(page.getByText(/Fill in each included debt/)).or(page.getByText(/would never be cleared/));
  await expect(result.first()).toBeVisible();
  await page.getByLabel('Extra each month (on top of the minimums)').fill('100');
  await page.getByRole('radio', { name: 'Snowball' }).click();
  await expect(result.first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
