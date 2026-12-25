import { currencyExponent, isSupportedCurrency } from '@/domain/money';
import { build, type AccountInfo, type Rec } from './apps';
import type { Converted } from './cashew';
import { amountReader } from './values';

const entities: Record<string,string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const unescapeXML = (s: string) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec?: string, hex?: string, name?: string) => {
  const code = dec ? Number(dec) : hex ? parseInt(hex,16) : 0;
  return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : all) : entities[name?.toLowerCase() ?? ''] ?? all;
});
const limit = 25000;
const tooMany = () => Error('Split the export into files of at most 25,000 transactions.');

/** Quicken's QIF: one letter per field, "^" after each record. */
export function readQIF(text: string): Converted {
  const recs: Rec[] = [];
  const notes: string[] = [];
  const skipped = new Map<string,number>();
  let section = '';
  let account = '';
  let fields: [string,string][] = [];
  const get = (k: string) => fields.find(f => f[0] === k)?.[1].trim() ?? '';
  function flush() {
    if (!fields.length) return;
    if (section === 'account') { account = get('N') || account; fields = []; return; }
    if (!/^type:(bank|cash|ccard|oth [al])$/.test(section)) { skipped.set(section,(skipped.get(section) ?? 0) + 1); fields = []; return; }
    const total = get('T') || get('U');
    if (!get('D') || !total) throw Error(`QIF record ${recs.length + 1} has no date or amount. The file may be cut short.`);
    // Quicken writes 1/ 5'06 for 5 January 2006.
    const date = get('D').replace(/\s/g,'').replace("'",'/');
    const parts: { category: string; memo: string; amount: string }[] = [];
    for (const [k,v] of fields) {
      if (k === 'S') parts.push({ category: v.trim(), memo: '', amount: '' });
      else if (k === 'E' && parts.length) parts.at(-1)!.memo = v.trim();
      else if (k === '$' && parts.length) parts.at(-1)!.amount = v.trim();
    }
    if (parts.some(p => !p.amount)) throw Error(`QIF record ${recs.length + 1} is split, but a part has no amount.`);
    if (parts.length) {
      const amounts = amountReader([total,...parts.map(p => p.amount)],'auto');
      const sum = parts.reduce((s,p) => s + amounts.read(p.amount,'USD',false).minor,0);
      if (sum !== amounts.read(total,'USD',false).minor) throw Error(`The parts of QIF record ${recs.length + 1} don’t add up to its total.`);
    } else parts.push({ category: get('L'), memo: '', amount: total });
    for (const p of parts) {
      const down = /^[^\d]*-/.test(p.amount);
      const target = /^\[(.+?)\]/.exec(p.category)?.[1];
      const start = !!target && (target.toLowerCase() === account.toLowerCase() || /^opening balance$/i.test(get('P')));
      if (start && !account) account = target;
      recs.push({
        date, stamp: date, account, currency: '', amount: p.amount, type: start ? 'adjustment' : target ? (down ? 'transferout' : 'transferin') : down ? 'expense' : 'income',
        peer: target && !start ? target : undefined, category: target ? '' : p.category, payee: start || target ? '' : get('P'), title: start || target ? get('P') : '',
        note: [get('M'),p.memo !== get('M') && p.memo].filter(Boolean).join('\n'), extra: { number: get('N') },
      });
      if (recs.length > limit) throw tooMany();
    }
    fields = [];
  }
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('!')) {
      flush();
      const head = line.slice(1).trim().toLowerCase();
      if (!/^(option|clear):/.test(head)) section = head.replace(/:\s*/,':');
    } else if (line.startsWith('^')) flush();
    else fields.push([line[0]!,line.slice(1)]);
  }
  if (fields.length) throw Error('The QIF file ends in the middle of a record. It may be cut short.');
  for (const [name,n] of skipped) notes.push(`${name.replace('type:','')} records (${n})`);
  if (!recs.length) throw Error(skipped.size ? 'This QIF file has no bank, cash or card transactions.' : 'No records found.');
  if (recs.some(r => r.account) && recs.some(r => !r.account)) for (const r of recs) r.account ||= 'Imported';
  return build(recs,{ notes });
}

/** OFX and QFX bank downloads, in the older unclosed-tag form and in XML. */
export function readOFX(text: string): Converted {
  const recs: Rec[] = [];
  const accounts: AccountInfo[] = [];
  const notes: string[] = [];
  const notices: string[] = [];
  const value = (block: string, tag: string) => unescapeXML(new RegExp(`<${tag}>([^<\\r\\n]*)`,'i').exec(block)?.[1]?.trim() ?? '');
  const blocks = (s: string, tag: string) => [...s.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`,'gi'))].map(m => m[1]!);
  const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
  if (!/<\/OFX>\s*$/i.test(text)) throw Error('The bank file ends early. Download it again.');
  if (/<INVSTMTRS>/i.test(text)) notes.push('investment account statements');
  const statements = [...blocks(text,'STMTRS').map(b => ({ b, card: false })), ...blocks(text,'CCSTMTRS').map(b => ({ b, card: true }))];
  for (const { b, card } of statements) {
    const currency = value(b,'CURDEF').toUpperCase();
    const number = value(b,'ACCTID');
    const kind = value(b,'ACCTTYPE').toUpperCase();
    const label = card ? 'Card' : kind === 'SAVINGS' || kind === 'MONEYMRKT' ? 'Savings' : kind === 'CREDITLINE' ? 'Credit line' : 'Checking';
    const id = 'statement-' + (number || accounts.length + 1);
    // The full account number never leaves the file; the last four digits are enough to tell accounts apart.
    const name = number.length >= 4 ? `${label} ••${number.slice(-4)}` : label;
    const list = blocks(b,'STMTTRN');
    if (list.length !== count(b,/<STMTTRN>/gi)) throw Error('A transaction in the bank file is incomplete. Download it again.');
    const own: Rec[] = list.map(t => {
      const amount = value(t,'TRNAMT');
      const day = /^(\d{4})(\d{2})(\d{2})/.exec(value(t,'DTPOSTED'));
      if (!day || !amount) throw Error('A transaction in the bank file has no date or amount.');
      const payee = value(t,'NAME') || value(blocks(t,'PAYEE')[0] ?? '','NAME');
      const memo = value(t,'MEMO');
      return {
        date: day.slice(1).join('-'), stamp: day.slice(1).join('-'), account: id, currency, amount, type: /^\s*-/.test(amount) ? 'expense' : 'income',
        payee, note: memo === payee ? '' : memo, id: value(t,'FITID') && id + ':' + value(t,'FITID'), extra: { check_number: value(t,'CHECKNUM') },
      };
    });
    recs.push(...own);
    if (recs.length > limit) throw tooMany();
    const info: AccountInfo = { id, name, currency, type: card ? 'credit_card' : kind === 'CREDITLINE' ? 'other_debt' : label.toLowerCase() };
    const closing = value(blocks(b,'LEDGERBAL')[0] ?? '','BALAMT');
    if (closing && isSupportedCurrency(currency)) {
      const places = currencyExponent(currency);
      const read = (s: string) => {
        const m = /^([+-]?)(\d*)(?:[.,](\d*))?$/.exec(s.replace(/[.,](?=.*[.,])/g,''));
        if (!m || /[1-9]/.test((m[3] ?? '').slice(places))) return NaN;
        return Number(m[1] + (m[2] || '0') + (m[3] ?? '').slice(0,places).padEnd(places,'0'));
      };
      const end = read(closing);
      const sum = own.reduce((s,r) => s + read(r.amount),0);
      if (Number.isSafeInteger(end) && Number.isSafeInteger(sum)) { info.balanceMinor = end; info.openingMinor = end - sum; }
    }
    const before = accounts.find(a => a.id === id);
    if (before) { before.balanceMinor = before.openingMinor = undefined; notices.push(`${name} appears more than once, so its opening balance is zero. Check it`); }
    else accounts.push(info);
  }
  if (!recs.length) throw Error('This bank file has no transactions.');
  if (accounts.some(a => a.openingMinor)) notices.push('Opening balances were worked out from the bank’s closing balances');
  if (accounts.some(a => a.openingMinor == null)) notices.push('Some accounts have no closing balance in the file, so their opening balance is zero');
  return build(recs,{ accounts, notes, notices });
}
