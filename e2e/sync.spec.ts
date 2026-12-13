import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { loadAppsScriptFrom, type FakeScript } from '../tests/fakes/appsScriptCore';
import { closed, entry, expectHome, setUpLedger } from './helpers';

/**
 * The real Backup & Sync screens against the real Apps Script code: calls
 * to script.google.com are answered by apps-script/Code.gs running here
 * on an in-memory spreadsheet and Drive folder.
 */
const CODE = readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
const SECRET = 'e2e-secret-with-enough-length';
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbx_E2E_deployment_123/exec';

async function google(target: Page | BrowserContext, script: FakeScript) {
  await target.route('https://script.google.com/**', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST' && req.method() !== 'GET') return route.fulfill({ status: 405, body: '' });
    try {
      const res = await script.fetch(SCRIPT_URL, req.method() === 'GET' ? { method: 'GET' } : { method: 'POST', body: req.postData() ?? '' });
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
    } catch {
      await route.abort('failed');
    }
  });
}

async function connect(page: Page) {
  await page.goto('/#/backup');
  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(SECRET);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

const rows = (script: FakeScript, tab: string) => script.ss.tab(tab)?.records() ?? [];

test('connects a Google Sheet, syncs changes on its own, and backs up to Drive', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  await google(page, script);
  await setUpLedger(page);

  await page.goto('/#/settings');
  await expect(page.getByText(/sync and Drive backups are off/)).toBeVisible();
  await page.getByLabel('Your name').fill('Sai');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved. Hi, Sai!')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeVisible();

  await connect(page);
  await expect(page.getByText('Connected. Your records are now in the sheet.')).toBeVisible();
  await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();
  // 3 opening balances + 5 transactions, readable, with nothing a spreadsheet would run.
  expect(rows(script, 'Transactions')).toHaveLength(8);
  expect(rows(script, 'Settings')[0]).toMatchObject({ 'Your name': 'Sai' });
  expect(rows(script, 'Transactions').find((r) => r.Type === 'Transfer' && r.Accounts === 'Checking → Visa')).toMatchObject({ Amount: 200 });
  expect(script.ss.getSheets().flatMap((s) => s.formulas)).toEqual([]);

  // A new expense reaches the sheet by itself about 12 seconds later.
  await page.goto('/#/');
  await entry(page, { mode: 'Expense', amount: '12.30', account: 'Checking', category: 'Dining out', submit: 'Add expense' });
  await expect.poll(() => rows(script, 'Transactions').length, { timeout: 40_000 }).toBe(9);
  expect(rows(script, 'Transactions').find((r) => r.Amount === 12.3)).toMatchObject({ Categories: 'Dining out', Accounts: 'Checking' });

  // Daily encrypted backups.
  await page.goto('/#/backup');
  await page.getByLabel('Backup password (at least 10 characters)').fill('a long backup password');
  await page.getByLabel('Repeat backup password').fill('a long backup password');
  await page.getByLabel(/I’ve saved this password/).check();
  await page.getByRole('button', { name: 'Turn on daily backups' }).click();
  await expect(page.getByText('Backup saved to Google Drive')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Backup completed').first()).toBeVisible();
  const files = script.drive.live(/^PocketLedger_/).map((f) => f.name);
  expect(files.filter((n) => /^PocketLedger_\d{4}-\d{2}-\d{2}\.json$/.test(n))).toHaveLength(1);
  expect(files).toContain('PocketLedger_latest.json');
  expect(script.drive.live(/^PocketLedger_latest/)[0]!.content).not.toContain('Checking');
  await page.getByRole('button', { name: 'Show backups' }).click();
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(1);
});

test('a second device loads the sheet; a record changed on both asks which to keep', async ({ browser }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  const ctxA = await browser.newContext(), ctxB = await browser.newContext();
  await google(ctxA, script);
  await google(ctxB, script);
  const a = await ctxA.newPage(), b = await ctxB.newPage();

  await setUpLedger(a);
  await connect(a);
  await expect(a.getByText('Connected. Your records are now in the sheet.')).toBeVisible();

  // A brand-new device takes everything from the sheet, with identical totals.
  await b.goto('/');
  await b.getByRole('link', { name: /connect your Google Sheet/ }).click();
  await b.getByLabel('Web app URL').fill(SCRIPT_URL);
  await b.getByLabel('Secret', { exact: true }).fill(SECRET);
  await b.getByLabel('Name for this device').fill('Laptop');
  await b.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(b.getByText('Connected. Your data was loaded from the sheet.')).toBeVisible();
  const totals = { cash: '$3,214.60', owed: '$50.00', worth: '$3,164.60', income: '$2,000.00', spending: '$135.40', flow: '+$1,864.60', rate: '93%' };
  await expectHome(b, totals);

  // Both devices change the same purchase before syncing.
  for (const [p, amount] of [[a, '60'], [b, '70']] as const) {
    await p.goto('/#/transactions');
    await p.getByRole('button', { name: /Groceries.*Visa.*50\.00/ }).click();
    await p.getByRole('button', { name: 'Edit' }).click();
    await p.getByLabel('Amount', { exact: true }).fill(amount);
    await p.getByRole('button', { name: 'Save changes' }).click();
    await closed(p);
  }
  for (const p of [a, b]) {
    await p.goto('/#/backup');
    await p.getByRole('button', { name: 'Sync now' }).click();
  }
  await expect(b.getByRole('heading', { name: 'Choose between versions (1)' })).toBeVisible();
  await expect(b.getByText(/70\.00 USD/)).toBeVisible();
  await expect(b.getByText(/60\.00 USD/)).toBeVisible();
  await b.getByRole('button', { name: 'Keep this device’s' }).click();
  await expect(b.getByText('Kept this device’s version')).toBeVisible();
  await a.getByRole('button', { name: 'Sync now' }).click();
  await expect(a.getByText('Synced', { exact: true }).first()).toBeVisible();
  const same = { ...totals, cash: '$3,214.60', owed: '$70.00', worth: '$3,144.60', spending: '$155.40', flow: '+$1,844.60', rate: '92%' };
  await expectHome(a, same);
  await expectHome(b, same);
  await ctxA.close();
  await ctxB.close();
});

test('says exactly what is wrong: a different secret, or another script’s URL', async ({ page }) => {
  const script = loadAppsScriptFrom(CODE, SECRET);
  await google(page, script);
  // Work Clock's script answers {"ok":true} and "Wrong secret", like any other script of yours.
  const WORK_CLOCK = 'https://script.google.com/macros/s/AKfycbx_WORKCLOCK_123/exec';
  await page.route(WORK_CLOCK, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: route.request().method() === 'GET' ? '{"ok":true}' : '{"ok":false,"error":"Wrong secret"}' }));
  await page.goto('/#/backup');

  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(`E${SECRET.slice(1)}`); // capital first letter
  await page.getByRole('button', { name: 'Show secret' }).click();
  await expect(page.getByLabel('Secret', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'its secret is different' })).toBeVisible();
  await expect(page.getByRole('alert').getByText(/Version: New version/)).toBeVisible();

  await page.getByLabel('Web app URL').fill(WORK_CLOCK);
  await page.getByLabel('Secret', { exact: true }).fill(SECRET);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'different Apps Script' })).toBeVisible();

  // Spaces pasted around the right secret don't matter.
  await page.getByLabel('Web app URL').fill(SCRIPT_URL);
  await page.getByLabel('Secret', { exact: true }).fill(`  ${SECRET} `);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected\./)).toBeVisible();
});
