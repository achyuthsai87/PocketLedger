import { expect, test } from '@playwright/test';
import { addAccount, exploreSample, openAdd } from './helpers';

for (const currency of ['INR', 'USD', 'JPY', 'KWD']) {
  test('large ' + currency + ' keypad amounts fit, shrink and save', async ({ page }) => {
    await page.setViewportSize({width: 320, height: 700});
    await page.goto('/');
    await page.getByRole('radio', {name:/One currency/}).check();
    await page.getByLabel('Currency', {exact:true}).selectOption(currency);
    await page.getByRole('button', {name:'Add my first account'}).click();
    await addAccount(page, {type:'cash', name:'Wallet', amount:'200000'});
    await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
    const pad = page.locator('.ledger-pad');
    const amount = pad.locator('output');
    const key = (name:string) => pad.getByRole('button',{name,exact:true}).click();
    const size = () => amount.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const fits = () => amount.evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth &&
      el.getBoundingClientRect().height <= el.parentElement!.clientHeight);
    for (const k of '1000') await key(k);
    const initial = await size();
    for (const k of '0000') {
      await key(k);
      expect(await fits()).toBe(true);
    }
    expect((await amount.innerText()).replace(/\D/g,'')).toBe('10000000');
    expect(await size()).toBeLessThan(initial);
    await key('Delete');
    await key('Delete');
    expect((await amount.innerText()).replace(/\D/g,'')).toBe('100000');
    expect(await size()).toBeLessThan(initial);
    await pad.getByLabel('Title').fill('Large payment');
    await pad.getByLabel('Title').press('Enter');
    await pad.getByRole('button',{name:/^Category/}).click();
    await page.getByRole('dialog').getByRole('button',{name:/Groceries/}).first().click();
    await pad.getByRole('button',{name:/^Paid from/}).click();
    await page.getByRole('dialog').getByRole('button',{name:/Wallet/}).first().click();
    await key('Save expense');
    await expect(pad).toBeHidden();
    await page.goto('/#/transactions');
    await page.reload();
    const row = page.locator('button:has(.tx-copy)').filter({hasText:'Large payment'});
    const digits = (await row.locator('.tx-value').innerText()).replace(/\D/g,'');
    expect(digits).toBe('100000' + '0'.repeat(currency === 'JPY' ? 0 : currency === 'KWD' ? 3 : 2));
  });
}

test('full editor and calculator keep large decimal amounts visible', async ({page}) => {
  await page.setViewportSize({width:320,height:700});
  await exploreSample(page);
  await openAdd(page);
  const input = page.getByLabel('Amount',{exact:true});
  await input.click();
  const pad = page.getByRole('dialog',{name:'Enter Amount'});
  for (const digit of '12345678.90') await pad.getByRole('button',{name:digit,exact:true}).click();
  const preview = pad.getByText('$12345678.90',{exact:true});
  expect(await preview.evaluate(el => el.scrollWidth <= el.parentElement!.clientWidth)).toBe(true);
  await pad.getByRole('button',{name:'Set Amount'}).click();
  await expect(input).toHaveValue('12345678.90');
  expect(await input.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const small = await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  await input.fill('1.00');
  expect(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(small);
});
