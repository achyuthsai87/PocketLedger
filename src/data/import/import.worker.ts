import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { decodeText, maxFile, parseText, readSQLite, type Tables } from './files';
import { choices, columns, planImport, type Options } from './plan';

let tables: Tables | undefined;
let notes: string[] = [];
self.onmessage = async ({ data }: MessageEvent<{ file?: File; options?: Options }>) => {
  try {
    if (data.file) {
      const file = data.file;
      if (file.size > maxFile) throw Error('Choose a file up to 16 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      notes = [];
      tables = new TextDecoder().decode(bytes.slice(0,16)) === 'SQLite format 3\0'
        ? readSQLite(await initSqlJs({ locateFile: () => wasm }),bytes,notes)
        : parseText(decodeText(bytes,notes),file.name,notes);
      if (!tables.size) throw Error('No records found.');
      self.postMessage({ tables: [...tables].map(([name,rows]) => ({ name, count: rows.length, cols: columns(rows), sample: rows[0], choices: choices(rows) })) });
    } else if (data.options && tables) {
      self.postMessage({ plan: planImport(tables,data.options,notes) });
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot read this export.' });
  }
};
