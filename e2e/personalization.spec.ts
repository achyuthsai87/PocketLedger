import { expect, test } from '@playwright/test';
import { closed, exploreSample, openAdd } from './helpers';

test('Home preferences persist and receipt photos are compressed before saving', async ({page}) => {
  await page.setViewportSize({width:375,height:790});
  await exploreSample(page);
  await page.getByRole('button',{name:'Customize Home'}).click();
  await page.getByLabel('Spending calendar',{exact:true}).check();
  await page.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload();
  await expect(page.getByText('Spending calendar',{exact:true})).toBeVisible();
  await openAdd(page);
  const dialog = page.getByRole('dialog');
  const button = (name:RegExp) => dialog.getByRole('button',{name});
  await dialog.getByLabel('Amount',{exact:true}).pressSequentially('2480');
  await button(/^All categories$/).click();
  await dialog.getByRole('searchbox').fill('health');
  await button(/^Health$/).click();
  await button(/^Paid from/).click();
  await button(/Checking.*USD/).first().click();
  for (const name of ['Title','Merchant (optional)','Notes (optional)']) {
    const field = dialog.getByLabel(name,{exact:true});
    await expect(field).toHaveCSS('text-align','left');
    const inset = await field.evaluate(el => el.getBoundingClientRect().left -
      el.parentElement!.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
    expect(inset).toBeGreaterThanOrEqual(16);
  }
  await dialog.getByLabel('Title',{exact:true}).fill('Phone case');
  await dialog.getByLabel('Merchant (optional)').fill('Receipt test');
  await dialog.getByLabel('Time', {exact:true}).fill('18:16');
  const attachment = dialog.getByLabel('Add attachment');
  await expect(attachment).toHaveAttribute('accept','image/*');
  expect(await attachment.getAttribute('capture')).toBeNull();
  const source = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 2400;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle = 'black';
    ctx.font = '40px sans-serif';
    for (let row=1;row<45;row++) ctx.fillText('Item '+row+'    $24.80',70,row*52);
    return c.toDataURL().split(',')[1]!;
  });
  const buffer = Buffer.from(source,'base64');
  expect(buffer.length).toBeGreaterThan(24000);
  await attachment.setInputFiles({name:'receipt.png',mimeType:'image/png',buffer});
  const storage = dialog.getByRole('combobox', { name: 'Receipt photos' });
  await expect(storage).toHaveValue('none');
  await storage.selectOption('local');
  await dialog.getByText(/Check photo/).click();
  await expect(dialog.getByAltText('Receipt preview')).toHaveAttribute('src', /^blob:/);
  await button(/^Save expense/).click();
  await closed(page);
  await page.reload();
  await page.getByRole('navigation',{name:'Main'}).last().getByRole('link',{name:'Activity'}).click();
  const row = page.getByRole('button',{name:/Phone case.*Receipt test/}).first();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(/(18|6):16/);
  await row.click();
  await page.getByRole('button', {name:'View details', exact:true}).click();
  await expect(dialog.locator('dt').filter({hasText:/^Date$/}).locator('+ dd')).toHaveText(/(18|6):16/);
  await dialog.getByText('View receipt').click();
  const saved = dialog.getByAltText('Receipt', {exact:true});
  await expect(saved).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  const jpeg = await saved.getAttribute('src');
  expect(Buffer.from(jpeg!.split(',')[1]!,'base64').length).toBeLessThanOrEqual(24000);
  await button(/^Edit$/).click();
  await expect(dialog.getByLabel('Title',{exact:true})).toHaveValue('Phone case');
  await expect(dialog.getByLabel('Merchant (optional)')).toHaveValue('Receipt test');
  await expect(dialog.getByLabel('Time', {exact:true})).toHaveValue('18:16');
});

test('pin a flexible budget and open the new Home charts', async ({page}) => {
  await page.setViewportSize({width:375,height:790});
  await exploreSample(page);
  const nav = page.getByRole('navigation',{name:'Main'}).last();
  await nav.getByRole('link',{name:'Planning'}).click();
  await page.getByRole('button',{name:'New budget'}).first().click();
  await page.getByLabel('Flexible budget').check();
  await page.getByLabel('Budget name').fill('Two categories');
  await page.getByText(/categories · all/i).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Dining out').check();
  await dialog.getByLabel('Groceries').check();
  await dialog.getByLabel('Monthly limit',{exact:true}).fill('450');
  await dialog.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByRole('button',{name:'Edit budget: Two categories'})).toBeVisible();
  await nav.getByRole('link',{name:'Home'}).click();
  await page.getByRole('button',{name:'Customize Home'}).click();
  for (const name of ['Budget · Two categories','Categories','Top merchants','Cash flow']) {
    await dialog.getByLabel(name,{exact:true}).check();
  }
  await dialog.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload();
  await expect(page.getByRole('link',{name:/Two categories/})).toBeVisible();
  await expect(page.getByLabel('Categories time range')).toBeVisible();
  await expect(page.getByText(/Estimated low of/)).toBeVisible();
  expect(await page.evaluate(() => {
    const m = document.getElementById('main')!;
    return m.scrollWidth - m.clientWidth;
  })).toBeLessThanOrEqual(1);
});

test('Home shows account balances first and respects Hide', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  const strip = page.getByRole('region', { name: 'Account balances' });
  const first = strip.getByRole('link').first();
  await expect(first).toBeInViewport();
  await expect(first.locator('strong')).toHaveText(/\d/);
  await page.getByRole('button', { name: 'Hide Home amounts' }).click();
  await expect(first.locator('strong')).toHaveText('••••');
  await page.getByRole('button', { name: 'Show Home amounts' }).click();
  await expect(strip.getByRole('button', { name: 'Add account' })).toBeAttached();
  await first.click();
  await expect(page).toHaveURL(/#\/accounts\//);
});
