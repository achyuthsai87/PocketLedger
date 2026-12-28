import { expect, test } from '@playwright/test';
import { jsPDF } from 'jspdf';
import { exploreSample } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await exploreSample(page);
  await page.goto('/#/capture');
  await page.getByRole('button', { name: 'Scan receipt' }).click();
});

test('two overlapping images suggest one reviewed expense', async ({ page }) => {
  const images = await page.evaluate(() => [
    ['MARKET', 'Bread 4.00', 'Milk 2.00', 'Tea 3.00'],
    ['Milk 2.00', 'Tea 3.00', 'Rice 1.00', 'TOTAL 10.00'],
  ].map(rows => {
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 450;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'black';
    ctx.font = '48px Arial';
    rows.forEach((row, i) => ctx.fillText(row, 48, 80 + 90 * i));
    return canvas.toDataURL().split(',')[1]!;
  }));
  await page.getByLabel('Add attachment').setInputFiles(images.map((image, i) => ({
    name: 'part-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })));
  await page.getByRole('button', { name: 'Read receipt' }).click();
  await expect(page.getByText('4 item lines', { exact: false })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('Recognized lines add up', { exact: false })).toBeVisible();
  const amount = page.getByLabel('Amount', { exact: true });
  await expect(amount).not.toHaveValue('10.00');
  await page.getByRole('button', { name: 'Use suggestions', exact: true }).click();
  await expect(amount).toHaveValue('10.00');
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('PDF pages retain repeated items and preserve the user’s entered merchant', async ({ page }) => {
  const pdf = new jsPDF();
  pdf.text(['STORE', 'Milk 2.00'], 12, 20);
  pdf.addPage();
  pdf.text(['Milk 2.00', 'Total 4.00'], 12, 20);
  const merchant = page.getByLabel('Merchant (optional)');
  await merchant.fill('My store');
  await page.getByLabel('Read PDF').setInputFiles({
    name: 'two-pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf.output('arraybuffer')),
  });
  await expect(page.getByText('2 item lines', { exact: false })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Use suggestions', exact: true }).click();
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('4.00');
  await expect(merchant).toHaveValue('My store');
});
