import { expect, test } from '@playwright/test';

/** The Budget tab: a monthly budget and a savings goal work end to end on the phone and the desktop layout. */
test('create a budget and a goal; they survive a reload and nothing scrolls sideways', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'Planning' }).click();
  await expect(page).toHaveURL(/#\/budget$/);

  await page.getByRole('button', { name: 'New budget' }).first().click();
  await page.getByLabel('Applies to').selectOption({ label: 'Dining out' });
  await page.getByLabel('Monthly limit', { exact: true }).fill('400');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit budget: Dining out' })).toContainText('of $400.00');

  await page.getByRole('radio', { name: 'Goals' }).click();
  await page.getByRole('button', { name: 'New goal' }).first().click();
  await expect(page.getByLabel('Name')).toBeFocused();
  await page.getByLabel('Name').fill('Holiday');
  await page.getByLabel('Target', { exact: true }).fill('1200');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Open goal: Holiday' })).toContainText('of $1,200.00');

  await page.reload();
  await expect(page.getByRole('radio', { name: 'Goals' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('button', { name: 'Open goal: Holiday' })).toBeVisible();
  await page.getByRole('radio', { name: 'Budgets' }).click();
  await expect(page.getByRole('button', { name: 'Edit budget: Dining out' })).toBeVisible();
  await page.getByRole('radio', { name: 'Goals' }).click();
  await expect(page.getByRole('button', { name: 'Open goal: Holiday' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('radio', { name: 'Cash flow' }).click();
  await expect(page.getByText('Emergency fund')).toBeVisible();
  const price = page.getByLabel('Price');
  await price.pressSequentially('25');
  await expect(price).toHaveValue('0.25');
  await price.pressSequentially('00');
  await expect(price).toHaveValue('25.00');
  await expect(page.getByText(/Safe to spend goes from/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => { const m = document.getElementById('main')!; return m.scrollWidth - m.clientWidth; })).toBeLessThanOrEqual(1);
});

test('New budget and New goal guard the edge only while open', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Planning' }).click();
  for (const name of ['New budget', 'New goal']) {
    if (name === 'New goal') await page.getByRole('radio', { name: 'Goals' }).click();
    await page.getByRole('button', { name }).first().click();
    const dialog = page.getByRole('dialog', { name });
    await expect(dialog).toBeVisible();
    const overlay = page.locator('[data-overlay]').filter({ has: dialog });
    for (const target of [dialog, overlay.locator('.sheet-backdrop')]) {
      expect(await target.evaluate(el => [8, 120].map(clientX => {
        const event = new Event('touchstart', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'touches', { value: [{ clientX, clientY: 200 }] });
        const blocked = !el.dispatchEvent(event);
        el.dispatchEvent(new Event('touchcancel', { bubbles: true }));
        return blocked;
      }))).toEqual([true, false]);
    }
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  }
});

test('plan a goal by duration and keep the preferred frequency after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await page.getByRole('navigation', { name: 'Main' }).last().getByRole('link', { name: 'Planning' }).click();
  await page.getByRole('radio', { name: 'Goals' }).click();
  await page.getByRole('button', { name: 'New goal' }).first().click();
  await page.getByLabel('Name', { exact: true }).fill('Train trip');
  await page.getByLabel('Target', { exact: true }).fill('1200');
  await page.getByLabel('Already saved (optional)').fill('200');
  await page.getByLabel('Plan by').selectOption('duration');
  await page.getByLabel('Duration', { exact: true }).fill('10');
  await page.getByLabel('Unit', { exact: true }).selectOption('weeks');
  await page.getByLabel('How often', { exact: true }).selectOption('biweekly');
  await expect(page.getByLabel('Savings calculator')).toContainText('$200.00');
  await page.getByLabel('Day of the week').selectOption('5');
  await page.getByText('Compare savings schedules').click();
  await expect(page.getByLabel('Savings calculator')).toContainText('$100.00');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const card = page.getByRole('button', { name: 'Open goal: Train trip' });
  await expect(card).toContainText('Every two weeks');
  await expect(card).toContainText('Safe to Spend on');
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'How it’s calculated' }).click();
  await expect(page.locator('#sts-working')).toContainText('Planned for Train trip');
  await nav.getByRole('link', { name: 'Planning' }).click();
  await page.getByRole('radio', { name: 'Goals' }).click();
  await page.reload();
  await expect(card).toContainText('of $1,200.00');
  await expect(card).toContainText('$1,000.00 left');
  await card.click();
  await expect(page.getByLabel('How often', { exact: true })).toHaveValue('biweekly');
  await expect(page.getByLabel('Day of the week')).toHaveValue('5');
  await page.getByLabel('Plan by').selectOption('amount');
  await page.getByLabel('Amount per contribution').fill('100');
  await page.getByLabel('How often', { exact: true }).selectOption('quarterly');
  await page.getByLabel('First contribution month').selectOption('2');
  await page.getByLabel('Day of the month').selectOption('31');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card).toContainText('Quarterly');
  await page.reload();
  await card.click();
  await expect(page.getByLabel('First contribution month')).toHaveValue('2');
  await expect(page.getByLabel('Day of the month')).toHaveValue('31');
});
