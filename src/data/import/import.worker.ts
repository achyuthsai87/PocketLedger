import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { maxFile, parseText, readSQLite, type Tables } from './files';
import { columns, planImport, type Options } from './plan';

let tables: Tables | undefined;
self.onmessage = async ({ data }: MessageEvent<{ file?: File; options?: Options }>) => {
  try {
    if (data.file) {
      const file = data.file;
      if (file.size > maxFile) throw Error('Choose a file up to 16 MiB.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoder = new TextDecoder('utf-8', { fatal: true });
      tables = new TextDecoder().decode(bytes.slice(0,16)) === 'SQLite format 3\0'
        ? readSQLite(await initSqlJs({ locateFile: () => wasm }),bytes)
        : parseText(decoder.decode(bytes),file.name);
      if (!tables.size) throw Error('No records found.');
      self.postMessage({ tables: [...tables].map(([name,rows]) => ({ name, count: rows.length, cols: columns(rows), sample: rows[0] })) });
    } else if (data.options && tables) {
      self.postMessage({ plan: planImport(tables,data.options) });
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot read this export.' });
  }
};
