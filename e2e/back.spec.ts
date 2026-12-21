import { test, expect, type Page } from '@playwright/test';
import { closed, exploreSample, openAdd } from './helpers';
// These tests exercise browser Back on devices with a fine pointer.
test.use({ hasTouch: false });

const depth = (page: Page) => page.evaluate(() => history.state?.pocketLedgerLayer ?? 0);

async function backFrom(page: Page, name: string) {
  const url = page.url();
  await page.getByRole('button', { name, exact: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await closed(page);
  await expect(page).toHaveURL(url);
  expect(await depth(page)).toBe(0);
}

test('Back closes account forms before returning to the list', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  await backFrom(page, 'Add');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  await expect(page).toHaveURL(/#\/accounts\/.+/);
  await backFrom(page, 'Edit account');
  await backFrom(page, 'Add statement');
  await backFrom(page, 'Reconcile');
  await page.goBack();
  await expect(page).toHaveURL(/#\/accounts$/);
});

test('Back closes route-owned budget, goal and rule sheets in place', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/budget');
  await backFrom(page, 'New budget');
  await page.getByRole('radio', { name: 'Goals' }).click();
  await backFrom(page, 'New goal');
  await expect(page.getByRole('radio', { name: 'Goals' })).toHaveAttribute('aria-checked', 'true');
  await page.goto('/#/recurring');
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
  await backFrom(page, 'Add');
});

test('Back respects picker, draft, confirmation, sheet and route order', async ({ page }) => {
  await exploreSample(page);
  await page.locator('#main a[href="#/accounts"]').first().click();
  await expect(page).toHaveURL(/#\/accounts$/);
  const url = page.url();
  await openAdd(page);
  const amount = page.getByRole('dialog').getByLabel('Amount', { exact: true });
  await amount.pressSequentially('1250');
  for (const name of [/^All categories$/, /^Paid from/, /^Date/]) {
    await page.getByRole('dialog').getByRole('button', { name }).click();
    await expect.poll(() => depth(page)).toBe(2);
    await page.goBack();
    await expect(amount).toHaveValue('12.50');
    expect(await depth(page)).toBe(1);
  }
  const length = await page.evaluate(() => history.length);
  for (const choice of ['Keep editing', 'Back', 'Discard']) {
    await page.goBack();
    const prompt = page.getByRole('alertdialog');
    await expect(prompt).toHaveAccessibleName('Discard changes?');
    if (choice === 'Back') await page.goBack();
    else await prompt.getByRole('button', { name: choice, exact: true }).click();
    await expect(prompt).toHaveCount(0);
    await expect.poll(() => depth(page)).toBe(choice === 'Discard' ? 0 : 1);
    if (choice !== 'Discard') await expect(amount).toHaveValue('12.50');
    await expect(page).toHaveURL(url);
    expect(await page.evaluate(() => history.length)).toBe(length);
  }
  await closed(page);
  await openAdd(page);
  // The sheet adds its history step just after it appears; Back before that would leave the screen instead.
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await closed(page);
  await expect(page).toHaveURL(url);
  await page.goBack();
  await expect(page).toHaveURL(/\/(#\/)?$/); // Back from Accounts returns to Home
});

test('Add reopened straight after Discard starts empty', async ({ page }) => {
  await exploreSample(page);
  await openAdd(page);
  const amount = page.getByRole('dialog').getByLabel('Amount', { exact: true });
  await amount.pressSequentially('1250');
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard', exact: true }).click();
  // Reopen while the discarded sheet is still sliding away.
  await openAdd(page);
  await expect(page.getByRole('dialog').getByLabel('Amount', { exact: true })).toHaveValue('');
});
