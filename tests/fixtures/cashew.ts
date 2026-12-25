import type { SqlJsStatic, SqlValue } from 'sql.js';

/** An invented Cashew data file with the same tables and columns the app creates (schema 46). */
const SCHEMA = `
CREATE TABLE "wallets" ("wallet_pk" TEXT NOT NULL, "name" TEXT NOT NULL, "colour" TEXT NULL, "icon_name" TEXT NULL, "date_created" INTEGER NOT NULL, "date_time_modified" INTEGER NULL, "order" INTEGER NOT NULL, "currency" TEXT NULL, "currency_format" TEXT NULL, "decimals" INTEGER NOT NULL DEFAULT 2, "home_page_widget_display" TEXT NULL, PRIMARY KEY ("wallet_pk"));
CREATE TABLE "categories" ("category_pk" TEXT NOT NULL, "name" TEXT NOT NULL, "colour" TEXT NULL, "icon_name" TEXT NULL, "emoji_icon_name" TEXT NULL, "date_created" INTEGER NOT NULL, "date_time_modified" INTEGER NULL, "order" INTEGER NOT NULL, "income" INTEGER NOT NULL DEFAULT 0, "method_added" INTEGER NULL, "main_category_pk" TEXT NULL, PRIMARY KEY ("category_pk"));
CREATE TABLE "objectives" ("objective_pk" TEXT NOT NULL, "type" INTEGER NOT NULL DEFAULT 0, "name" TEXT NOT NULL, "amount" REAL NOT NULL, "order" INTEGER NOT NULL, "date_created" INTEGER NOT NULL, "income" INTEGER NOT NULL DEFAULT 0, "wallet_fk" TEXT NOT NULL DEFAULT '0', PRIMARY KEY ("objective_pk"));
CREATE TABLE "transactions" ("transaction_pk" TEXT NOT NULL, "paired_transaction_fk" TEXT NULL, "name" TEXT NOT NULL, "amount" REAL NOT NULL, "note" TEXT NOT NULL, "category_fk" TEXT NOT NULL, "sub_category_fk" TEXT NULL, "wallet_fk" TEXT NOT NULL DEFAULT '0', "date_created" INTEGER NOT NULL, "date_time_modified" INTEGER NULL, "original_date_due" INTEGER NULL, "income" INTEGER NOT NULL DEFAULT 0, "period_length" INTEGER NULL, "reoccurrence" INTEGER NULL, "end_date" INTEGER NULL, "upcoming_transaction_notification" INTEGER NULL DEFAULT 1, "type" INTEGER NULL, "paid" INTEGER NOT NULL DEFAULT 0, "created_another_future_transaction" INTEGER NULL DEFAULT 0, "skip_paid" INTEGER NOT NULL DEFAULT 0, "method_added" INTEGER NULL, "transaction_owner_email" TEXT NULL, "transaction_original_owner_email" TEXT NULL, "shared_key" TEXT NULL, "shared_old_key" TEXT NULL, "shared_status" INTEGER NULL, "shared_date_updated" INTEGER NULL, "shared_reference_budget_pk" TEXT NULL, "objective_fk" TEXT NULL, "objective_loan_fk" TEXT NULL, "budget_fks_exclude" TEXT NULL, PRIMARY KEY ("transaction_pk"));
CREATE TABLE "app_settings" ("settings_pk" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, "settings_j_s_o_n" TEXT NOT NULL, "date_updated" INTEGER NOT NULL);
INSERT INTO app_settings VALUES (1,'{"theme":"system"}',1766000000);
INSERT INTO wallets(wallet_pk,name,date_created,"order",currency) VALUES ('0','Bank',1766000000,0,'usd'),('w-cash','Cash',1766000000,1,'usd'),('w-eur','Euro',1766000000,2,'eur'),('w-btc','Coins',1766000000,3,'btc');
INSERT INTO categories(category_pk,name,date_created,"order",income,main_category_pk) VALUES ('0','Balance Correction',1766000000,9,0,NULL),('1','Dining',1766000000,1,0,NULL),('2','Salary',1766000000,2,1,NULL),('1a','Coffee',1766000000,3,0,'1'),('5','Unused',1766000000,4,0,NULL);
INSERT INTO objectives(objective_pk,type,name,amount,"order",date_created) VALUES ('g1',0,'Holiday',500,0,1766000000),('l1',1,'Car loan',900,1,1766000000);`;

/** Seconds since 1970 for a local time in December 2026. */
export const at = (day: number, hour = 12, minute = 0, second = 0) => new Date(2026,11,day,hour,minute,second).getTime() / 1000;
export type CashewRow = Record<string,SqlValue>;
let n = 0;
export const tx = (amount: number, extra: CashewRow = {}): CashewRow => ({
  transaction_pk: 'tx-' + ++n, name: '', note: '', category_fk: '1', wallet_fk: '0', date_created: at(1), paid: 1, amount, income: amount > 0 ? 1 : 0, ...extra,
});
export function cashewFile(SQL: SqlJsStatic, rows: CashewRow[]) {
  const db = new SQL.Database();
  db.exec(SCHEMA);
  for (const r of rows) db.run(`INSERT INTO transactions(${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`,Object.values(r));
  const sums = db.exec('SELECT w.name, COALESCE(SUM(t.amount),0) FROM wallets w LEFT JOIN transactions t ON t.wallet_fk = w.wallet_pk AND t.paid = 1 GROUP BY w.wallet_pk')[0]!.values;
  const bytes = db.export();
  db.close();
  /** What Cashew shows for each account: the sum of its paid transactions. */
  return { bytes, shown: Object.fromEntries(sums.map(([name,sum]) => [String(name),Number(sum)])) };
}
/** A transfer as Cashew saves it: two balance corrections in one minute, the outgoing one linked to the incoming one. */
export function transfer(from: string, to: string, out: number, into: number, day: number, linked = true): CashewRow[] {
  const note = `Transferred Balance\n${from} → ${to}`;
  const b = tx(into,{ wallet_fk: to, category_fk: '0', name: 'Transfer In', note, date_created: at(day,9,30,31) });
  return [b,tx(-out,{ wallet_fk: from, category_fk: '0', name: 'Transfer Out', note, date_created: at(day,9,30,30), paired_transaction_fk: linked ? b.transaction_pk! : null })];
}
export const sample = () => [
  tx(1000,{ category_fk: '0', name: 'Starting balance' }),
  tx(2500.5,{ category_fk: '2', name: 'December pay', date_created: at(2) }),
  tx(-4.75,{ sub_category_fk: '1a', name: 'Latte', note: 'with Sam', date_created: at(3,23,59), objective_fk: 'g1' }),
  ...transfer('0','w-cash',200,200,4),
  ...transfer('0','w-eur',110,93.21739130434783,5),
  tx(-50,{ name: 'Lent to Sam', type: 3, date_created: at(6) }),
  tx(-20,{ name: 'Repaid', type: 3, paid: 0, date_created: at(6) }),
  tx(-15,{ name: 'Next month', type: 1, paid: 0, date_created: at(28) }),
  tx(-100,{ name: 'Instalment', objective_loan_fk: 'l1', date_created: at(7) }),
];
