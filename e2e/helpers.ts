import { expect, type Page } from '@playwright/test';

export const ORIGIN = 'http://localhost:4173';

export async function openAdd(page: Page) {
  await page.getByRole('button', { name: 'Add a transaction' }).click({delay:400});
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Expense'}).click();
  // These tests exercise the full editor available under Details.
  await page.getByRole('button',{name:'Details',exact:true}).click();
  await page.getByRole('button',{name:'Full editor'}).click();
  await expect(page.locator('[data-entry=form]')).toBeVisible();
}
export async function closed(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
export const stat = (page: Page, label: string) => page.locator(`p:text-is("${label}") + p`).first();

export async function addAccount(page: Page, a: { type: string; name: string; amount: string; limit?: string }) {
  await page.getByLabel('Type').selectOption(a.type);
  await page.getByLabel(/^(Account|Card|Loan) name$/).fill(a.name);
  await page.getByLabel(/^(Opening balance|Current outstanding balance)$/).fill(a.amount);
  if (a.limit) await page.getByLabel('Credit limit').fill(a.limit);
  await page.getByRole('dialog').getByRole('button', { name: 'Add account' }).click();
  await closed(page);
}

export async function entry(page: Page, e: { mode: 'Expense' | 'Income' | 'Transfer'; amount: string; account: string; to?: string; category?: string; submit: string }) {
  await openAdd(page);
  await page.getByRole('radio', { name: e.mode, exact: true }).click();
  const dialog = page.getByRole('dialog');
  async function pick(label: RegExp, name: string) {
    await dialog.getByRole('button', { name: label }).click();
    await dialog.getByRole('button').filter({ hasText: name }).first().click();
  }
  if (e.mode === 'Transfer') {
    await pick(/^From /, e.account);
    await pick(/^(To|Pay toward) /, e.to!);
  } else {
    await pick(e.mode === 'Income' ? /^Received in / : /^Paid from /, e.account);
    const category = dialog.getByRole('button', { name: e.category, exact: true });
    if (!await category.isVisible()) await dialog.getByRole('button', { name: 'All categories' }).click();
    if (await category.getAttribute('aria-pressed') !== 'true') await category.click();
  }
  await page.getByLabel('Amount', { exact: true }).fill(e.amount.includes('.') ? e.amount : e.amount + '.00');
  await dialog.getByRole('button', { name: e.submit }).click();
  await closed(page);
}

export async function setUpLedger(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/accounts');
  for (const a of [{ type: 'savings', name: 'Savings', amount: '500' }, { type: 'credit_card', name: 'Visa', amount: '200', limit: '5000' }]) {
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await addAccount(page, a);
  }
  await page.goto('/#/');
  await entry(page, { mode: 'Income', amount: '2000', account: 'Checking', category: 'Salary', submit: 'Save income' });
  await entry(page, { mode: 'Expense', amount: '85.40', account: 'Checking', category: 'Groceries', submit: 'Save expense' });
  await entry(page, { mode: 'Transfer', amount: '300', account: 'Checking', to: 'Savings', submit: 'Save transfer' });
  await entry(page, { mode: 'Expense', amount: '50', account: 'Visa', category: 'Groceries', submit: 'Save expense' });
  await entry(page, { mode: 'Transfer', amount: '200', account: 'Checking', to: 'Visa', submit: 'Record payment' });
}

/** Home's money figures now live where they are explained: account totals on Accounts, the month on Analytics. */
export async function expectHome(page: Page, v: { cash: string; owed: string; worth: string; income: string; spending: string; kept: string; perHundred: string }) {
  await page.goto('/#/accounts');
  await expect(page.locator('[data-stat=cash]')).toHaveText(v.cash);
  await expect(stat(page, 'Owed on cards')).toHaveText(v.owed);
  await expect(page.locator('[data-stat=worth]')).toHaveText(v.worth);
  await page.goto('/#/analytics');
  const more = page.getByText('More reports', { exact: true });
  await expect(more.or(page.locator('section[aria-labelledby="flow-title"]'))).toBeVisible();
  if (await more.isVisible()) await more.click();
  await expect(stat(page, 'Income')).toHaveText(v.income);
  await expect(stat(page, 'Net spending')).toHaveText(v.spending);
  const hero = page.locator('section[aria-labelledby="flow-title"]');
  await expect(hero.getByRole('heading')).toContainText(`you kept ${v.perHundred}.`);
  await expect(hero.getByRole('img')).toHaveAccessibleName(`Income of ${v.income} went to: Kept ${v.kept}, Groceries ${v.spending}`);
  await expect(hero).not.toContainText(/Net cash flow|Savings rate|Income exceeded spending/);
}

/** The avatar on a main tab opens You; its links replace the old More tab. */
export async function openYou(page: Page) {
  await page.locator('#main [data-avatar]').first().click();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  // A person taps a row once the sheet has come up, not while it is still rising.
  await expect(sheet).toHaveCSS('transform', 'none');
  return sheet;
}

// Navigation appears after the first account. The sample loader sets onboarded
// only after writing the final statement and payment.
export async function exploreSample(page: Page) {
  // Some tests serve the app from another origin or context, where the default storage state does
  // not mark the first-launch tour as seen.
  await page.addInitScript(() => localStorage.setItem('pl-tour', 'done'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore with sample data' }).click();
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve, reject) => {
    const open = indexedDB.open('pocketledger');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const settings = db.transaction('settings').objectStore('settings').get('app');
      settings.onsuccess = () => resolve(settings.result?.onboarded === true);
      settings.onerror = () => reject(settings.error);
      db.close();
    };
  })), { timeout: 30_000 }).toBe(true);
}

/** Wait for a screen push or pop to finish sliding. While it slides, the page cannot be tapped,
 * and a picture of it shows the two screens part way. */
export async function slid(page: Page) {
  await expect(page.locator('html')).not.toHaveAttribute('data-vt', /.*/);
}

/** Record each screen slide ('forward' or 'back') from now on; the reader returns and clears them. */
export async function watchSlides(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = (window as unknown as { slides: string[] }).slides = [];
    new MutationObserver(() => { const vt = document.documentElement.dataset.vt; if (vt) seen.push(vt); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-vt'] });
  });
  return () => page.evaluate(() => (window as unknown as { slides: string[] }).slides.splice(0));
}

export async function dismissPopup(page: Page) {
  if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
    await page.getByRole('dialog').getByRole('button', { name: /^(Cancel|Done)$/ }).first().click();
  } else {
    await page.goBack();
  }
}
