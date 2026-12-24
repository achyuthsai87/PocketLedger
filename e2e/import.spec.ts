import { test, expect } from '@playwright/test';
import initSqlJs from 'sql.js';
import { addAccount } from './helpers';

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
