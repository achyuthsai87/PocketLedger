import {test,expect} from '@playwright/test';
import {exploreSample} from './helpers';

test('Home donut opens matching Activity and saved multi-category filters restore',async({page})=>{
  await exploreSample(page);
  await page.getByRole('button',{name:'Category pie'}).click();
  await page.locator('.donut-row').filter({hasText:'Groceries'}).getByRole('button').first().click();
  await page.getByRole('button',{name:'See purchases',exact:true}).click();
  await expect(page).toHaveURL(/transactions/);
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await expect(button('Remove Groceries')).toBeVisible();
  await page.getByRole('button',{name:/^Filters/}).click();
  const sheet=page.getByRole('dialog',{name:'Filters'});
  await sheet.getByRole('button',{name:'Dining out',exact:true}).click();
  await sheet.getByText(/Saved filters ·/).click();
  await sheet.getByLabel('Filter name').fill('Weekly meals');
  await button('Save filters').click();
  await button('Clear filters').click();
  await button('Weekly meals').click();
  await sheet.getByRole('button',{name:/Show .*transaction/}).click();
  await expect(button('Remove Dining out')).toBeVisible();
  await button('Remove Dining out').click();
  await expect(button('Remove Groceries')).toBeVisible();
});

test('Activity review, touch selection and bulk tags',async({page})=>{
  await exploreSample(page);
  await page.goto('/#/transactions');
  const transfer=page.locator('.editable-row').filter({hasText:'Sample Checking → Sample Savings'}).first();
  await transfer.locator('.row-toggle').click();
  await expect(transfer.getByRole('button',{name:'Category'})).toHaveCount(0);
  const quick=page.getByRole('button',{name:/Quick edit City Transit/}).first();
  await quick.click();
  await page.getByRole('button',{name:'Mark reviewed'}).click();
  await expect(page.locator('.editable-row').filter({hasText:'City Transit'}).first()).toContainText('Reviewed');
  const row=page.locator('.activity-row > button').filter({hasText:'City Transit'}).first();
  await row.dispatchEvent('pointerdown',{pointerType:'touch',isPrimary:true,button:0,pointerId:21});
  const dialog=page.getByRole('dialog',{name:'Select transactions'});
  await expect(dialog).toContainText('1 selected');
  await dialog.dispatchEvent('pointerup',{pointerType:'touch',pointerId:21});
  await dialog.getByRole('checkbox').nth(1).check();
  await expect(dialog).toContainText('2 selected');
  await dialog.getByRole('button',{name:'Tags'}).click();
  await dialog.getByLabel('Tags to change').fill('travel');
  await dialog.getByRole('button',{name:'Add',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('searchbox').fill('#travel');
  await expect(page.locator('.editable-row')).toHaveCount(2);
});
