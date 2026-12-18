import { test, expect } from '@playwright/test';
import { exploreSample } from './helpers';

test('Activity keeps filters visible and a hold offers safe transaction actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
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
  const title = page.getByText('Transaction options');
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS('user-select', 'none');
  expect(await nativeActions(title)).toEqual([false, false, false, false]);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
  await page.getByRole('button', { name: 'Delete transaction' }).click();
  await expect(page.getByText('Delete this entry?')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'View details' }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  await expect(page.getByText('Transaction options')).toHaveCount(0);
});

test('Activity swipe reveals actions without writing, then delete can be undone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exploreSample(page);
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  const search = page.getByRole('searchbox');
  await search.fill('no such merchant');
  await page.getByRole('button', { name: 'Show all transactions' }).click();
  await expect(search).toHaveValue('');
  await search.fill('City Transit');
  const rows = page.getByRole('button', { name: /City Transit/ });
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
