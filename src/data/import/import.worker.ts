import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { maxFile } from './files';
import { openExport, type Opened } from './open';
import { choices, columns, planImport, type Options } from './plan';

let opened: Opened | undefined;
self.onmessage = async ({ data }: MessageEvent<{ file?: File; options?: Options }>) => {
  try {
    if (data.file) {
      const file = data.file;
      if (file.size > maxFile) throw Error('Choose a file up to 16 MiB.');
      opened = await openExport(new Uint8Array(await file.arrayBuffer()),file.name,() => initSqlJs({ locateFile: () => wasm }));
      self.postMessage({ app: opened.app, tables: [...opened.tables].map(([name,rows]) => ({ name, count: rows.length, cols: columns(rows), sample: rows[0], choices: choices(rows) })) });
    } else if (data.options && opened) {
      self.postMessage({ plan: planImport(opened.tables,data.options,opened.notes,opened.notices) });
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot read this export.' });
  }
};
