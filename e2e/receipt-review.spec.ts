import { expect, test } from '@playwright/test';
import { jsPDF } from 'jspdf';
import { exploreSample } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('console', message => {
    if (message.text().includes('Receipt OCR runtime failure:') || message.type() === 'error') console.log('[receipt browser]', message.text());
  });
  page.on('pageerror', error => console.log('[receipt page error]', error.message));
  page.on('requestfailed', request => {
    if (/paddle-ocr|worker-entry|ort-wasm/.test(request.url())) console.log('[receipt resource]', request.url(), request.failure()?.errorText);
  });
  page.on('response', response => {
    if (response.status() >= 400 && /paddle-ocr|worker-entry|ort-wasm/.test(response.url())) console.log('[receipt HTTP]', response.status(), response.url());
  });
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
  await page.getByLabel('Choose photos').setInputFiles(images.map((image, i) => ({
    name: 'part-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
  })));
  await expect(page.getByText('4 item lines', { exact: false })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('match the total', { exact: false })).toBeVisible();
  const amount = page.getByLabel('Amount', { exact: true });
  await expect(amount).toHaveCount(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(amount).toHaveValue('10.00');
  await expect(page.getByRole('dialog')).toHaveCount(1);
});

test('PDF pages retain repeated items and preserve the user’s entered merchant', async ({ page }) => {
  const pdf = new jsPDF();
  pdf.text(['STORE', 'Milk 2.00'], 12, 20);
  pdf.addPage();
  pdf.text(['Milk 2.00', 'Total 4.00'], 12, 20);
  const merchant = page.getByLabel('Merchant (optional)');
  // Camera permission failure remounts the file inputs. Upload to the settled picker.
  await expect(page.getByText(/Live camera unavailable/)).toBeVisible();
  await page.getByLabel('Read PDF').setInputFiles({
    name: 'two-pages.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf.output('arraybuffer')),
  });
  await expect(page.getByText('2 item lines', { exact: false })).toBeVisible({ timeout: 15000 });
  await page.getByRole('button', { name: 'Edit Merchant' }).click();
  await page.getByLabel('Merchant', {exact:true}).fill('My store');
  await page.getByRole('button', { name: 'Edit Total' }).click();
  await page.getByLabel('Total', { exact:true }).fill('4.50');
  await expect(page.getByText(/difference of 0.50/)).toBeVisible();
  await page.getByText('2 item lines', { exact: false }).click();
  await page.getByRole('button', { name: 'Edit line 2' }).click();
  await page.getByLabel('Price line 2').fill('2.50');
  await expect(page.getByText(/match the total/)).toBeVisible();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByLabel('Notes (optional)')).toHaveValue('Milk 2.00\nMilk 2.50');
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('4.50');
  await expect(merchant).toHaveValue('My store');
});

for (const mode of ['faded', 'tilted']) {
  test(mode + ' receipt keeps the printed total through review', async ({page}) => {
    const image = await page.evaluate(mode => {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 600;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(480, 300);
      if (mode === 'tilted') ctx.rotate(-7 * Math.PI / 180);
      ctx.fillStyle = mode === 'faded' ? '#bcbcbc' : 'black';
      ctx.font = '36px "DejaVu Sans Mono", monospace';
      ['CORNER MARKET', '2026-05-02', 'Rice       12.00', 'Tea         3.50', 'Milk        2.00', 'TOTAL      17.50']
        .forEach((row, i) => ctx.fillText(row, -340, -150 + 58 * i));
      return canvas.toDataURL().split(',')[1]!;
    }, mode);
    await page.getByLabel('Choose photos').setInputFiles({
      name: mode + '.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
    });
    const checks = page.getByRole('dialog');
    await expect(checks).toContainText('17.50', { timeout: 45000 });
    await expect(checks).toContainText('2026-05-02');
    await expect(page.getByLabel('Amount', { exact: true })).toHaveCount(0);
  });
}

test('unavailable camera offers native capture and failed scans allow manual entry', async ({page}) => {
  await expect(page.getByLabel('Take photo')).toHaveAttribute('capture', 'environment');
  await page.getByLabel('Read PDF').setInputFiles({name:'bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')});
  await page.getByRole('button',{name:'Retake'}).click();
  await expect(page.getByLabel('Take photo')).toBeVisible();
  await page.getByLabel('Read PDF').setInputFiles({name:'bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')});
  await page.getByRole('button',{name:'Enter manually'}).click();
  await expect(page.getByLabel('Amount',{exact:true})).toBeVisible();
  await expect(page.getByText('Read receipt')).toHaveCount(0);
});

test('small pharmacy receipt over another document can be cropped and rescanned', async ({page}) => {
  test.setTimeout(180000);
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1368;
    canvas.height = 1824;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#eeeae0';
    ctx.fillRect(0,0,1368,1824);
    ctx.fillStyle = '#222';
    ctx.font = 'bold 45px Arial';
    ['LABEL', 'DOB 2000-01-01', 'PHARMACY', 'REFILLS', 'PRICE $7.71', 'SAVINGS $55.00'].forEach((s,i)=>ctx.fillText(s,20,150+i*290));
    ctx.translate(365,185);
    ctx.rotate(-.05);
    ctx.fillStyle = '#fffdf5';
    ctx.fillRect(0,0,650,680);
    ctx.fillStyle = '#655e54';
    ctx.font = '29px monospace';
    const lines = ['KING SOOPERS','RX PHARMACY NP      9.99 Q','RX PHARMACY NP      7.71 Q','TAX                 0.00','**** BALANCE       17.70','CASH               20.00','CHANGE              2.30','NUMBER OF ITEMS SOLD = 2','12/10/26 07:58pm','www.kingsoopers.com'];
    lines.forEach((s,i)=>ctx.fillText(s,46,84+i*56));
    return canvas.toDataURL().split(',')[1]!;
  });
  await page.getByLabel('Choose photos').setInputFiles({name:'small.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
  await page.getByRole('button',{name:'Crop and rescan'}).click({timeout:80000});
  const box = (await page.getByAltText('Original photo').boundingBox())!;
  await page.mouse.move(box.x+box.width*.25,box.y+box.height*.07);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.78,box.y+box.height*.49,{steps:6});
  await page.mouse.up();
  await page.getByRole('button',{name:'Scan selection'}).click();
  await expect(page.getByRole('heading',{name:'Check your receipt'})).toBeVisible({timeout:75000});
  await expect(page.getByText('King Soopers', {exact:true})).toBeVisible();
  await expect(page.getByText(/tax 0.00 match the total/)).toBeVisible();
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await expect(page.getByLabel('Amount',{exact:true})).toHaveValue('17.70');
  await expect(page.getByLabel('Notes (optional)')).not.toHaveValue(/Savings|DOB|PRICE/i);
});
