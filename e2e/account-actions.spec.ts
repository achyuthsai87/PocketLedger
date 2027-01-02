import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('card plus opens a charge on tap and offers account actions on hold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  const plus = page.getByRole('button', { name: 'Add to Sample Visa' });
  await expect(plus).toBeVisible();
  await expect(page.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed','true');
  await plus.click();
  await expect(page.getByRole('button',{name:/Paid from.*Sample Visa/})).toBeVisible();
  await page.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
  await plus.click({delay:450});
  const actions = page.getByRole('group',{name:'Account actions'});
  await expect(actions.getByRole('button')).toHaveText([/New charge/,/Pay off/,/Refund/,/Scan receipt/]);
  await actions.getByRole('button',{name:'Refund'}).click();
  await expect(page.getByRole('button',{name:/Refunded to.*Sample Visa/})).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await plus.hover();
  await page.mouse.down();
  await actions.getByRole('button', { name: 'Pay off' }).hover();
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /Pay toward Sample Visa/ })).toBeVisible();
});

test('manual fallback from a card scan keeps the selected card', async ({ page }) => {
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link', { name: /Sample Visa/ }).first().click();
  await page.getByRole('button', { name: 'Add to Sample Visa' }).click({ delay: 450 });
  await page.getByRole('group', { name: 'Account actions' }).getByText('Scan receipt').click();
  await page.getByLabel('Read PDF').setInputFiles({
    name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('invalid'),
  });
  await page.getByRole('button', { name: 'Enter manually' }).click();
  await expect(page.getByRole('button', { name: /Paid from.*Sample Visa/ })).toBeVisible();
});

test('account plus cancels early drags and targets the final row during the opening spring', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('link',{name:/Sample Visa/}).first().click();
  const plus=page.getByRole('button',{name:'Add to Sample Visa'});
  await plus.hover();
  const box=(await plus.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x,box.y+100);
  await page.mouse.up();
  await expect(plus).toHaveAttribute('aria-expanded','false');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await plus.hover();
  await page.mouse.down();
  const menu=page.getByRole('group',{name:'Account actions'});
  await expect(menu).toBeVisible();
  const target=await menu.getByRole('button',{name:'Refund'}).evaluate(button=>{
    if (!(button instanceof HTMLButtonElement)) throw new Error('Expected an account action button');
    const panel=button.parentElement!;
    const rect=panel.getBoundingClientRect();
    return {x:rect.right-panel.offsetWidth+button.offsetLeft+20,y:rect.top+button.offsetTop+button.offsetHeight/2};
  });
  await page.mouse.move(target.x,target.y);
  await page.mouse.up();
  await expect(page.getByRole('button',{name:/Refunded to.*Sample Visa/})).toBeVisible();
});

test('statement dates stay inside the card and separate at phone widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  await page.goto('/#/accounts');
  await page.getByRole('button', { name: 'Verify statements' }).click();
  await page.locator('#main .card button').first().click();
  const dates = page.locator('#main input[type=date]');
  await expect(dates).toHaveCount(2);
  await expect(page.locator('html')).not.toHaveAttribute('data-vt', /.+/);
  for (const width of [320, 375, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const [from, through] = await dates.evaluateAll(inputs => inputs.map(input => {
      const field = input.getBoundingClientRect();
      const card = input.closest('.card')!.getBoundingClientRect();
      return { left: field.left, right: field.right, top: field.top, bottom: field.bottom,
        inside: field.left > card.left && field.right < card.right && card.right <= innerWidth };
    }));
    expect(from!.inside && through!.inside).toBe(true);
    expect(from!.bottom < through!.top || from!.right < through!.left).toBe(true);
  }
});
