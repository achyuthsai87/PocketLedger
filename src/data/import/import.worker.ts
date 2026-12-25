import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import type { Question } from './ask';
import { prepare, type Answers } from './auto';
import type { Mapping } from './fields';
import { maxFile } from './files';
import { openExport, type Opened } from './open';
import { columns, type Plan } from './plan';

export interface Source { name: string; count: number; columns: { name: string; example: string }[] }
export interface Reply {
  app: string; sources: Source[]; error?: string; question?: Question;
  plan?: Plan; accountName?: string; table?: string; mapping?: Mapping; minor?: boolean;
}

let opened: Opened | undefined;
let sources: Source[] = [];
self.onmessage = async ({ data }: MessageEvent<{ file?: File; answers: Answers }>) => {
  const reply = (r: Partial<Reply>) => self.postMessage({ app: opened?.app ?? '', sources, ...r });
  try {
    if (data.file) {
      if (data.file.size > maxFile) throw Error('Choose a file up to 16 MiB.');
      opened = await openExport(new Uint8Array(await data.file.arrayBuffer()),data.file.name,() => initSqlJs({ locateFile: () => wasm }));
      // A recognized export has nothing to match, so its tables are never offered.
      sources = opened.app ? [] : [...opened.tables].map(([name,rows]) => ({ name, count: rows.length, columns: columns(rows).map(c => ({ name: c, example: rows.find(r => r[c]?.trim())?.[c]?.slice(0,40) ?? '' })) }));
    }
    if (opened) reply(prepare(opened,data.answers));
  } catch (e) {
    reply({ error: e instanceof Error ? e.message : 'This file can’t be read.' });
  }
};
