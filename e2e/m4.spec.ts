import { expect, test } from '@playwright/test';
import { closed, dismissPopup, setUpLedger } from './helpers';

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
  await page.getByText('More reports',{exact:true}).click();
  const chart = page.getByRole('img', { name: 'Income of $2,000.00 went to: Kept $1,779.20, Groceries $220.80' });
  await expect(chart).toBeVisible();
  await expect(page.getByText('Monthly report')).toHaveCount(1);
  await page.getByRole('button', { name: 'See the purchases behind it' }).click();
  await expect(page.getByRole('radio', { name: 'Overview' })).toHaveAttribute('aria-checked', 'true');
  await page.locator('summary').filter({ hasText: 'Groceries' }).first().click();
  await expect(page.getByRole('button', { name: /View entry.*85\.40/ })).toHaveCount(2);
  await page.getByRole('button', { name: /View entry.*85\.40/ }).first().click();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await dismissPopup(page);
  await closed(page);
  await expect(page.getByRole('button', { name: 'Hide the purchases behind it' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide the purchases behind it' }).click();
  await expect(page.getByRole('button', { name: /View entry.*85\.40/ })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Insights', exact: true }).click();
  await expect(page.getByText('Monthly report')).toHaveCount(0);
  await expect(chart).toHaveCount(0);
  for (const path of ['/#/analytics', '/#/recurring']) {
    await page.goto(path);
    await page.waitForTimeout(400);
    const over = await page.evaluate(() => { const m = document.getElementById('main')!; return { main: m.scrollWidth - m.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth }; });
    expect(over.main, `${path} main`).toBeLessThanOrEqual(1);
    expect(over.doc, `${path} doc`).toBeLessThanOrEqual(0);
  }
});

test('a month that starts on the 15th ends on the 14th: the safe-to-spend card follows the setting', async ({ page }) => {
  // Both month ends are more than two weeks away on the 16th, so the card runs to them.
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await setUpLedger(page);
  await page.goto('/#/settings?section=region');
  await page.getByLabel('Months start on day').selectOption('15');
  await page.goto('/#/');
  await page.getByRole('button', { name: 'How it’s calculated' }).click();
  await expect(page.getByText(/Month end \w+ 14\b/)).toBeVisible();
  await page.goto('/#/settings?section=region');
  await page.getByLabel('Months start on day').selectOption('1');
  await page.goto('/#/');
  await page.getByRole('button', { name: 'How it’s calculated' }).click();
  await expect(page.getByText(/Month end \w+ (28|29|30|31)\b/)).toBeVisible();
});
