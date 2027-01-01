import { expect, test } from '@playwright/test';
import { addAccount } from './helpers';
test('itemized purchases save once and reopen with editable item details', async ({ page }) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'cash', name: 'Wallet', amount: '100' });
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 10000 });
  await click('Add a transaction');
  await page.getByRole('radio', { name: 'Itemized' }).click({ timeout: 10000 });
  await page.getByLabel('Merchant', { exact: true }).fill('Test Market');
  await click('Add first item');
  await page.getByLabel('Item name').fill('Apples');
  await page.getByLabel('Item tags').fill('Lunch');
  await page.getByLabel('Item note').fill('Green');
  await page.getByLabel('Item category').selectOption({ label: 'Groceries' });
  for (const k of '2.55') await click(k);
  await click('Add and next');
  await page.getByLabel('Item name').fill('Coffee');
  await page.getByLabel('Item category').selectOption({ label: 'Dining out' });
  await click('3');
  await click('Done');
  await expect(page.locator('.ledger-pad output')).toHaveText('$5.55');
  const list=page.locator('.ledger-pad .item-list');
  // Force overflow with two real items even in a tall test viewport.
  const compact=await page.addStyleTag({content:'.ledger-pad .item-list {max-height:130px}'});
  await expect.poll(()=>list.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
  await expect(page.locator('[data-entry=form]')).toHaveCSS('transform','none');
  await page.locator('.ledger-pad output').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  const total=page.locator('.ledger-pad output');
  const before=(await total.boundingBox())!.y;
  for(const offset of [80,0]){
    const captured=await list.evaluate((el,scroll)=>{
      el.scrollTop=scroll;
      const card=el.querySelector('.item-card')!;
      for(const type of ['touchstart','touchmove','touchend']){
        const point={identifier:1,clientX:110,clientY:type==='touchstart'?230:380};
        const event=new Event(type,{bubbles:true,cancelable:true});
        Object.assign(event,{touches:type==='touchend'?[]:[point],changedTouches:[point]});
        card.dispatchEvent(event);
        if(event.defaultPrevented)return true;
      }
      return false;
    },offset);
    expect(captured).toBe(false);
    expect((await total.boundingBox())!.y).toBeCloseTo(before,0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  }
  await compact.evaluate(el=>el.parentNode?.removeChild(el));
  await click('Save expense, 2 items');
  await expect(page.locator('.ledger-pad')).toHaveCount(0);
  await page.goto('/#/');
  await click('Test Market · 2 items');
  await expect(page.locator('.tx-lines').getByText('Apples')).toBeVisible();
  await page.goto('/#/analytics');
  await page.getByRole('radio', { name: 'Spending', exact: true }).click({ timeout: 15000 });
  await page
    .locator('.analysis-view')
    .getByRole('button', { name: /Groceries/ })
    .last()
    .click({ timeout: 15000 });
  await click('Test Market · 1 item');
  const detail = page.getByRole('dialog');
  await expect(detail.locator('.tx-lines')).toContainText('Apples');
  await expect(detail.locator('.tx-lines')).not.toContainText('Coffee');
  await page.goto('/#/transactions');
  await page.reload();
  await click('Test Market · 2 items');
  await expect(page.locator('.tx-lines').getByText('Coffee')).toBeVisible();
  await page.locator('button:has(.tx-copy)').filter({ hasText: 'Test Market' }).click({ timeout: 10000 });
  await click('View details');
  await expect(page.getByRole('dialog').getByText(/Apples.*Lunch.*Green/)).toBeVisible();
  await click('Edit');
  await page.locator('.item-card').filter({ hasText: 'Coffee' }).click({ timeout: 10000 });
  await click('Remove item');
  await page.getByRole('button', { name: /^Save changes/ }).click();
  await expect(page.locator('.item-list')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('button:has(.tx-copy)').filter({ hasText: 'Test Market' })).toContainText('2.55');
});
