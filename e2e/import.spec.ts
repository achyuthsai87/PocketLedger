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
  source.run("CREATE TABLE transactions(date TEXT,amount TEXT,account TEXT); INSERT INTO transactions VALUES('2025-02-01','20.15','Wallet')");
  await page.getByLabel('Choose another app’s export').setInputFiles({ name: 'example.db', mimeType:'application/octet-stream', buffer: Buffer.from(source.export()) });
  source.close();
  await page.getByRole('button', { name:'Preview import' }).click({ timeout: 12000 });
  await expect(page.getByText(/Wallet · checking · USD/)).toContainText('20.15');
  await page.getByRole('button', { name:'Import transactions' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('textbox').fill('IMPORT');
  await dialog.getByRole('button', { name:'Import', exact:true }).click();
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
  await page.getByLabel(/What does type “1” mean/).selectOption('expense');
  await page.getByLabel(/What does type “2” mean/).selectOption('income');
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByText(/could be day first or month first/).first()).toBeVisible();
  await page.getByLabel('Date order').selectOption('dmy');
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByText(/3 records read: 2 transactions, 1 left out/)).toBeVisible();
  await expect(page.getByText(/Old bank · checking · USD/)).toContainText('749.50');
  await expect(page.getByText(/not posted\): record 3/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Import transactions' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('textbox').fill('IMPORT');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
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
  await expect(page.getByText('Cashew export recognized.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByText(/^Bank · checking · USD/)).toContainText('795.25');
  await expect(page.getByText(/^Cash · checking · USD/)).toContainText('200.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('an Excel export from Money Manager is opened and recognized', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: /One currency/ }).check();
  await page.getByLabel('Currency', { exact: true }).selectOption('USD');
  await page.getByRole('button', { name: 'Add my first account' }).click();
  await addAccount(page, { type: 'checking', name: 'Checking', amount: '1000' });
  await page.goto('/#/backup?section=restore');
  await page.getByText('Which apps work?').click();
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
  await expect(page.getByText('Money Manager export recognized.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview import' }).click();
  await expect(page.getByText(/^Bank · checking · USD/)).toContainText('750.00');
  await expect(page.getByText(/^Cash · checking · USD/)).toContainText('237.50');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
