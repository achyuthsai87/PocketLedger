/** Column headings other apps use, compared after `norm`. */
export const fields = {
  date: ['date','transactiondate','posteddate','postingdate','bookingdate','valuedate','datetime','timestamp','time','completeddate','period','transactiondatetime','fecha','datum','data','tarih','tanggal'],
  amount: ['amount','value','amountminor','transactionamount','sum','total','importe','monto','montant','betrag','valor','kwota','importo','jumlah','tutar'],
  debit: ['debit','debitamount','withdrawal','withdrawals','withdrawalamt','withdrawalamount','moneyout','paidout','outflow','expenseamount','spent','débit','cargo'],
  credit: ['credit','creditamount','deposit','deposits','depositamt','depositamount','moneyin','paidin','inflow','incomeamount','received','crédit','abono'],
  type: ['type','kind','transactiontype','direction','incomeexpense','income/expense','expenseincome','tipo','typ'],
  account: ['account','accounts','accountname','fromaccount','accountid','fromaccountid','wallet','walletname','walletid','sourceaccount','accountfk','walletfk','accountuuid','walletuuid','cuenta','conta','conto','compte','konto'],
  to: ['toaccount','toaccountid','destination','destinationaccount','destinationaccountid','transferaccount','transferaccountid','towallet','towalletid','toaccountfk','towalletfk','toaccountname'],
  toAmount: ['toamount','destinationamount','receivedamount','amountreceived','targetamount'],
  category: ['category','categoryname','categoryid','categoryfk','categoryuuid','categoría','categoria','catégorie','kategorie','kategoria'],
  currency: ['currency','currencycode','moneda','moeda','devise','währung','waluta','valuta'],
  merchant: ['payee','payeename','merchant','merchantname','payer','counterparty','paidto'],
  description: ['description','details','title','narration','name','descripción','descrição','beschreibung','libellé','descrizione','opis'],
  notes: ['notes','note','memo','comment','comments','remarks','nota','notiz','notas'],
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
