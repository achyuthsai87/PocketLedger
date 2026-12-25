import Papa from 'papaparse';
import type { SqlJsStatic } from 'sql.js';
import { fields, norm } from './fields';

export type Row = Record<string, string>;
export type Tables = Map<string, Row[]>;
export const maxFile = 16 * 1024 * 1024;
const limit = 25000;

const isDate = (c: string) => fields.date.includes(norm(c));
const isAmount = (c: string) => [...fields.amount, ...fields.debit, ...fields.credit].includes(norm(c));

/** `notes` collects everything in the file that is left out, so it can be shown. */
function collector(notes: string[]) {
  const tables: Tables = new Map();
  const tooBig = new Set<string>();
  const binary = new Set<string>();
  function add(table: string, columns: string[], values: unknown[]) {
    if (tooBig.has(table)) return;
    const list = tables.get(table) ?? [];
    if (list.length >= limit) {
      // Another table's size mustn't block the transactions, but never cut transactions short.
      if (/transaction|expense|income|record/i.test(table) || (columns.some(isDate) && columns.some(isAmount)))
        throw Error('Split the export into files of at most 25,000 rows.');
      tooBig.add(table);
      tables.delete(table);
      notes.push(`${table} (more than 25,000 rows)`);
      return;
    }
    if (columns.length > 150) throw Error('Too many columns. Export only the needed transaction fields.');
    if (!columns.length || columns.length !== values.length || columns.some(c => !c.trim()) || new Set(columns).size !== columns.length)
      throw Error(`Missing or duplicate columns in ${table}, record ${list.length + 1}.`);
    list.push(Object.fromEntries(columns.map((key, i) => {
      const v = values[i];
      if (v instanceof Uint8Array) {
        if (!binary.has(table + '.' + key)) notes.push(`${table}.${key} (images or other binary data)`);
        binary.add(table + '.' + key);
        return [key, ''];
      }
      if (v != null && !['string','number','bigint','boolean'].includes(typeof v)) throw Error(`Unsupported nested value in ${table}.${key}.`);
      if (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER)) throw Error('Number outside safe range.');
      return [key, v == null ? '' : String(v)];
    })));
    tables.set(table, list);
  }
  return { tables, add };
}

/** Text in the encodings other apps really write; null when it isn't text at all. */
export function decodeText(bytes: Uint8Array, notes: string[] = []): string {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw Error('This is an old Excel (.xls) file. Open it in Excel, Numbers or Google Sheets and save it as .xlsx or CSV.');
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch {
      text = new TextDecoder('windows-1252').decode(bytes);
      notes.push('The file isn’t UTF-8, so it was read as Western European text. Check accented letters');
    }
  }
  // eslint-disable-next-line no-control-regex
  if (/[\0-\x08]/.test(text)) throw Error('This file is encrypted or isn’t a kind this can read. Use an unencrypted SQLite, SQL, CSV or JSON export.');
  return text;
}

// Read literal tuples only. No part of a SQL dump is sent to a database engine.
export function parseDump(text: string, notes: string[] = []) {
  const { tables, add } = collector(notes);
  const schema = new Map<string, string[]>();
  const token = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[a-z_$][\w$]*|[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?|[(),;=<>!*+/%|.&~-]/iy;
  let pos = 0;
  const fail = (): never => { throw Error(`Unsupported or incomplete SQL near character ${pos + 1}. Use literal INSERT statements or CSV.`); };
  function next(): string {
    while (pos < text.length) {
      token.lastIndex = pos;
      const t = token.exec(text)?.[0] ?? fail();
      pos = token.lastIndex;
      if (!/^\s|^--|^\/\*/.test(t)) return t;
    }
    return '';
  }
  let current = next();
  function take() {
    const t = current || fail();
    current = next();
    return t;
  }
  function accept(t: string) {
    if (current.toUpperCase() !== t) return false;
    take();
    return true;
  }
  function need(t: string) { if (!accept(t)) fail(); }
  function name() {
    const t = take();
    if (/^[a-z_$]/i.test(t)) return t;
    if (/^["`[]/.test(t)) return t.slice(1,-1).replaceAll('""','"');
    return fail();
  }
  function skipStatement() { while (current && current !== ';') take(); }
  while (current) {
    if (accept(';')) continue;
    if (accept('BEGIN') || accept('COMMIT') || accept('END')) {
      accept('TRANSACTION');
    } else if (accept('PRAGMA')) {
      skipStatement();
    } else if (accept('DELETE')) {
      // sqlite resets its own counter this way in every dump that has one.
      need('FROM'); if (name().toLowerCase() !== 'sqlite_sequence' || current !== ';') fail();
    } else if (accept('CREATE')) {
      if (accept('UNIQUE') || current.toUpperCase() === 'INDEX') { need('INDEX'); skipStatement(); continue; }
      need('TABLE');
      if (accept('IF')) { need('NOT'); need('EXISTS'); }
      const table = name().toLowerCase();
      need('(');
      const cols: string[] = [];
      do {
        const key = name();
        if (!/^(PRIMARY|FOREIGN|CONSTRAINT|UNIQUE|CHECK)$/i.test(key)) cols.push(key);
        let depth = 0;
        while (depth || ![')',','].includes(current)) {
          const t = take();
          if (t === '(') depth++;
          if (t === ')') depth--;
          if (t === ';') fail();
        }
      } while (accept(','));
      need(')');
      skipStatement();
      schema.set(table, cols);
    } else {
      need('INSERT'); need('INTO');
      const table = name().toLowerCase();
      if (table === 'sqlite_sequence') { skipStatement(); continue; }
      let cols = schema.get(table);
      if (accept('(')) {
        cols = [name()];
        while (accept(',')) cols.push(name());
        need(')');
      }
      if (!cols) throw Error(`Missing column names for ${table}. Include CREATE TABLE or the INSERT column list.`);
      need('VALUES');
      do {
        need('(');
        const values: unknown[] = [];
        do {
          const v = take();
          if (/^x$/i.test(v) && current.startsWith("'")) { take(); values.push(new Uint8Array()); }
          else if (/^null$/i.test(v)) values.push('');
          else if (v.startsWith("'") && !v.includes('\\')) values.push(v.slice(1,-1).replaceAll("''","'"));
          else if (/^[-+]?\d/.test(v)) values.push(v);
          else fail();
        } while (accept(','));
        need(')');
        add(table, cols, values);
      } while (accept(','));
    }
    if (current) need(';');
  }
  return tables;
}

/** Nested objects become "account.name" columns; lists stay as text so they can be shown as unused. */
function flatten(record: object, prefix = ''): [string, unknown][] {
  return Object.entries(record).flatMap(([key, v]): [string, unknown][] =>
    v && typeof v === 'object' && !Array.isArray(v) ? flatten(v, prefix + key + '.') : [[prefix + key, Array.isArray(v) ? (v.length ? JSON.stringify(v) : '') : v]]);
}

function parseJSON(text: string, notes: string[]) {
  const { tables, add } = collector(notes);
  const root = JSON.parse(text, (_key, value, context?: { source?: string }) => {
    // Preserve numeric literals on engines with JSON.parse source support.
    if (typeof value === 'number' && context?.source && !/e/i.test(context.source)) return context.source;
    return value;
  }) as unknown;
  const visit = (value: unknown, name: string, path: string) => {
    if (Array.isArray(value)) {
      if (!value.length) return;
      if (value.every(v => v === null || typeof v !== 'object')) { notes.push(`${path} (${value.length} plain values)`); return; }
      const table = tables.has(name) ? path : name;
      for (const row of value as unknown[]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error(`Invalid record in ${path}.`);
        const cells = flatten(row);
        add(table, cells.map(c => c[0]), cells.map(c => c[1]));
      }
    } else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) visit(v, key, path ? path + '.' + key : key);
    } else if (value !== null && value !== '') notes.push(path || 'a single value');
  };
  if (root && typeof root === 'object' && 'format' in root && String(root.format).startsWith('pocketledger'))
    throw Error('This is a PocketLedger backup. Use the backup file card on this page to restore it.');
  visit(root, 'transactions', Array.isArray(root) ? 'transactions' : '');
  return tables;
}

function parseCSV(input: string, notes: string[]) {
  const sep = /^\uFEFF?sep=(.)\r?\n/i.exec(input);
  const text = sep ? input.slice(sep[0].length) : input;
  const { data, errors } = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy', delimiter: sep?.[1] ?? '', preview: limit + 32 });
  const error = errors.find(e => e.code !== 'UndetectableDelimiter');
  if (error) throw Error(`The CSV is damaged near row ${(error.row ?? 0) + 1}: ${error.message}`);
  return tabulate([{ name: '', rows: data }], notes);
}

const isHeading = (r: string[]) => r.some(isDate) && r.some(isAmount);
/** Rows of text cells, from a CSV or the sheets of a workbook, as named tables. */
export function tabulate(sheets: { name: string; rows: string[][] }[], notes: string[]) {
  const { tables, add } = collector(notes);
  const main = sheets.find(s => s.rows.slice(0, 30).some(isHeading)) ?? sheets[0]!;
  for (const s of sheets) {
    if (s === main) addRows('transactions', s.rows, notes, add, !!s.name);
    else notes.push(`Sheet “${s.name}” (${s.rows.length} rows)`);
  }
  return tables;
}

function addRows(table: string, all: string[][], notes: string[], add: (table: string, columns: string[], values: unknown[]) => void, pad = false) {
  let data = all;
  // 1Money ends with a short table of account balances.
  const tail = data.findIndex((_, i) => i > 0 && data[0]!.length >= 8 && all.slice(i).every(x => x.length <= 3));
  if (tail > 0) {
    const rest = data.slice(tail).filter(r => r.length === 3);
    if (rest.length > 1 && !/\d/.test(rest[0]![1]!) && rest.slice(1).every(r => /\d/.test(r[1]!) && /^\s*[a-z]{3}\s*$/i.test(r[2]!))) {
      for (const r of rest.slice(1)) add('balances', ['name','balance','currency'], r);
      data = data.slice(0, tail);
    }
  }
  // Bank exports often start with a few lines about the account.
  const at = Math.max(0, data.slice(0, 30).findIndex(isHeading));
  if (at) notes.push(`${at} line${at > 1 ? 's' : ''} above the column headings`);
  const raw = data[at] ?? [];
  const body = data.slice(at + 1);
  const keep = raw.map((c, i) => !!c.trim() || body.some(r => r[i]?.trim()));
  const seen = new Map<string, number>();
  const cols = raw.map((c, i) => {
    const name = c.trim() || `Column ${i + 1}`;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n > 1 ? `${name} (${n})` : name;
  });
  body.forEach((row, i) => {
    const cells = row.slice();
    while (cells.length > cols.length && !cells.at(-1)!.trim()) cells.pop();
    // A spreadsheet stores no empty cells at the end of a row; in a CSV a short row means damage.
    while (pad && cells.length < cols.length) cells.push('');
    if (cells.length !== cols.length) throw Error(`Record ${i + 1} has ${cells.length} columns; the headings have ${cols.length}. The file may be cut short or have an unquoted comma.`);
    add(table, cols.filter((_, c) => keep[c]), cells.filter((_, c) => keep[c]));
  });
}

export function parseText(text: string, filename: string, notes: string[] = []) {
  const clean = text.replace(/^\uFEFF/, '');
  // Trust what the file contains over its name: phones often rename exports.
  if (/^\s*[[{]/.test(clean) && !/\.(sql|csv)$/i.test(filename)) return parseJSON(clean, notes);
  if (/\.sql$/i.test(filename) || /^\s*(--|\/\*|PRAGMA\s|BEGIN\b|CREATE\s+TABLE\s|INSERT\s+INTO\s)/i.test(clean)) return parseDump(clean, notes);
  if (/\.json$/i.test(filename)) return parseJSON(clean, notes);
  return parseCSV(clean, notes);
}

export function readSQLite(SQL: SqlJsStatic, bytes: Uint8Array, notes: string[] = []) {
  const { tables, add } = collector(notes);
  // In this mode an app keeps its newest changes in a second file that an export can miss.
  if (bytes[18] === 2) notes.push('This app may keep its newest transactions in a separate “-wal” file. Check that the latest ones are here');
  const db = new SQL.Database(bytes);
  try {
    db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if (db.exec('PRAGMA quick_check')[0]?.values[0]?.[0] !== 'ok') throw Error('The SQLite file is damaged.');
    const list = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'")[0];
    for (const [name] of list?.values ?? []) {
      const table = String(name);
      let stmt;
      try { stmt = db.prepare('SELECT * FROM "' + table.replaceAll('"','""') + '"'); }
      catch (e) {
        // Search indexes that need an extension hold no records of their own.
        if (!/no such module/.test(String(e))) throw e;
        notes.push(`${table} (search index)`);
        continue;
      }
      try {
        const columns = stmt.getColumnNames();
        // Whole numbers arrive as bigint, so long IDs can't be rounded into each other.
        while (stmt.step()) add(table, columns, (stmt.get as (params: null, config: object) => unknown[]).call(stmt, null, { useBigInt: true }));
      } finally { stmt.free(); }
    }
    return tables;
  } finally { db.close(); }
}
