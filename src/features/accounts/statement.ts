import { decodeText, maxFile, parseText, tabulate, type Row } from '@/data/import/files';
import { suggest } from '@/data/import/fields';
import { amountReader, dateReader, knownType, type DateOrder } from '@/data/import/values';
import { addDays } from '@/domain/dates';
import type { LedgerState } from '@/domain/types';

export interface Line { date: string; name: string; amount: number }
export interface BookLine extends Line { id: string; pending: boolean }
export interface Source { rows: Row[]; notes: string[]; closing?: number; account?: string }

export async function loadStatement(file: File): Promise<Source> {
  if (file.size > maxFile) throw Error('Choose a file under 16 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const notes: string[] = [];
  if (/\.(ofx|qfx)$/i.test(file.name)) {
    const { readOFX } = await import('@/data/import/statements');
    const source = readOFX(decodeText(bytes));
    const accounts = source.tables.get('accounts') ?? [];
    if (accounts.length !== 1) throw Error('Export one account per file.');
    const account = accounts[0]!;
    return { rows: source.tables.get('transactions') ?? [], notes: source.notes,
      account: account.name, closing: account.balance_minor ? Number(account.balance_minor) : undefined };
  }
  const tables = /\.xlsx$/i.test(file.name)
    ? tabulate(await (await import('@/data/import/excel')).readExcel(bytes),notes)
    : parseText(decodeText(bytes),'statement.csv',notes);
  return { rows: tables.get('transactions') ?? [], notes };
}

export function parseLines(rows: Row[], currency: string, order: DateOrder, reverse: boolean): Line[] {
  const f = suggest(Object.keys(rows[0] ?? {}));
  if (!rows.length || !f.date || !(f.amount || (f.debit && f.credit)))
    throw Error('Include Date and Amount, or Date with Debit and Credit columns.');
  if (f.account && new Set(rows.map(r => r[f.account])).size > 1) throw Error('Export one account per file.');
  const dates = dateReader(rows.map(r => r[f.date]!),order);
  const money = amountReader(rows.flatMap(r => [r[f.amount],r[f.debit],r[f.credit]].filter((s): s is string => !!s)),'auto');
  const read = (raw?: string) => raw ? money.read(raw,currency,false).minor : 0;
  return rows.map((r,i) => {
    if (r[f.currency] && r[f.currency]!.toUpperCase() !== currency) throw Error('Statement and account currencies differ.');
    const debit = read(r[f.debit]), credit = read(r[f.credit]);
    if (debit && credit) throw Error('Both debit and credit on row ' + (i+1));
    let amount = f.amount ? read(r[f.amount]) : Math.abs(credit) - Math.abs(debit);
    if (!amount) throw Error('Missing or zero amount on row ' + (i+1));
    const type = knownType(r[f.type] ?? '');
    if (f.amount && type === 'expense') amount = -Math.abs(amount);
    else if (f.amount && (type === 'income' || type === 'refund')) amount = Math.abs(amount);
    else if (f.amount && reverse) amount *= -1;
    return { date: dates.read(r[f.date]!), name: r[f.merchant] || r[f.description] || r[f.notes] || '', amount };
  }).sort((a,b) => a.date.localeCompare(b.date));
}

export function bookLines(state: LedgerState, id: string): BookLine[] {
  const amounts = new Map<string,number>();
  for (const p of state.postings) if (p.ledgerKind === 'account' && p.ledgerId === id)
    amounts.set(p.entryId,(amounts.get(p.entryId) ?? 0) + p.amountMinor);
  return state.entries.flatMap(e => {
    const amount = amounts.get(e.id);
    if (!amount || e.deletedAt || e.status === 'void' || e.kind === 'opening') return [];
    return [{id:e.id, date:e.date, name:e.merchant || e.payer || e.transactionTitle || e.description || '', amount, pending:e.status === 'pending'}];
  });
}

function merchant(name: string) {
  return name.normalize('NFKC').toLowerCase().replace(/\b(?:sq|tst|pos|upi|debit|purchase|card|com|www)\b/g,' ')
    .replace(/\bamzn\b/g,'amazon').replace(/\b(?:mktp|trip|help|us)\b/g,' ')
    .replace(/\b\d{3,}\b/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

// A match must be unique in both directions, even when the bank repeats a charge.
export function compare(lines: Line[], book: BookLine[], start: string, end: string, confirmed = new Map<Line,string>()) {
  const byId = new Map(book.map(b => [b.id,b]));
  const reserved = new Set<string>();
  const pairs = new Map<Line,BookLine>();
  for (const [line,id] of confirmed) {
    const b = byId.get(id);
    if (b && !b.pending && line.amount === b.amount && !reserved.has(id) &&
      b.date >= addDays(line.date,-3) && b.date <= addDays(line.date,3)) {
      pairs.set(line,b);
      reserved.add(id);
    }
  }
  const days = new Map<string,BookLine[]>();
  for (const b of book) {
    if (!days.has(b.date)) days.set(b.date,[]);
    days.get(b.date)!.push(b);
  }
  const counts = new Map<string,number>();
  let comparisons = 0;
  const candidates = lines.map(line => {
    const pair = pairs.get(line);
    if (pair) {
      counts.set(pair.id,1);
      return {line,choices:[pair],exact:true};
    }
    const key = merchant(line.name);
    const exact: BookLine[] = [], similar: BookLine[] = [];
    for (let d=-3; d<=3; d++) for (const b of days.get(addDays(line.date,d)) ?? []) {
      if (++comparisons > 500000) throw Error('Too many nearby entries. Choose a shorter statement period.');
      if (reserved.has(b.id)) continue;
      if (Math.sign(line.amount) !== Math.sign(b.amount)) continue;
      const other = merchant(b.name);
      const same = key.length >= 3 && key === other;
      if (same && line.amount === b.amount && !b.pending) exact.push(b);
      else if (same || line.amount === b.amount || (key.length >= 4 && other.length >= 4 &&
        (key.startsWith(other+' ') || other.startsWith(key+' ')))) similar.push(b);
    }
    const choices = exact.length ? exact : similar;
    for (const b of choices) counts.set(b.id,(counts.get(b.id) ?? 0)+1);
    return {line, choices, exact: !!exact.length};
  });
  const used = new Set<string>();
  const results = candidates.map(({line, choices, exact}) => {
    const one = choices.length === 1 && counts.get(choices[0]!.id) === 1 ? choices[0] : undefined;
    if (one) used.add(one.id);
    const status = !one ? choices.length ? 'Ambiguous' : 'Only on statement'
      : one.pending ? 'Pending' : exact ? 'Matched' : one.amount !== line.amount ? 'Amount differs' : 'Check merchant';
    return {line, choices, status};
  });
  return {results, remaining:book.filter(b => !used.has(b.id) && b.date >= start && b.date <= end)};
}
