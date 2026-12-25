import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { readCashew } from './cashew';
import { decodeText, maxFile, parseText, readSQLite, type Tables } from './files';
import { choices, columns, planImport, type Options } from './plan';

let tables: Tables | undefined;
let notes: string[] = [];
let notices: string[] = [];
self.onmessage = async ({ data }: MessageEvent<{ file?: File; options?: Options }>) => {
  try {
    if (data.file) {
      const file = data.file;
      if (file.size > maxFile) throw Error('Choose a file up to 16 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      notes = [];
      notices = [];
      tables = new TextDecoder().decode(bytes.slice(0,16)) === 'SQLite format 3\0'
        ? readSQLite(await initSqlJs({ locateFile: () => wasm }),bytes,notes)
        : parseText(decodeText(bytes,notes),file.name,notes);
      if (!tables.size) throw Error('No records found.');
      const cashew = readCashew(tables);
      if (cashew) {
        tables = cashew.tables;
        notes.push(...cashew.notes);
        notices = cashew.notices;
      }
      self.postMessage({ app: cashew ? 'Cashew' : '', tables: [...tables].map(([name,rows]) => ({ name, count: rows.length, cols: columns(rows), sample: rows[0], choices: choices(rows) })) });
    } else if (data.options && tables) {
      self.postMessage({ plan: planImport(tables,data.options,notes,notices) });
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot read this export.' });
  }
};
