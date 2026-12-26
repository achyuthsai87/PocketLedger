import { expect, test } from '@playwright/test';
import { closed, entry, openAdd, setUpLedger } from './helpers';

test('a card purchase comes off Safe to spend as soon as it is saved', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/');
  const hero = page.locator('section.hero');
  // Checking 2,414.60 less the 50.00 bought on the Visa (its opening 200.00 has been paid).
  await expect(hero).toContainText('$2,364.60');
  await entry(page, { mode: 'Expense', amount: '1000', account: 'Visa', category: 'Groceries', submit: 'Save expense' });
  await expect(hero).toContainText('$1,364.60');
  await hero.getByRole('button', { name: 'How it’s calculated' }).click();
  await expect(hero).toContainText('Recent card purchases');
});

test('a loan asks what money above its payment is for, and when a new payment amount starts', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-16T12:00:00'));
  await setUpLedger(page);
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Type').selectOption('auto_loan');
  await page.getByLabel('Minimum payment').fill('300.00');
  await page.getByLabel('Next payment date').fill('2026-12-20');
  await page.getByLabel('Loan name').fill('Honda');
  await page.getByLabel('Current outstanding principal').fill('6000.00');
  await page.getByRole('dialog').getByRole('button', { name: 'Add account' }).click();
  await closed(page);

  await page.goto('/#/');
  await openAdd(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Transfer', exact: true }).check();
  await page.getByLabel('Amount', { exact: true }).fill('500.00');
  await dialog.getByRole('button', { name: /^From / }).click();
  await dialog.getByRole('button').filter({ hasText: 'Checking' }).first().click();
  await dialog.getByRole('button', { name: /^(To|Pay toward) / }).click();
  await dialog.getByRole('button').filter({ hasText: 'Honda' }).first().click();
  await expect(dialog).toContainText('This is $200.00 more than the $300.00 due Dec 20');
  await page.getByLabel('Extra principal included (optional)').fill('200.00');
  await dialog.getByRole('button', { name: 'Record payment' }).click();
  await closed(page);

  // The 300.00 covers December; January is due in full.
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Honda/ }).click();
  await expect(page.locator('#main')).toContainText('Jan 20, 2027');
  await page.getByRole('button', { name: 'Edit account' }).click();
  await expect(page.getByLabel('New payment starts')).toHaveCount(0);
  await page.getByLabel('Minimum payment').fill('350.00');
  await expect(page.getByLabel('New payment starts')).toHaveValue('2027-01-20');
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await closed(page);
  await expect(page.locator('#main')).toContainText('Jan 20, 2027');
  await expect(page.locator('#main')).toContainText('$350.00');
});
