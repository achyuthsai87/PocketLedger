import { expect, test } from '@playwright/test';
import { exploreSample, openAdd } from './helpers';

test('amount keypad previews, cancels and commits inside a transaction', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await exploreSample(page);
  await openAdd(page);
  const amount = page.getByLabel('Amount',{exact:true});
  await amount.click();
  const pad = page.getByRole('dialog',{name:'Enter Amount'});
  const key = (name:string) => pad.getByRole('button',{name,exact:true}).click();
  for (const k of '12.5×2+1') await key(k);
  await expect(pad.getByText('$26.00')).toBeVisible();
  await key('Set Amount');
  await expect(amount).toHaveValue('26.00');
  await amount.click();
  await key('÷');
  await key('0');
  await expect(pad.getByRole('button',{name:'Set Amount'})).toBeDisabled();
  await key('Cancel');
  await expect(amount).toHaveValue('26.00');
  await amount.click();
  await key('3');
  await key('Set Amount');
  await expect(amount).toHaveValue('3.00');
});

test('the same calculator works in activity filters and budget limits', async ({page}) => {
  await page.setViewportSize({width:360,height:740});
  await exploreSample(page);
  const nav = page.getByRole('navigation',{name:'Main'}).last();
  const pad = page.getByRole('dialog',{name:'Enter Amount'});
  await nav.getByRole('link',{name:'Activity'}).click();
  await page.getByRole('button',{name:/^Filters/}).click();
  const min = page.getByLabel('Minimum amount');
  await min.click();
  await pad.getByRole('button',{name:'5',exact:true}).click();
  await pad.getByRole('button',{name:'Set Amount'}).click();
  await expect(min).toHaveValue('5.00');
  await page.getByRole('button',{name:/^Show .*transaction/}).click();
  await nav.getByRole('link',{name:'Planning'}).click();
  await page.getByRole('button',{name:'New budget'}).first().click();
  const limit = page.getByLabel('Monthly limit',{exact:true});
  await limit.click();
  await page.keyboard.type('120/3');
  await pad.getByRole('button',{name:'Set Amount'}).click();
  await expect(limit).toHaveValue('40.00');
});

test('quick entry calculates live, rejects division by zero and saves the preview', async ({page})=>{
  await page.setViewportSize({width:375,height:812});
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  const pad=page.locator('.ledger-pad');
  const tap=(name:string)=>pad.getByRole('button',{name,exact:true}).click();
  for(const key of ['1','Add','2','Multiply','3']) await tap(key);
  await expect(pad.getByLabel('Amount',{exact:true})).toHaveText('$7.00');
  await tap('Equals');
  await tap('Divide');
  await tap('0');
  await expect(pad.getByRole('button',{name:'Save expense'})).toBeDisabled();
  await tap('Delete');
  await tap('2');
  await expect(pad.getByLabel('Amount',{exact:true})).toHaveText('$3.50');
  await pad.getByLabel('Title').fill('Calculator check');
  await pad.getByLabel('Title').press('Enter');
  await pad.getByRole('button',{name:/^Category/}).click();
  await page.getByRole('dialog').getByRole('button',{name:/Groceries/}).first().click();
  await pad.getByRole('button',{name:/^Paid from/}).click();
  await page.getByRole('dialog').getByRole('button',{name:/Sample Checking/}).first().click();
  await tap('Save expense');
  await expect(pad).toBeHidden();
  await page.goto('/#/transactions');
  await expect(page.getByRole('button',{name:/Calculator check.*3\.50/}).first()).toBeVisible();
});

test('paperclip renders PDF pages and notes grow in Details', async ({page})=>{
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({format:[140,200]});
  doc.text('Sample receipt $12.50',12,20);
  await exploreSample(page);
  await page.getByRole('button',{name:'Add a transaction'}).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  const pad=page.locator('.ledger-pad');
  await pad.getByLabel('Add attachment').setInputFiles({
    name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(doc.output('arraybuffer'))
  });
  await expect(pad.getByLabel(/Attached: sample.pdf/)).toHaveCount(1,{timeout:12000});
  await pad.getByRole('button',{name:'Details'}).click();
  const notes=page.getByLabel('Notes (optional)');
  await notes.fill('A long note\n'.repeat(12));
  expect(await notes.evaluate(el=>el.scrollHeight <= el.clientHeight+1)).toBe(true);
  await expect(page.getByLabel('Receipt photos',{exact:false}).first()).toBeVisible();
});

test('transaction keypad rises only on first open', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await exploreSample(page);
  await page.evaluate(() => {
    const offsets: number[] = [];
    Object.assign(window, { offsets });
    let last: HTMLElement | null = null;
    new MutationObserver(() => {
      const sheet = document.querySelector<HTMLElement>('[data-entry="form"]:has(.ledger-pad)');
      if (sheet && sheet !== last) {
        offsets.push(new DOMMatrix(getComputedStyle(sheet).transform).m42);
      }
      last = sheet;
    }).observe(document.body, {childList:true, subtree:true});
  });
  await page.getByRole('button',{name:'Add a transaction'}).click();
  const pad = page.locator('.ledger-pad');
  await pad.getByRole('button',{name:'7',exact:true}).click();
  for (const [field, choice] of [[/^Category/, /Groceries/], [/^Paid from/, /Sample Checking/], [/^Date /, /^Back$/]]) {
    await pad.getByRole('button',{name:field}).click();
    await page.locator('[data-entry="picker"]').getByRole('button',{name:choice}).first().click();
    await expect(pad.getByLabel('Amount',{exact:true})).toHaveText('$7');
  }
  const [first, ...returns] = await page.evaluate(() => (window as Window & {offsets?:number[]}).offsets ?? []);
  expect(first).toBeGreaterThan(0);
  expect(returns).toEqual([0,0,0]);
});
