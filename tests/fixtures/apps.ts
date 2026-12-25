import type { Options } from '@/data/import/plan';

/**
 * Invented records in the exact layout each app writes, taken from the app's own
 * code or from real exports people have published. `balances` is worked out by hand.
 */
export interface Sample { app: string; file: string; text: string; options?: Partial<Options>; balances: Record<string,number>; kinds: string[]; leftOut?: number }
export const samples: Sample[] = [
  { app: 'Money Manager', file: 'CASHBOOK.csv', options: { dateOrder: 'dmy' }, text: `Period;Accounts;Category;Subcategory;Note;EUR;Income/Expense;Tag;Description;Amount;Currency;Accounts
28.02.2026, 21:05:10;Giro;Food;Lunch;Pizza;23,5;Exp.;;;23,5;EUR;23,5
28.02.2026, 09:12:44;Giro;Salary;;;2850,40;Income;;March pay;2850,40;EUR;2850,40
24.02.2026, 10:20:15;Savings;Giro;;;300;Transfer-In;;;300;EUR;300
24.02.2026, 10:20:15;Giro;Savings;;;300;Transfer-Out;;;300;EUR;300
23.02.2026, 19:00:00;Cash;Modified Bal.;;;4,30000000000001;Exp.;;;4,3;EUR;4,3
21.02.2026, 12:12:12;Cash;Modified Bal.;;;152,37;Income Balance;;;152,37;EUR;152,37`,
    balances: { Giro: 252690, Savings: 30000, Cash: 14807 }, kinds: ['expense','income','transfer','adjustment','adjustment'] },
  { app: 'Money Manager', file: 'moneymanager.csv', options: { dateOrder: 'mdy' }, text: `Date,Account,Category,Subcategory,Note,INR,Income/Expense,Note,Amount,Currency,Account
3/2/2026 10:11,Bank,Food,,Brownie,50,Expense,,50,INR,50
3/1/2026 19:50,Bank,Cash,,,500,Transfer-Out,,500,INR,500
3/1/2026 18:56,Bank,Salary,,,9000,Income,,9000,INR,9000`,
    balances: { Bank: 845000, Cash: 50000 }, kinds: ['expense','transfer','income'] },
  { app: 'Wallet by BudgetBakers', file: 'wallet.csv', text: `account;category;currency;amount;ref_currency_amount;type;payment_type;payment_type_local;note;date;gps_latitude;gps_longitude;gps_accuracy_in_meters;warranty_in_month;transfer;payee;labels;envelope_id;custom_category
Bank;Food & Drinks;INR;-350.00;-350.00;Expenses;CASH;Cash;Lunch;2026-01-15 12:30:45;;;;0;false;Cafe;;1003;false
Bank;Income;INR;85000.00;85000.00;Income;CASH;Cash;Pay;2026-01-01 09:15:30;;;;0;false;;;10011;false
Bank;Transfer, withdraw;INR;-2000.00;-2000.00;Expenses;TRANSFER;Transfer;;2026-01-03 10:00:00;;;;0;true;;;20002;false
Cash;Transfer, withdraw;INR;2000.00;2000.00;Income;TRANSFER;Transfer;;2026-01-03 10:00:00;;;;0;true;;;20002;false`,
    balances: { Bank: 8265000, Cash: 200000 }, kinds: ['expense','income','transfer'] },
  { app: 'Spendee', file: 'spendee.csv', text: `Date,Wallet,Type,Category name,Amount,Currency,Note,Labels,Author
2026-03-01T12:30:00+00:00,Cash,Expense,Food & Drink,-12.5,USD,Burger,,Me
2026-03-02T09:00:00+00:00,Cash,Income,Salary,2000,USD,,,Me
2026-03-02T10:00:00+00:00,Dollars,Incoming Transfer,Transfer,108.50,USD,,,Me
2026-03-02T10:00:00+00:00,Bank,Outgoing Transfer,Transfer,-100,EUR,,,Me
2026-03-03T10:00:00+00:00,Cash,Outgoing Transfer,Transfer,-100,USD,,,Me
2026-03-03T10:00:00+00:00,Dollars,Incoming Transfer,Transfer,100,USD,,,Me`,
    balances: { Cash: 188750, Bank: -10000, Dollars: 20850 }, kinds: ['expense','income','transfer','transfer'] },
  { app: 'Monefy', file: 'monefy.csv', options: { dateOrder: 'dmy' }, text: `date,account,category,amount,currency,converted amount,currency,description
06/12/2026,Cash,Bills,-55,USD,-55,USD,power
06/12/2026,Cash,Salary,"1,280.8",USD,"1,280.8",USD,pay
06/12/2026,Cash,To 'Payment card',-200,USD,-200,USD,
06/12/2026,Payment card,From 'Cash',200,USD,200,USD,`,
    balances: { Cash: 102580, 'Payment card': 20000 }, kinds: ['expense','income','transfer'] },
  { app: '1Money', file: '1money.csv', options: { dateOrder: 'mdy' }, text: `"DATE","TYPE","FROM ACCOUNT","TO ACCOUNT / TO CATEGORY","AMOUNT","CURRENCY","AMOUNT 2","CURRENCY 2","TAGS","NOTES"
"12/29/26","Expense","Bank","Rent","933.75","USD","4200","MYR","","Rent"
"12/28/26","Transfer","Bank","Euros","36.05","USD","30","EUR","",""
"12/27/26","Income","Bank","Salary","1200","USD","1200","USD","","Pay"
"",""
"NAME","BALANCE","CURRENCY"
"Bank","330.20","USD"
"Euros","30","EUR"
"",""`,
    balances: { Bank: 33020, Euros: 3000 }, kinds: ['expense','transfer','income','opening'] },
  { app: 'Bluecoins', file: 'bluecoins.csv', text: `Type,Date,Set Time,Title,Amount,Currency,Exchange Rate,Category Group Name,Category,Account,Notes,Labels,Status
New Account,2026-09-01 08:00,08:00,Cash,200.00,EUR,1,,(New Account),Cash,,,None
Expense,2026-10-01 13:20,13:20,"Lunch, team",-42.50,EUR,1,Eating out,Menu,Cash,,,None
Transfer,2026-10-03 10:00,10:00,ATM,-300.00,EUR,1,(Transfer),(Transfer),Bank,,,None
Transfer,2026-10-03 10:00,10:00,ATM,300.00,EUR,1,(Transfer),(Transfer),Cash,,,None`,
    balances: { Cash: 45750, Bank: -30000 }, kinds: ['adjustment','expense','transfer'] },
  { app: 'Ivy Wallet', file: 'ivy.csv', leftOut: 1, text: `Date,Title,Category,Account,Amount,Currency,Type,Transfer Amount,Transfer Currency,To Account,Receive Amount,Receive Currency,Description,Due Date,ID
2026-01-15T14:30:00,Groceries,Food,Cash,25.10,USD,EXPENSE,,,,,,Weekly,,a1
2026-01-16T09:00:00,Salary,Salary,Bank,"2,000.00",USD,INCOME,,,,,,,,a2
2026-01-17T10:00:00,Move,,Bank,0.00,USD,TRANSFER,300.00,USD,Cash,300.00,USD,,,a3
2026-01-18T10:00:00,Trip,,Bank,0.00,USD,TRANSFER,100.00,USD,Euros,92.50,EUR,,,a4
,Rent,Home,Bank,500.00,USD,EXPENSE,,,,,,,2026-02-01T10:00:00,a5`,
    balances: { Cash: 27490, Bank: 160000, Euros: 9250 }, kinds: ['expense','income','transfer','transfer'] },
  { app: 'YNAB', file: 'ynab.csv', options: { dateOrder: 'mdy' }, text: `"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"
"Checking","","01/01/2026","Starting Balance","Inflow: Ready to Assign","Inflow","Ready to Assign","","$0.00","$3,000.00","Reconciled"
"Checking","","01/02/2026","Landlord","Housing: Rent","Housing","Rent","January","$1,500.00","$0.00","Cleared"
"Checking","","01/06/2026","Transfer : Savings","","","","Save","$250.00","$0.00","Uncleared"
"Savings","","01/06/2026","Transfer : Checking","","","","Save","$0.00","$250.00","Uncleared"`,
    balances: { Checking: 125000, Savings: 25000 }, kinds: ['adjustment','expense','transfer'] },
  { app: 'Actual', file: 'actual.csv', leftOut: 1, text: `Account,Date,Payee,Notes,Category_Group,Category,Amount,Split_Amount,Cleared
Checking,2026-01-01,Starting Balance,,Income,Starting Balances,1000,0,Reconciled
Checking,2026-01-02,Shop,(SPLIT INTO 2) ,,,0,-30,Cleared
Checking,2026-01-02,Shop,(SPLIT 1 OF 2) ,Food,Groceries,-20,0,Cleared
Checking,2026-01-02,Shop,(SPLIT 2 OF 2) ,Home,Cleaning,-10,0,Cleared
Checking,2026-01-06,Savings,Move,,,-250,0,Not cleared
Savings,2026-01-06,Checking,Move,,,250,0,Not cleared`,
    balances: { Checking: 72000, Savings: 25000 }, kinds: ['adjustment','expense','expense','transfer'] },
  { app: 'Mint', file: 'mint.csv', options: { dateOrder: 'mdy' }, text: `"Date","Description","Original Description","Amount","Transaction Type","Category","Account Name","Labels","Notes"
"1/15/2026","Grocer","GROCER 1234","78.32","debit","Groceries","Checking","",""
"1/16/2026","Employer","ACME PAYROLL","2500.00","credit","Paycheck","Checking","",""
"1/17/2026","Card payment","PAYMENT","100.00","debit","Credit Card Payment","Checking","",""
"1/17/2026","Card payment","PAYMENT THANKS","100.00","credit","Credit Card Payment","Card","",""`,
    balances: { Checking: 232168, Card: 10000 }, kinds: ['expense','income','transfer'] },
  { app: 'Monarch', file: 'monarch.csv', leftOut: 1, text: `Date,Merchant,Category,Account,Original Statement,Notes,Amount,Tags,Owner,Reviewed,Reviewed At,Reviewed By,Pending,Id
2026-01-02,Grocer,Groceries,Checking,GROCER #12,weekly shop,-10.00,Food,Me,true,,Me,false,1
2026-01-04,Employer,Paychecks,Checking,PAYROLL,,700.00,,Me,false,,,false,2
2026-01-04,Payment,Credit Card Payment,Checking,CC PMT,,-20.00,,Me,false,,,false,4
2026-01-04,Payment,Credit Card Payment,Card,THANK YOU,,20.00,,Me,false,,,false,6
2026-01-04,Later,Groceries,Checking,LATER,,-3.00,,Me,false,,,true,5`,
    balances: { Checking: 67000, Card: 2000 }, kinds: ['expense','income','transfer'] },
  { app: 'Money Lover', file: 'moneylover.csv', options: { dateOrder: 'dmy' }, text: `Id;Date;Category;Amount;Currency;Note;Wallet
1;15/03/2026;Food & Beverage;-8,50;EUR;Coffee;Bank
2;20/03/2026;Salary;1.250,00;EUR;;Bank
3;21/03/2026;Outgoing transfer;-50,00;EUR;;Bank
4;21/03/2026;Incoming transfer;50,00;EUR;;Cash`,
    balances: { Bank: 119150, Cash: 5000 }, kinds: ['expense','income','transfer'] },
  { app: 'AndroMoney', file: 'AndroMoney.csv', text: `"Windows Excel","AndroMoney",20260301
Id,Currency,Amount,Category,Sub-Category,Date,Expense(Transfer Out),Income(Transfer In),Note,Periodic,Project,Payee/Payer,uid,Time
1,TWD,120,Food,Lunch,20260302,Cash,,Noodles,,,Shop,abc,1230
2,TWD,50000,Income,Salary,20260305,,Bank,,,,ACME,abd,900
3,TWD,3000,Transfer,,20260306,Bank,Cash,,,,,abe,1000
4,TWD,10000,SYSTEM,INIT_AMOUNT,20260101,,Bank,,,,,abf,0`,
    balances: { Cash: 288000, Bank: 5700000 }, kinds: ['expense','income','transfer','adjustment'] },
  { app: 'Firefly III', file: 'firefly.csv', text: `user_id,group_id,journal_id,created_at,updated_at,group_title,type,currency_code,amount,foreign_currency_code,foreign_amount,primary_currency_code,pc_amount,pc_foreign_amount,description,date,source_name,source_iban,source_type,destination_name,destination_iban,destination_type,reconciled,category,budget,bill,tags,notes
1,1,1,,,,Withdrawal,EUR,-12.50,,,EUR,-12.50,,Lunch,2026-01-02T00:00:00+01:00,Bank,,Asset account,Cafe,,Expense account,,Food,,,,
1,2,2,,,,Deposit,EUR,2000.00,,,EUR,2000.00,,Pay,2026-01-03T00:00:00+01:00,Employer,,Revenue account,Bank,,Asset account,,Salary,,,,
1,3,3,,,,Transfer,EUR,100.00,USD,108.00,EUR,100.00,,Trip,2026-01-04T00:00:00+01:00,Bank,,Asset account,Dollars,,Asset account,,,,,,
1,4,4,,,,Opening balance,EUR,50.00,,,EUR,50.00,,Initial,2026-01-01T00:00:00+01:00,Initial balance for Bank,,Initial balance account,Bank,,Asset account,,,,,,`,
    balances: { Bank: 193750, Dollars: 10800 }, kinds: ['expense','income','transfer','adjustment'] },
  { app: '', file: 'toshl.csv', options: { dateOrder: 'mdy' }, text: `Date,Account,Category,Tags,Expense amount,Income amount,Currency,In main currency,Main currency,Description
03/14/26,Cash,Food,lunch,"1,250.00",0,INR,"1,250.00",INR,Thali
03/31/26,Bank,Salary,,0,"85,000.00",INR,"85,000.00",INR,March`,
    balances: { Cash: -125000, Bank: 8500000 }, kinds: ['expense','income'] },
  { app: 'QIF', file: 'export.qif', options: { dateOrder: 'mdy' }, text: `!Option:AutoSwitch
!Account
NChecking
TBank
^
NSavings
TBank
^
!Clear:AutoSwitch
!Account
NChecking
TBank
^
!Type:Bank
D1/ 1'26
T1,000.00
POpening Balance
L[Checking]
^
D1/ 5'26
T-30.00
PShop
SFood
EMilk
$-20.00
SHome:Cleaning
$-10.00
^
D1/13'26
T-250.00
PMove
L[Savings]
^
!Account
NSavings
TBank
^
!Type:Bank
D1/13'26
T250.00
PMove
L[Checking]
^
!Type:Memorized
KD
T-5.00
^
`, balances: { Checking: 72000, Savings: 25000 }, kinds: ['adjustment','expense','expense','transfer'] },
  { app: 'Bank file (OFX)', file: 'statement.qfx', text: `OFXHEADER:100
DATA:OFXSGML

<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<CURDEF>USD
<BANKACCTFROM>
<BANKID>000000000
<ACCTID>000000001234
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260123120000[-5:EST]
<TRNAMT>-30.00
<FITID>1
<NAME>A&amp;B SHOP
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260124
<TRNAMT>100.5
<FITID>2
<NAME>REFUND
<MEMO>From store
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>570.50
<DTASOF>20260124212851
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`, balances: { 'Checking ••1234': 57050 }, kinds: ['expense','income','opening'] },
];
