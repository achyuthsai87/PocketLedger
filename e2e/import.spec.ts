import { test, expect } from '@playwright/test';
import initSqlJs from 'sql.js';
import { addAccount } from './helpers';
import { cashewFile, transfer, tx } from '../tests/fixtures/cashew';
import { workbook } from '../tests/fixtures/excel';

test('preview and append an SQLite export in the production worker', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  const SQL = await initSqlJs();
  const source = new SQL.Database();
  source.run("CREATE TABLE transactions(date TEXT,amount TEXT,account TEXT); INSERT INTO transactions VALUES('2025-02-01','-20.15','Wallet')");
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: 'example.db', mimeType:'application/octet-stream', buffer: Buffer.from(source.export()) });
  source.close();
  await expect(page.getByRole('listitem').filter({ hasText: 'Wallet' }).first()).toContainText('20.15', { timeout: 12000 });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/Transactions imported/)).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByText('Wallet',{exact:true}).first()).toBeVisible();
  await expect(page.getByText('Checking',{exact:true}).first()).toBeVisible();
});

test('a messy CSV asks about unclear dates, lists what it leaves out and sends nothing anywhere', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  const outside: string[] = [];
  page.context().on('request', r => { if (new URL(r.url()).hostname !== 'localhost' && /^(https?|wss?):/.test(r.url())) outside.push(r.url()); });
  const csv = 'Date,Account,Kind,Money out,Money in,Status\n03/04/2026,Old bank,1,"$1,250.50",,Cleared\n05/04/2026,Old bank,2,,"$2,000.00",Cleared\n06/04/2026,Old bank,1,5.00,,Pending\n';
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(page.getByText('What date is 03/04/2026?')).toBeVisible();
  await page.getByRole('button', { name: 'April 3, 2026' }).click();
  await page.getByLabel('Meaning of 1').selectOption('expense');
  await page.getByLabel('Meaning of 2').selectOption('income');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('2 transactions ready to import')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Old bank' }).first()).toContainText('749.50');
  await expect(page.getByText('1 record left out, such as pending or empty ones.')).toBeVisible();
  await page.getByText('What was changed or left out').click();
  await expect(page.getByText(/not posted\): record 3/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/Transactions imported/)).toBeVisible();
  expect(outside).toEqual([]);
});

test('a Cashew data file is recognized and needs no column matching', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  const { bytes } = cashewFile(await initSqlJs(), [tx(1000, { category_fk: '0' }), tx(-4.75, { name: 'Latte' }), ...transfer('0', 'w-cash', 200, 200, 4)]);
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: 'cashew-2026-12-24.sql', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await expect(page.getByText(/From Cashew\./)).toBeVisible();
  // Nothing to fill in: no table to pick, no columns to match.
  // The only choices offered are what kind of account each one is, already filled in.
  for (const box of await page.locator('[data-import-step=result]').getByRole('combobox').all()) await expect(box).toHaveAccessibleName(/What kind of account is/);
  await expect(page.getByText(/Check the balances against your old app/)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^Bank/ }).first()).toContainText('795.25');
  await expect(page.getByRole('listitem').filter({ hasText: /^Cash/ }).first()).toContainText('200.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('an Excel export from Money Manager is opened and recognized', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  await page.getByText('Which apps and files work?').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const at = { date: Date.UTC(2026, 1, 26, 9) };
  const bytes = await workbook([['Money Manager', [
    ['Date', 'Account', 'Category', 'Subcategory', 'Note', 'USD', 'Income/Expense', 'Description', 'Amount', 'Currency', 'Account'],
    [at, 'Bank', 'Pay', '', '', 1000, 'Income', '', 1000, 'USD', 1000],
    [at, 'Bank', 'Cash', '', '', 250, 'Transfer-Out', '', 250, 'USD', 250],
    [at, 'Cash', 'Bank', '', '', 250, 'Transfer-In', '', 250, 'USD', 250],
    [at, 'Cash', 'Food', '', 'Lunch', 12.5, 'Exp.', '', 12.5, 'USD', 12.5],
  ]]], true);
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: '2026-02.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(bytes) });
  await expect(page.getByText(/From Money Manager\./)).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: /^Bank/ }).first()).toContainText('750.00');
  await expect(page.getByRole('listitem').filter({ hasText: /^Cash/ }).first()).toContainText('237.50');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('importing twice warns, and money in a new currency is shown', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('INR');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'HDFC', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  const file = { name: 'trip.csv', mimeType: 'text/csv', buffer: Buffer.from('date,amount,account,currency\n2026-01-15,-20,HDFC,INR\n2026-01-16,-7.50,Euros,EUR\n') };
  await page.getByLabel('Choose another app’s export').setInputFiles(file);
  await expect(page.getByText('You already have HDFC.')).toBeVisible();
  await page.getByRole('button', { name: 'Add as separate accounts' }).click();
  await expect(page.getByText('2 transactions ready to import')).toBeVisible();
  for (const name of ['HDFC (imported)', 'Euros (imported)']) await page.getByLabel(`What kind of account is ${name}?`).selectOption({ label: 'Bank account' });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/Transactions imported/)).toBeVisible();
  await page.goto('/#/accounts');
  await expect(page.getByText('HDFC (imported)', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Euros (imported)', { exact: true }).first()).toBeVisible();
  await page.goto('/#/backup?section=restore');
  await page.getByLabel('Choose another app’s export').setInputFiles(file);
  await page.getByRole('button', { name: 'Add as separate accounts' }).click();
  await expect(page.getByText(/You already have HDFC \(imported\)/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Choose file' })).toBeVisible();
});

test('account kinds are asked, titles show, and repeating payments reach Plan', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Mine', amount: '10' });
  await page.goto('/#/backup?section=restore');
  const SQL = await initSqlJs();
  const soon = Math.floor(Date.now() / 1000) + 3 * 86400;
  const { bytes } = cashewFile(SQL, [
    tx(1000, { name: 'December pay', category_fk: '2' }),
    tx(-40, { name: 'Chai', wallet_fk: 'w-eur', date_created: soon - 4 * 86400 }),
    tx(-900, { name: 'House Rent', type: 2, paid: 0, reoccurrence: 3, period_length: 1, date_created: soon }),
  ]);
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: 'cashew.sql', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
  await expect(page.getByLabel('What kind of account is Cash?')).toHaveValue('cash');
  await expect(page.getByText(/House Rent · .*900\.00 · every month/)).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByRole('alert').getByText(/below zero/)).toBeVisible();
  await page.getByLabel('What kind of account is Euro?').selectOption({ label: 'Credit card' });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText(/Transactions imported/)).toBeVisible();
  await page.goto('/#/transactions');
  await expect(page.getByText('Chai', { exact: true })).toBeVisible();
  await page.goto('/#/recurring');
  await expect(page.getByText('House Rent').first()).toBeVisible();
});
