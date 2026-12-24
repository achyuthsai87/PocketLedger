import Papa from 'papaparse';
import type { SqlJsStatic } from 'sql.js';

export type Row = Record<string, string>;
export type Tables = Map<string, Row[]>;
export const maxFile = 16 * 1024 * 1024;
const limit = 25000;

function collector() {
  const tables: Tables = new Map();
  let count = 0;
  function add(table: string, columns: string[], values: unknown[]) {
    if (++count > limit) throw Error('Split the export into files of at most 25,000 rows.');
    if (columns.length > 150) throw Error('Too many columns. Export only the needed transaction fields.');
    if (!columns.length || columns.length !== values.length || columns.some(c => !c.trim()) || new Set(columns).size !== columns.length)
      throw Error(`Missing or duplicate columns in ${table}, record ${count}.`);
    const row = Object.fromEntries(columns.map((key, i) => {
      const v = values[i];
      if (v != null && !['string','number','bigint'].includes(typeof v)) throw Error(`Unsupported nested or binary value in ${table}.${key}.`);
      if (typeof v === 'number' && (!Number.isFinite(v) || Math.abs(v) > Number.MAX_SAFE_INTEGER)) throw Error('Number outside safe range.');
      return [key, v == null ? '' : String(v)];
    }));
    if (!tables.has(table)) tables.set(table, []);
    tables.get(table)!.push(row);
  }
  return { tables, add };
}

// Read literal tuples only. No part of a SQL dump is sent to a database engine.
export function parseDump(text: string) {
  const { tables, add } = collector();
  const schema = new Map<string, string[]>();
  const token = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`[^`]*`|\[[^\]]*\]|[a-z_$][\w$]*|[-+]?\d+(?:\.\d+)?|[(),;=]/iy;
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
  while (current) {
    if (accept(';')) continue;
    if (accept('BEGIN') || accept('COMMIT') || accept('END')) {
      accept('TRANSACTION');
    } else if (accept('PRAGMA')) {
      // Only accept the standard sqlite dump preamble.
      need('FOREIGN_KEYS'); need('='); need('OFF');
    } else if (accept('CREATE')) {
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
      schema.set(table, cols);
    } else {
      need('INSERT'); need('INTO');
      const table = name().toLowerCase();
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
        const values: string[] = [];
        do {
          const v = take();
          if (/^null$/i.test(v)) values.push('');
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

export function parseText(text: string, filename: string) {
  const { tables, add } = collector();
  if (/\.sql$/i.test(filename)) return parseDump(text);
  if (/\.json$/i.test(filename)) {
    const data = JSON.parse(text, (_key, value, context?: { source?: string }) => {
      // Preserve numeric literals on engines with JSON.parse source support.
      if (typeof value === 'number' && context?.source) return context.source;
      return value;
    });
    const lists = Array.isArray(data) ? { transactions: data } : data;
    for (const [key, rows] of Object.entries(lists)) {
      if (!Array.isArray(rows)) throw Error(`Expected a list of records in ${key}.`);
      for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error(`Invalid record in ${key}.`);
        add(key, Object.keys(row), Object.values(row));
      }
    }
  } else {
    if (!/\.csv$/i.test(filename)) throw Error('Expected an unencrypted SQLite database, SQL dump, CSV or JSON.');
    const { data, errors } = Papa.parse<string[]>(text, { skipEmptyLines: true, preview: limit + 2 });
    if (errors.length) throw Error(errors[0]!.message);
    const cols = data.shift() ?? [];
    for (const row of data) add('transactions', cols, row);
  }
  return tables;
}

export function readSQLite(SQL: SqlJsStatic, bytes: Uint8Array) {
  const { tables, add } = collector();
  const db = new SQL.Database(bytes);
  try {
    db.run('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if (db.exec('PRAGMA quick_check')[0]?.values[0]?.[0] !== 'ok') throw Error('The SQLite file is damaged.');
    const list = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'")[0];
    for (const [name] of list?.values ?? []) {
      const table = String(name);
      const stmt = db.prepare('SELECT * FROM "' + table.replaceAll('"','""') + '"');
      try {
        const columns = stmt.getColumnNames();
        while (stmt.step()) add(table, columns, stmt.get());
      } finally { stmt.free(); }
    }
    return tables;
  } finally { db.close(); }
}
