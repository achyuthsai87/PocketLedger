import { test, expect } from '@playwright/test';
import { dismissPopup, exploreSample } from './helpers';

test('Activity keeps filters visible and a hold offers safe transaction actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  const dock = page.getByRole('navigation', { name: 'Main' }).last();
  const activity = dock.getByRole('link', { name: 'Activity' });
  await activity.click();
  await expect(activity).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Filters' })).toBeInViewport({ ratio: 1 });
  const row = page.getByRole('button', { name: /City Transit/ }).first();
  const search = page.getByRole('searchbox');
  await search.fill('City Transit');
  await expect(search).toHaveCSS('user-select', 'text');
  const nativeActions = (target: typeof row) => target.evaluate(el =>
    ['selectstart', 'contextmenu', 'copy', 'paste'].map(type =>
      el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))));
  expect(await nativeActions(search)).toEqual([true, true, true, true]);
  await row.click({ delay: 600 });
  // A hold lifts the row with a menu beside it (no bottom sheet), and the press doesn't also open the row.
  const menu = page.getByRole('menu', { name: /City Transit options/ });
  await expect(menu).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(menu).toHaveCSS('user-select', 'none');
  expect(await nativeActions(menu)).toEqual([false, false, false, false]);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByText('Delete this entry?')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(menu).toHaveCount(0);
  await row.click({ delay: 600 });
  // The details sheet must inherit the menu's Back step without a history
  // rewind, which can stall for seconds on a busy phone.
  await expect(menu).toBeVisible();
  await page.evaluate(() => {
    const go = history.go.bind(history);
    history.go = delta => { document.body.dataset.rewound = 'yes'; go(delta); };
  });
  await expect(menu.getByRole('menuitem')).toHaveText(['Edit','Duplicate','Select','Delete']);
  await page.locator('[data-activity-menu] .context-preview').click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute('data-rewound', 'yes');
  await dismissPopup(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(activity).toHaveAttribute('aria-current', 'page');
});

test('a hold on an account offers Archive and Delete, and Delete warns before taking its entries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.goto('/#/accounts');
  const row = page.getByRole('link', { name: /Sample Savings/ });
  await row.click({ delay: 600 });
  const menu = page.getByRole('menu', { name: /Sample Savings options/ });
  await expect(menu).toBeVisible();
  await expect(page).toHaveURL(/#\/accounts$/);
  await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Edit', 'Add transaction', 'Archive', 'Delete']);
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  const warning = page.getByRole('alertdialog');
  await expect(warning.getByText('Delete Sample Savings and its entries?')).toBeVisible();
  await expect(warning.getByText(/will be deleted for good/)).toBeVisible();
  await expect(warning.getByRole('button', { name: 'Delete for good' })).toBeDisabled();
  await warning.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();
  // Escape closes the menu without doing anything.
  await row.click({ delay: 600 });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/#\/accounts$/);
});

test('Activity swipe reveals actions without writing, then delete can be undone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
  await exploreSample(page);
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  const search = page.getByRole('searchbox');
  await search.fill('no such merchant');
  await page.getByRole('button', { name: 'Show all transactions' }).click();
  await expect(search).toHaveValue('');
  await search.fill('City Transit');
  const rows = page.locator('.activity-row > button').filter({ hasText: 'City Transit' });
  const row = rows.first();
  await expect(row).toBeVisible();
  const count = await rows.count();
  const swipe = async (dx: number, dy = 0) => {
    const box = (await row.boundingBox())!;
    const x = box.x + (dx > 0 ? box.width - 170 : box.width - 28);
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };
  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await swipe(-15, 55);
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await swipe(-230);
  await expect(edit).toBeVisible();
  await expect(rows).toHaveCount(count);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await swipe(90);
  await expect(edit).toHaveCount(0);
  await swipe(-100);
  await edit.click();
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await swipe(-120);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(count);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(rows).toHaveCount(count - 1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(rows).toHaveCount(count);
});
