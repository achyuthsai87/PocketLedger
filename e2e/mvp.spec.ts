import { expect, test, type Page } from '@playwright/test';
import { v1Fixture } from '../tests/fixtures/v1';

const ORIGIN = 'http://localhost:4173';

async function openAdd(page: Page) {
  await page.getByRole('button', { name: 'Add a transaction' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}
async function closed(page: Page) {
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
const stat = (page: Page, label: string) => page.locator(`p:text-is("${label}") + p`).first();

async function addAccount(page: Page, a: { type: string; name: string; amount: string; limit?: string }) {
  await page.getByLabel('Type').selectOption(a.type);
  await page.getByLabel(/^(Account|Card|Loan) name$/).fill(a.name);
  await page.getByLabel(/^(Opening balance|Current outstanding balance)$/).fill(a.amount);
  if (a.limit) await page.getByLabel('Credit limit').fill(a.limit);
  await page.getByRole('button', { name: 'Add account' }).click();
  await closed(page);
}

async function entry(page: Page, e: { mode: 'Expense' | 'Income' | 'Transfer'; amount: string; account: string; to?: string; category?: string; submit: string }) {
  await openAdd(page);
  await page.getByRole('radio', { name: e.mode, exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill(e.amount);
  if (e.mode === 'Transfer') {
    await page.getByLabel('From', { exact: true }).selectOption({ label: `${e.account} · USD` });
    await page.getByLabel(/^(To|Pay toward)$/).selectOption({ label: `${e.to} · USD` });
  } else {
    await page.getByLabel(e.mode === 'Income' ? 'Received in' : 'Paid from').selectOption({ label: `${e.account} · USD` });
    await page.getByRole('button', { name: e.category, exact: true }).click();
  }
  await page.getByRole('button', { name: e.submit }).click();
  await closed(page);
}

async function setUpLedger(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/accounts');
  for (const a of [{ type: 'savings', name: 'Savings', amount: '500' }, { type: 'credit_card', name: 'Visa', amount: '200', limit: '5000' }]) {
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await addAccount(page, a);
  }
  await page.goto('/#/');
  await entry(page, { mode: 'Income', amount: '2000', account: 'Checking', category: 'Salary', submit: 'Add income' });
  await entry(page, { mode: 'Expense', amount: '85.40', account: 'Checking', category: 'Groceries', submit: 'Add expense' });
  await entry(page, { mode: 'Transfer', amount: '300', account: 'Checking', to: 'Savings', submit: 'Add transfer' });
  await entry(page, { mode: 'Expense', amount: '50', account: 'Visa', category: 'Groceries', submit: 'Add expense' });
  await entry(page, { mode: 'Transfer', amount: '200', account: 'Checking', to: 'Visa', submit: 'Record payment' });
}

async function expectHome(page: Page, v: { cash: string; owed: string; worth: string; income: string; spending: string; flow: string; rate: string }) {
  await page.goto('/#/');
  await expect(page.getByText('Cash and bank').locator('+ p')).toHaveText(v.cash);
  await expect(stat(page, 'Card balances owed')).toHaveText(v.owed);
  await expect(stat(page, 'Net worth')).toHaveText(v.worth);
  await expect(stat(page, 'Income')).toHaveText(v.income);
  await expect(stat(page, 'Spending')).toHaveText(v.spending);
  await expect(stat(page, 'Net cash flow')).toHaveText(v.flow);
  await expect(stat(page, 'Savings rate')).toHaveText(v.rate);
}

test('everyday finances reconcile, survive reload, and never double-count', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (r) => { if (!r.url().startsWith(ORIGIN) || r.method() !== 'GET') external.push(`${r.method()} ${r.url()}`); });
  await setUpLedger(page);
  const expected = { cash: '$3,214.60', owed: '$50.00', worth: '$3,164.60', income: '$2,000.00', spending: '$135.40', flow: '+$1,864.60', rate: '93%' };
  await expectHome(page, expected);
  await expect(stat(page, 'Debt repaid')).toHaveText('$200.00');
  await page.reload();
  await expectHome(page, expected);
  expect(external, 'no request may leave the app or send data').toEqual([]);
});

test('refunds reduce spending; editing and deleting a transfer moves both sides together', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/transactions');
  await page.getByRole('button', { name: /Groceries.*Checking.*85\.40/ }).click();
  await page.getByRole('button', { name: 'Record refund' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('20');
  await page.getByRole('button', { name: 'Add refund' }).click();
  await closed(page);
  await expectHome(page, { cash: '$3,234.60', owed: '$50.00', worth: '$3,184.60', income: '$2,000.00', spending: '$115.40', flow: '+$1,884.60', rate: '94%' });

  await page.goto('/#/transactions');
  await page.getByRole('button', { name: /Checking → Savings/ }).click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('400');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await closed(page);
  await page.goto('/#/accounts');
  await expect(page.getByRole('link', { name: /Savings/ }).getByText('$900.00')).toBeVisible();
  await expect(page.getByRole('link', { name: /Checking/ }).getByText('$2,334.60')).toBeVisible();

  await page.goto('/#/transactions');
  await page.getByRole('button', { name: /Checking → Savings/ }).click();
  await page.getByRole('button', { name: 'Delete entry' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await page.goto('/#/accounts');
  await expect(page.getByRole('link', { name: /Savings/ }).getByText('$500.00')).toBeVisible();
  await expect(page.getByRole('link', { name: /Checking/ }).getByText('$2,734.60')).toBeVisible();
  await expectHome(page, { cash: '$3,234.60', owed: '$50.00', worth: '$3,184.60', income: '$2,000.00', spending: '$115.40', flow: '+$1,884.60', rate: '94%' });
});

test('an encrypted backup restores into a clean installation with identical totals', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/backup');
  await page.getByRole('button', { name: 'Export password-protected backup' }).click();
  await page.getByLabel('Password (at least 8 characters)').fill('correct horse battery');
  await page.getByLabel('Repeat password').fill('correct horse battery');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Encrypt and save' }).click()]);
  const file = await download.path();
  await expect(page.getByText('Encrypted backup saved')).toBeVisible();

  await page.goto('/#/about');
  await page.getByRole('button', { name: 'Erase all data' }).click();
  await page.getByLabel('Type DELETE to confirm').fill('DELETE');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Erase all data' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to PocketLedger' })).toBeVisible();

  await page.getByRole('link', { name: 'Restore a backup' }).click();
  await page.locator('#restore-file').setInputFiles(file!);
  await page.getByLabel('Backup password').fill('wrong password!');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText(/Wrong password/)).toBeVisible();
  await page.getByLabel('Backup password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText('Valid backup')).toBeVisible();
  // 1 income + 2 expenses + 2 transfers = 5 transactions (opening balances are bookkeeping entries, not counted).
  await expect(page.getByText(/3 accounts · 5 transactions · 0 statements/)).toBeVisible();
  await page.getByRole('button', { name: /Replace this device/ }).click();
  await page.getByLabel('Type REPLACE to confirm').fill('REPLACE');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByText('Backup restored')).toBeVisible();
  await expectHome(page, { cash: '$3,214.60', owed: '$50.00', worth: '$3,164.60', income: '$2,000.00', spending: '$135.40', flow: '+$1,864.60', rate: '93%' });
});

test('every transaction is recorded as equal debits and credits, and the books check proves the totals', async ({ page }) => {
  await setUpLedger(page);
  await page.goto('/#/transactions');
  const recorded = async (row: RegExp, lines: [string, string, string][]) => {
    await page.getByRole('button', { name: row }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('How it’s recorded').click();
    const body = dialog.locator('details tbody tr');
    await expect(body).toHaveCount(lines.length);
    for (const [i, [account, debit, credit]] of lines.entries()) {
      await expect(body.nth(i).locator('td').nth(0)).toContainText(account);
      await expect(body.nth(i).locator('td').nth(1)).toHaveText(debit);
      await expect(body.nth(i).locator('td').nth(2)).toHaveText(credit);
    }
    await expect(dialog.getByText('Debits equal credits')).toBeVisible();
    await page.keyboard.press('Escape');
    await closed(page);
  };
  // A card purchase is spending plus money owed; the card payment is not a second expense.
  await recorded(/Groceries.*Visa.*50\.00/, [['Groceries', '$50.00', ''], ['Visa', '', '$50.00']]);
  await recorded(/Payment to Visa/, [['Visa', '$200.00', ''], ['Checking', '', '$200.00']]);
  await recorded(/Checking → Savings/, [['Savings', '$300.00', ''], ['Checking', '', '$300.00']]);

  await page.goto('/#/books');
  await expect(page.getByText('Your books balance')).toBeVisible();
  const row = (label: string) => page.locator(`dt:text-is("${label}") + dd`);
  await expect(row('Opening balances')).toHaveText('+$1,300.00');
  await expect(row('Income')).toHaveText('+$2,000.00');
  await expect(row('Spending')).toHaveText('-$135.40');
  await expect(row('Net worth')).toHaveText('$3,164.60');
  await expect(row('Your accounts add up to')).toHaveText('$3,164.60 ✓');
});

test('data saved by the previous (single-entry) version is upgraded on first open, with every balance unchanged', async ({ page }) => {
  const v1 = v1Fixture();
  const settings = { key: 'app', baseCurrency: 'USD', locale: 'en-US', timeZone: 'UTC', weekStartsOn: 0, monthStartDay: 1, theme: 'system', reducedMotion: 'system', reminderLeadDays: 5, notificationsEnabled: false, onboarded: true };
  // Write a v1 database exactly as the previous release laid it out, before the app first opens it.
  await page.goto('/favicon.svg');
  await page.evaluate(async (tables) => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('pocketledger', 10); // Dexie stores schema version 1 as 10
      req.onupgradeneeded = () => {
        const db = req.result;
        const stores: [string, string, string[]][] = [
          ['accounts', 'id', ['accountType', 'isArchived']],
          ['transactions', 'id', ['accountId', 'transactionDate', 'transactionType', 'transferGroupId', 'refundOfId', 'statementId', 'categoryId']],
          ['splits', 'id', ['transactionId', 'categoryId']],
          ['categories', 'id', ['type', 'systemKey']],
          ['statements', 'id', ['accountId', 'statementDate']],
          ['settings', 'key', []], ['meta', 'key', []], ['backupLog', 'id', ['createdAt', 'destination']],
        ];
        for (const [name, keyPath, indexes] of stores) {
          const store = db.createObjectStore(name, { keyPath });
          for (const i of indexes) store.createIndex(i, i);
        }
        const tx = req.transaction as IDBTransaction;
        for (const [name, rows] of Object.entries(tables)) for (const r of rows) tx.objectStore(name).add(r);
      };
      req.onsuccess = () => { req.result.close(); resolve(); };
      req.onerror = () => reject(req.error);
    });
  }, { accounts: v1.accounts, transactions: v1.transactions, splits: v1.splits, categories: v1.categories, statements: v1.statements, settings: [settings] } as Record<string, object[]>);

  await page.goto('/#/accounts');
  // Same balances v1 showed: opening + posted, undeleted records.
  await expect(page.getByRole('link', { name: /^chk/ }).getByText('$2,166.89')).toBeVisible();
  await expect(page.getByRole('link', { name: /^sav/ }).getByText('$800.00')).toBeVisible();
  await expect(page.getByRole('link', { name: /^eur/ }).getByText('€92.00')).toBeVisible();
  await page.goto('/#/books');
  await expect(page.getByText('Your books balance')).toBeVisible();
  await page.goto('/#/transactions');
  await expect(page.getByRole('button', { name: /chk → sav/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Payment to loan/ })).toBeVisible();
});

test('works offline after the first load, and records made offline persist', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome to PocketLedger' })).toBeVisible();
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'cash', name: 'Wallet', amount: '40' });
  await entry(page, { mode: 'Expense', amount: '4.50', account: 'Wallet', category: 'Dining out', submit: 'Add expense' });
  await page.reload();
  await expect(page.getByText('Cash and bank').locator('+ p')).toHaveText('$35.50');
  await context.setOffline(false);
});

test('screens fit narrow phones and desktop without sideways scrolling', async ({ page }) => {
  await setUpLedger(page);
  for (const path of ['/#/', '/#/transactions', '/#/analytics', '/#/budget', '/#/more', '/#/accounts', '/#/cards', '/#/debt', '/#/backup', '/#/settings', '/#/categories', '/#/books', '/#/deleted', '/#/about']) {
    await page.goto(path);
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => {
      const m = document.querySelector('main') as HTMLElement;
      return { main: m.scrollWidth - m.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(overflow.main, `${path} main overflow`).toBeLessThanOrEqual(1);
    expect(overflow.doc, `${path} page overflow`).toBeLessThanOrEqual(1);
  }
});
