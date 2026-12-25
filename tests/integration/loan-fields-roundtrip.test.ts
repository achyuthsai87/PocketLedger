import { afterEach, expect, it } from 'vitest';
import { createBackup, readBackup, readData, restoreBackup } from '@/data/backup';
import { PocketLedgerDB } from '@/data/db';
import * as repo from '@/data/repo';
import { dataFromRemote, localRecords, type RemoteRecord } from '@/data/syncModel';
import { withLoanPayment } from '@/domain/debt';
import type { DebtProfile } from '@/domain/types';
import { checkLedgerIntegrity } from '@/domain/validation';

const dbs: PocketLedgerDB[] = [];
async function freshDb() {
  const db = new PocketLedgerDB(`loan-fields-${dbs.length}`);
  dbs.push(db);
  await db.open();
  return db;
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete(); });

it('a loan’s payment history and extra principal survive an edit, a backup and sync', async () => {
  const db = await freshDb();
  const debt: DebtProfile = { minimumPaymentMinor: 50_000, paymentFrequency: 'monthly', nextPaymentDate: '2026-01-15' };
  const account = { name: 'Loan', accountType: 'auto_loan' as const, currencyCode: 'USD', openingBalanceMinor: -900_000, openingDate: '2026-01-01' };
  const chk = await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 900_000, openingDate: '2026-01-01' });
  const loan = await repo.createAccount(db, { ...account, debt });
  const paymentAmounts = withLoanPayment(debt, 55_000, '2026-03-15');
  await repo.updateAccount(db, loan, { ...account, debt: { ...debt, minimumPaymentMinor: 55_000, paymentAmounts } });
  const draft = { fromAccountId: chk, toAccountId: loan, amountMinor: 70_000, date: '2026-01-15' };
  const id = await repo.addTransfer(db, draft);
  await repo.updateTransfer(db, id, { ...draft, extraPrincipalMinor: 20_000 });

  const expected = [{ effectiveDate: '2026-01-15', amountMinor: 50_000 }, { effectiveDate: '2026-03-15', amountMinor: 55_000 }];
  const check = await readBackup(JSON.stringify(await createBackup(db, 'test')));
  if (!check.ok) throw new Error('The backup was refused');
  const other = await freshDb();
  await restoreBackup(other, check.backup);
  expect((await other.accounts.get(loan))?.debt?.paymentAmounts).toEqual(expected);
  expect((await other.entries.get(id))?.extraPrincipalMinor).toBe(20_000);

  const local = [...localRecords(await readData(db)).values()];
  const remote = local.map((r) => ({ ...r, del: false, rev: 'r' }) as unknown as RemoteRecord);
  const { data, damaged } = dataFromRemote(remote, null);
  expect(damaged).toEqual([]);
  expect(data.accounts.find((a) => a.id === loan)?.debt?.paymentAmounts).toEqual(expected);
  expect(data.entries.find((e) => e.id === id)?.extraPrincipalMinor).toBe(20_000);

  // Taking the extra part off again clears it, and a damaged value is caught.
  await repo.updateTransfer(db, id, draft);
  expect((await db.entries.get(id))?.extraPrincipalMinor).toBeUndefined();
  await db.entries.update(id, { extraPrincipalMinor: -5 });
  expect(checkLedgerIntegrity(await repo.loadState(db)).join()).toContain('invalid extra principal');
});
