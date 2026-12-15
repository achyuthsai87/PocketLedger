import { expect, test } from '@playwright/test';
import { closed, setUpLedger } from './helpers';

test('Copy starts a new entry from an old one, and the new insight cards fit on the screen', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/transactions');
  await page.getByRole('button', { name: /Groceries.*Checking.*85\.40/ }).click();
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('85.40');
  await page.getByRole('button', { name: /^Add expense|^Save|^Add/ }).last().click();
  await closed(page);
  await page.goto('/#/transactions');
  await expect(page.getByRole('button', { name: /Groceries.*Checking.*85\.40/ })).toHaveCount(2);

  await page.goto('/#/analytics');
  await expect(page.getByText('Money leaks to check')).toBeVisible();
  await expect(page.getByText('Monthly report')).toBeVisible();
  for (const path of ['/#/analytics', '/#/recurring']) {
    await page.goto(path);
    await page.waitForTimeout(400);
    const over = await page.evaluate(() => { const m = document.getElementById('main')!; return { main: m.scrollWidth - m.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth }; });
    expect(over.main, `${path} main`).toBeLessThanOrEqual(1);
    expect(over.doc, `${path} doc`).toBeLessThanOrEqual(0);
  }
});
