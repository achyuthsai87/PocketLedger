import { expect, test } from '@playwright/test';
import { exploreSample } from './helpers';

test('dock keeps its selection visible and restores the page smoothly after quick actions', async ({page}) => {
  await page.setViewportSize({width:375,height:812});
  await page.emulateMedia({colorScheme:'dark', reducedMotion:'no-preference'});
  await exploreSample(page);
  const dock = page.locator('.dock');
  await expect(dock).toBeVisible();
  const selected = dock.locator('[aria-current]');
  const accent = await dock.evaluate(el => getComputedStyle(el).getPropertyValue('--focus').trim());
  expect(await selected.evaluate((el, color) => {
    const probe = document.createElement('span');
    probe.style.color = color;
    return getComputedStyle(el).color === probe.style.color;
  }, accent)).toBe(true);
  await dock.locator('[data-add]').press('Shift+Enter');
  const main = page.locator('#main');
  await expect(main).toHaveCSS('scale','0.965');
  await main.evaluate(el => {
    el.addEventListener('transitionrun', e => {
      if (e.target === el && e instanceof TransitionEvent) el.setAttribute('data-return-'+e.propertyName,'yes');
    });
  });
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Cancel'}).click();
  await expect(main).toHaveCSS('scale','none');
  await expect(main).toHaveCSS('filter','none');
  expect(await main.getAttribute('data-return-scale')).toBe('yes');
  expect(await main.getAttribute('data-return-filter')).toBe('yes');
  await expect(selected).toHaveText('Home');
});
