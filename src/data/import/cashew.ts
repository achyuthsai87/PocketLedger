import { currencyExponent, isSupportedCurrency } from '@/domain/money';
import type { Row, Tables } from './files';

/*
 * Cashew writes two exports: a data file named ".sql" that is really its SQLite
 * database, and a CSV. Both are turned into plain tables the importer reads,
 * following how Cashew itself counts money:
 *  - An account's balance is the sum of its paid transactions.
 *  - A transfer is two "balance correction" records in the same minute.
 *  - A lent or borrowed amount counts until it is settled, which marks it unpaid.
 */

/** Cashew's name for its balance correction category, in each language it ships. The CSV has no other mark. */
const CORRECTION = new Set(['bakiye düzeltmesi','balance correction','balanscorrectie','balanse korreksjon','balanskorrigering','corecția echilibrului','corrección de equilibrio',"correction de l'équilibre",'correzione saldo','correção do equilíbrio','egyenleg korrekció','kontostandkorrektur','korekce rovnováhy','korekcia zostatku','koreksi keseimbangan','korekta równowagi','marekebisho ya usawa','pagwawasto ng balanse','pembetulan keseimbangan','saldokorrigering','sửa số dư','tasapainon korjaus','διόρθωση ισορροπίας','корекция на баланса','корекција равнотеже','корекція балансу','коррекция баланса','תיקון מאזן','تصحيح الرصيد','تصحیح تعادل','توازن کی اصلاح','शिल्लक दुरुस्ती','संतुलन सुधार','ভারসাম্য সংশোধন','સિલ્ટલ -સુધારા','இருப்பு திருத்தம்','బ్యాలెన్స్ దిద్దుబాటు','ബാലൻസ് തിരുത്തൽ','การแก้ไขสมดุล','余额校正','残高修正','餘額校正','균형 보정']);
const CSV_COLUMNS = ['account','amount','currency','title','note','date','income','type','category name','subcategory name'];
const CSV_DATE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}):\d{2}\.\d+Z?$/;
const OTHER_TABLES: Record<string,string> = {
  budgets: 'budgets', category_budget_limits: 'category spending limits', objectives: 'goals and long-term loans (their transactions are imported)',
  associated_titles: 'title suggestions', scanner_templates: 'scanner templates', app_settings: 'app settings', delete_logs: 'deletion history',
};

interface Wallet { id: string; name: string; currency: string }
interface Item {
  id: string; pair: string; wallet: Wallet; date: string; minute: string; amount: string; paid: boolean; loan: boolean; settled: boolean;
  /** 'yes' for a balance correction; 'maybe' for a CSV row that only looks like half of a transfer. */
  correction: 'yes' | 'maybe' | 'no';
  category: string; title: string; note: string; goal: string; budget: string;
}
export interface Converted { tables: Tables; notes: string[]; notices: string[] }

/** The amount as Cashew shows it. It stores fractions of a cent, for example after converting a transfer. */
function round(raw: string, places: number): { text: string; exact: boolean } {
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n)) return { text: raw, exact: true };
  const plain = /e/i.test(raw) ? n.toFixed(20) : raw.trim();
  const m = /^([+-]?)(\d*)\.?(\d*)$/.exec(plain);
  if (!m || Math.abs(n) > 1e13) return { text: raw, exact: true };
  let digits = BigInt((m[2] || '0') + m[3]!.slice(0,places).padEnd(places,'0'));
  if (/^[5-9]/.test(m[3]!.slice(places))) digits += 1n;
  const s = digits.toString().padStart(places + 1,'0');
  const text = (m[1] === '-' && digits ? '-' : '') + (places ? s.slice(0,-places) + '.' + s.slice(-places) : s);
  return { text, exact: Math.abs(Number(text) - n) <= 1e-9 * Math.max(1,Math.abs(n)) };
}
const placesOf = (w: Wallet) => isSupportedCurrency(w.currency) ? currencyExponent(w.currency) : 2;
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function convert(wallets: Wallet[], items: Item[], notes: string[], notices: string[]): Converted {
  let rounded = 0;
  const raw = new Map<Wallet,number>();
  const total = new Map<Wallet,bigint>();
  for (const it of items) {
    const r = round(it.amount,placesOf(it.wallet));
    if (it.paid) {
      if (!r.exact) rounded++;
      raw.set(it.wallet,(raw.get(it.wallet) ?? 0) + Number(it.amount));
      if (/^-?[\d.]+$/.test(r.text)) total.set(it.wallet,(total.get(it.wallet) ?? 0n) + BigInt(r.text.replace('.','')));
    }
    it.amount = r.text;
  }

  // Join the two halves of each transfer: by Cashew's own link, or as older versions and the CSV need, by minute.
  const halves = items.filter(it => it.paid && !it.loan && it.correction !== 'no');
  const byId = new Map(halves.filter(it => it.id).map(it => [it.id,it]));
  const byMinute = new Map<string,Item[]>();
  for (const it of halves) byMinute.set(it.minute,[...(byMinute.get(it.minute) ?? []),it]);
  const other = new Map<Item,Item>();
  const negative = (it: Item) => it.amount.startsWith('-');
  const size = (it: Item) => it.amount.replace('-','');
  const fits = (a: Item, b: Item) => a !== b && !other.has(b) && a.wallet !== b.wallet && negative(a) !== negative(b) && Number(a.amount) !== 0 && Number(b.amount) !== 0
    && (a.wallet.currency !== b.wallet.currency || size(a) === size(b));
  const join = (a: Item, b: Item) => { other.set(a,b); other.set(b,a); };
  for (const it of halves) {
    const linked = byId.get(it.pair);
    if (linked && !other.has(it) && fits(it,linked)) join(it,linked);
  }
  for (const it of halves) {
    if (other.has(it) || it.pair) continue;
    const options = byMinute.get(it.minute)!.filter(o => !o.pair && fits(it,o) && it.category === o.category
      && (it.note ? it.note === o.note : it.wallet.currency === o.wallet.currency));
    // More than one different candidate: leave them apart rather than guess. The balances are right either way.
    if (options.length && new Set(options.map(o => o.wallet.id + '|' + o.amount)).size === 1) join(it,options[0]!);
  }

  const rows: Row[] = [];
  let transfers = 0;
  for (const it of items) {
    const pair = other.get(it);
    if (pair && !negative(it)) continue;
    if (pair) transfers++;
    const correction = it.correction === 'yes';
    const row: Row = {
      id: it.id, date: it.date, type: pair ? 'transfer' : correction || it.loan ? 'adjustment' : negative(it) ? 'expense' : 'income',
      amount: pair ? size(it) : it.amount, account_id: it.wallet.id, to_account_id: pair?.wallet.id ?? '', to_amount: pair?.amount ?? '',
      category: pair || correction ? '' : it.category, title: it.title, note: it.note, goal: it.goal, budget: it.budget, pending: it.paid ? '' : 'yes',
    };
    rows.push(row);
  }
  if (!rows.length) throw Error('This Cashew export has no transactions.');

  const active = new Set(items.map(it => it.wallet));
  const accounts: Row[] = [];
  for (const w of wallets) {
    if (!active.has(w) && w.currency && !isSupportedCurrency(w.currency)) { notes.push(`Empty account ${w.name} (its currency, ${w.currency}, isn’t supported here)`); continue; }
    const places = placesOf(w);
    const sum = total.get(w) ?? 0n;
    const digits = (sum < 0n ? -sum : sum).toString().padStart(places + 1,'0');
    const balance = (sum < 0n ? '-' : '') + (places ? digits.slice(0,-places) + '.' + digits.slice(-places) : digits);
    const shown = round(String(raw.get(w) ?? 0),places).text;
    if (Number(shown) !== Number(balance)) notices.push(`${w.name} comes to ${balance}; Cashew may show ${shown}, because it adds up fractions it doesn’t display`);
    accounts.push({ id: w.id, name: w.name, currency: w.currency, balance });
  }
  if (transfers) notices.push(`${plural(transfers,'transfer')} joined from the two records Cashew keeps for each`);
  if (rounded) notices.push(`${plural(rounded,'amount')} had more decimal places than the currency and ${rounded === 1 ? 'was' : 'were'} rounded`);
  const loans = items.filter(it => it.loan && it.paid).length;
  if (loans) notices.push(`${plural(loans,'open loan record')} imported as balance adjustments, so they don’t count as income or spending`);
  const settled = items.filter(it => it.settled).length;
  if (settled) notices.push(`${plural(settled,'settled loan')} left out, because Cashew counts a repaid loan as zero`);
  return { tables: new Map([['transactions',rows],['accounts',accounts]]), notes, notices };
}

function fromDatabase(tables: Tables): Converted {
  const notes: string[] = [];
  const names = new Map((tables.get('categories') ?? []).map(c => [c.category_pk ?? '',c.name ?? '']));
  const objectives = new Map((tables.get('objectives') ?? []).map(o => [o.objective_pk ?? '',o.name ?? '']));
  const budgets = new Map((tables.get('budgets') ?? []).map(b => [b.budget_pk ?? '',b.name ?? '']));
  const wallets = tables.get('wallets')!.map(w => ({ id: w.wallet_pk!, name: w.name?.trim() || 'Cashew account', currency: (w.currency ?? '').toUpperCase() }));
  const byId = new Map(wallets.map(w => [w.id,w]));
  const items: Item[] = [];
  let orphans = 0;
  const usedCategories = new Set<string>();
  for (const t of tables.get('transactions') ?? []) {
    const wallet = byId.get(t.wallet_fk ?? '');
    if (!wallet) { orphans++; continue; }
    // Stored in whole seconds; the day is the one it was on this device.
    const at = new Date(Number(t.date_created) * 1000);
    if (!t.date_created || Number.isNaN(at.getTime())) throw Error(`A Cashew transaction “${(t.name ?? '').slice(0,40)}” has no readable date.`);
    const two = (n: number) => String(n).padStart(2,'0');
    const sub = names.get(t.sub_category_fk ?? '');
    const loan = objectives.get(t.objective_loan_fk ?? '');
    const correction = t.category_fk === '0';
    usedCategories.add(t.category_fk ?? '').add(t.sub_category_fk ?? '');
    items.push({
      id: t.transaction_pk ?? '', pair: t.paired_transaction_fk ?? '', wallet, minute: String(Math.floor(Number(t.date_created) / 60)),
      date: `${String(at.getFullYear()).padStart(4,'0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}`,
      amount: t.amount ?? '', paid: /^(1|true)$/.test(t.paid ?? ''),
      // A transfer into a long-term loan is still a transfer between two accounts.
      loan: ['3','4'].includes(t.type ?? '') || (!correction && !!t.objective_loan_fk),
      settled: ['3','4'].includes(t.type ?? '') && !/^(1|true)$/.test(t.paid ?? ''),
      correction: correction ? 'yes' : 'no', category: names.get(t.category_fk ?? '') ?? '', title: t.name ?? '',
      note: [t.note, sub && 'Subcategory: ' + sub, loan && 'Loan: ' + loan].filter(Boolean).join('\n'),
      goal: objectives.get(t.objective_fk ?? '') ?? '', budget: budgets.get(t.shared_reference_budget_pk ?? '') ?? '',
    });
  }
  if (orphans) notes.push(`${plural(orphans,'transaction')} of deleted accounts, which Cashew doesn’t show either`);
  const unused = [...names.keys()].filter(id => id !== '0' && !usedCategories.has(id)).length;
  if (unused) notes.push(plural(unused,'category','categories') + ' without transactions');
  for (const [name,list] of tables) if (!['transactions','wallets','categories'].includes(name)) notes.push(`${OTHER_TABLES[name] ?? name} (${list.length})`);
  return convert(wallets,items,notes,['Each transaction uses the day it was in this device’s time zone']);
}

function fromCSV(rows: Row[]): Converted {
  const wallets = new Map<string,Wallet>();
  const items = rows.map((r): Item => {
    const cell = (c: string) => r[c]?.trim() ?? '';
    const currency = cell('currency').toUpperCase();
    const key = cell('account').toLowerCase() + '|' + currency;
    let wallet = wallets.get(key);
    if (!wallet) wallets.set(key,wallet = { id: 'wallet-' + (wallets.size + 1), name: cell('account') || 'Cashew account', currency });
    const [,day,minute] = CSV_DATE.exec(cell('date'))!;
    const correction = CORRECTION.has(cell('category name').toLowerCase());
    return {
      id: '', pair: '', wallet, date: day!, minute: day + ' ' + minute, amount: cell('amount'), paid: true, settled: false, loan: /\.(credit|debt)$/.test(cell('type')),
      correction: correction ? 'yes' : /[→←]/.test(cell('note')) ? 'maybe' : 'no', category: cell('category name'), title: cell('title'),
      note: [cell('note'), cell('subcategory name') && 'Subcategory: ' + cell('subcategory name')].filter(Boolean).join('\n'), goal: cell('objective'), budget: cell('budget'),
    };
  });
  return convert([...wallets.values()],items,['unpaid and upcoming transactions, and long-term loan details, which Cashew leaves out of its CSV. Its data file (Export Cashew Data File) has more'],[]);
}

/** Plain tables when this is a Cashew export, else null. */
export function readCashew(tables: Tables): Converted | null {
  const wallet = tables.get('wallets')?.[0];
  if (wallet && 'wallet_pk' in wallet) return fromDatabase(tables);
  const rows = tables.get('transactions');
  if (tables.size !== 1 || !rows?.length || !CSV_COLUMNS.every(c => c in rows[0]!)) return null;
  // Edited in a spreadsheet, dates look different; then the columns are matched by hand like any other file.
  return rows.every(r => CSV_DATE.test(r.date?.trim() ?? '')) ? fromCSV(rows) : null;
}
