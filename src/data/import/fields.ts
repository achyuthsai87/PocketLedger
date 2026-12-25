/** Column headings other apps use, compared after `norm`. */
export const fields = {
  date: ['date','transactiondate','posteddate','postingdate','bookingdate','valuedate','datetime','timestamp','time','completeddate','period','transactiondatetime'],
  amount: ['amount','value','amountminor','transactionamount','sum','total'],
  debit: ['debit','debitamount','withdrawal','withdrawals','withdrawalamt','withdrawalamount','moneyout','paidout','outflow','expenseamount'],
  credit: ['credit','creditamount','deposit','deposits','depositamt','depositamount','moneyin','paidin','inflow','incomeamount'],
  type: ['type','kind','transactiontype','direction','incomeexpense','income/expense','expenseincome'],
  account: ['account','accounts','accountname','fromaccount','accountid','fromaccountid','wallet','walletname','walletid','sourceaccount'],
  to: ['toaccount','toaccountid','destination','destinationaccount','destinationaccountid','transferaccount','transferaccountid','towallet','towalletid'],
  toAmount: ['toamount','destinationamount','receivedamount','amountreceived','targetamount'],
  category: ['category','categoryname','categoryid'],
  currency: ['currency','currencycode'],
  merchant: ['payee','payeename','merchant','merchantname','payer','counterparty','paidto'],
  description: ['description','details','title','narration','name'],
  notes: ['notes','note','memo','comment','comments','remarks'],
  id: ['id','transactionid','uuid'],
};
export type Field = keyof typeof fields;
export type Mapping = Record<Field,string>;
export const norm = (s: string) => s.toLowerCase().replace(/[\s_.-]/g,'');
/** First matching column for each field, never the same column twice; names listed first win. */
export function suggest(cols: string[]) {
  const used = new Set<string>();
  const mapping = Object.fromEntries(Object.entries(fields).map(([key, names]) => {
    const found = names.map(n => cols.find(c => norm(c) === n && !used.has(c))).find(Boolean) ?? '';
    if (found) used.add(found);
    return [key, found];
  })) as Mapping;
  // Money out and money in are a pair; one of them beside an amount column is something else.
  if (mapping.debit && mapping.credit) mapping.amount = '';
  else if (mapping.amount) mapping.debit = mapping.credit = '';
  return mapping;
}
