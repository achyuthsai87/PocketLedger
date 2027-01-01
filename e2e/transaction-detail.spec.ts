import {test,expect} from '@playwright/test';
import {exploreSample} from './helpers';

test('purchase details retain merchant icons and keep refund and edit actions pinned',async({page})=>{
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.goto('/#/transactions');
  const row=page.locator('button:has(.tx-copy)').filter({hasText:'Noodle Bar'}).first();
  await row.click();
  await page.getByRole('button', {name:'View details', exact:true}).click();
  const sheet=page.getByRole('dialog',{name:'Spending'});
  const icon=sheet.getByRole('button',{name:'Change icon for Noodle Bar'});
  await icon.click();
  await sheet.getByRole('button',{name:'🍕'}).click();
  await expect(icon).toContainText('🍕');
  await sheet.getByRole('button',{name:'Cancel'}).click();
  await row.click();
  await page.getByRole('button', {name:'View details', exact:true}).click();
  await expect(icon).toContainText('🍕');
  await expect(sheet.getByText('At Noodle Bar')).toBeVisible();
  await expect(sheet).toHaveCSS('transform','none');
  const edit=sheet.getByRole('button',{name:'Edit',exact:true});
  const initial=await edit.boundingBox();
  await sheet.getByText('How it’s recorded').click();
  await sheet.getByText('Debits equal credits').scrollIntoViewIfNeeded();
  await expect(edit).toBeInViewport();
  expect((await edit.boundingBox())?.y).toBe(initial?.y);
  await sheet.getByRole('button',{name:'Record refund'}).click();
  await expect(page.getByRole('button',{name:'Save refund'})).toBeVisible();
});

test('income actions fit a narrow screen and exclude refunds',async({page})=>{
  await page.setViewportSize({width:320,height:640});
  await exploreSample(page);
  await page.goto('/#/transactions');
  await page.locator('button:has(.tx-copy)').filter({hasText:'Example Employer'}).first().click();
  await page.getByRole('button', {name:'View details', exact:true}).click();
  const sheet=page.getByRole('dialog',{name:'Income'});
  await expect(sheet.getByRole('button',{name:'Copy',exact:true})).toBeInViewport();
  await expect(sheet.getByRole('button',{name:/refund/i})).toHaveCount(0);
  await sheet.getByRole('button',{name:'Change icon for Example Employer'}).click();
  const body=sheet.locator('[data-sheet-body]');
  expect(await body.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
  await sheet.getByRole('button',{name:'Initials'}).click();
  await sheet.getByRole('button',{name:'Use as Home template'}).click();
  await expect(sheet.getByRole('button',{name:'Remove from templates'})).toBeVisible();
});
