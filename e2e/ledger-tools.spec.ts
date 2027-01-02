import { test, expect } from '@playwright/test';
import { exploreSample } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
});
test('an IOU is a transfer with partial and final settlement', async ({ page }) => {
  await page.goto('/#/people');
  await page.getByLabel('Person', { exact: true }).fill('Alex');
  await page.getByLabel('Amount', { exact: true }).fill('50');
  await page.getByRole('button', { name: 'Record IOU' }).click();
  await expect(page.getByText('Owes you $50.00')).toBeVisible();
  await page.getByRole('button', { name: 'Record repayment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('15');
  await page.getByRole('button', { name: 'Save repayment' }).click();
  await expect(page.getByText('Owes you $35.00')).toBeVisible();
  await page.getByRole('button', { name: 'Record repayment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('36');
  await page.getByRole('button', { name: 'Save repayment' }).click();
  await expect(page.getByText(/exceeds the outstanding/)).toBeVisible();
  await page.getByLabel('Amount', { exact: true }).fill('35');
  await page.getByRole('button', { name: 'Save repayment' }).click();
  await expect(page.getByText('Settled', { exact: true })).toBeVisible();
});
test('account options and multi-account comparisons', async ({ page }) => {
  const strip = page.getByRole('region', { name: 'Account balances' });
  await strip.getByRole('link').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Make primary' }).click();
  await expect(strip.getByLabel('Primary account')).toBeVisible();
  await page.goto('/#/analytics');
  await page.getByRole('button', { name: 'Filters and reports' }).click();
  await page.getByRole('button', { name: 'Compare accounts & categories' }).click();
  await page.getByText('All accounts · USD', { exact: true }).click();
  await page.getByLabel('Sample Checking', { exact: true }).check();
  await page.getByLabel('Sample Savings', { exact: true }).check();
  await expect(page.getByText('2 selected accounts · USD')).toBeVisible();
  await page.getByRole('button', { name: 'Weekday', exact: true }).click();
});
test('receipt capture extracts a total on device', async ({ page }) => {
  await page.goto('/#/capture');
  await page.getByRole('button', { name: 'Scan receipt' }).click();
  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 350;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 720, 350);
    ctx.fillStyle = 'black';
    ctx.font = '48px Arial';
    ctx.fillText('Corner Store', 50, 100);
    ctx.fillText('TOTAL 42.50', 50, 240);
    return canvas.toDataURL().split(',')[1]!;
  });
  await page
    .getByLabel('Choose photos')
    .setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
  await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 45000 });
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('42.50', { timeout: 25000 });
});

test('share target hands a notification to a reviewable draft', async ({ page }) => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  // Simulate an external sender. PocketLedger blocks form submissions from its own HTML.
  await page.goto('/share.js');
  await page.evaluate(() => {
    const form = document.createElement('form');
    form.method = 'POST';
    form.enctype = 'multipart/form-data';
    form.action = './share-receipt';
    const text = document.createElement('textarea');
    text.name = 'text';
    text.value = 'Paid USD 14.50 at Corner Shop on Friday';
    form.append(text);
    document.body.append(form);
    form.submit();
  });
  await expect(page.getByRole('textbox', { name: /Paste receipt/ })).toHaveValue(/Corner Shop/);
  await page.getByRole('button', { name: 'Review expense' }).click();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('14.50');
  await expect(page.getByLabel('Merchant (optional)')).toHaveValue('Corner Shop');
});

test('configure tabs and review a merchant suggestion', async ({ page }) => {
  await page.goto('/#/settings?section=appearance');
  await page.getByText('Device preferences', { exact: true }).click();
  await page.getByText('Customize individual tabs').click();
  await page.getByLabel('Tab 2').selectOption('/people');
  await expect(
    page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'IOUs' }),
  ).toBeVisible();
  await page.goto('/#/tools');
  await page.getByLabel('Merchant', { exact: true }).fill('Example Place');
  await page.getByLabel('Pay from').selectOption({ label: 'Sample Savings' });
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption({ label: 'Groceries' });
  await page.getByRole('button', { name: 'Save rule' }).click();
  await page.goto('/#/capture?merchant=Example%20Place&amount=45');
  await page.getByRole('button', { name: 'Review expense' }).click();
  await page.getByRole('button', { name: /Use Sample Savings.*Merchant rule/ }).click();
  await expect(page.getByRole('button', { name: /Paid from Sample Savings/ })).toBeVisible();
});

test('shared receipt stays full resolution through review', async ({ page }) => {
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  });
  await page.goto('/share.js');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 2200;
    canvas.height = 600;
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!)));
    const files = new DataTransfer();
    files.items.add(new File([blob], 'shared.png', { type: 'image/png' }));
    const form = document.createElement('form');
    form.method = 'POST';
    form.enctype = 'multipart/form-data';
    form.action = './share-receipt';
    const input = document.createElement('input');
    input.type = 'file';
    input.name = 'image';
    input.files = files.files;
    form.append(input);
    document.body.append(form);
    form.submit();
  });
  await expect(page.getByAltText('Shared receipt')).toHaveAttribute('src', /^blob:/);
  await page.getByRole('button', { name: 'Review expense' }).click();
  await page.getByText('Check photo', { exact: false }).click();
  const preview = page.getByAltText('Receipt preview');
  await expect.poll(() => preview.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(2200);
});
