import type { SqlJsStatic } from 'sql.js';
import { recognize } from './apps';
import type { Converted } from './cashew';
import { readExcel } from './excel';
import { decodeText, parseText, readSQLite, tabulate, type Tables } from './files';
import type { Repeat } from './repeats';
import { readOFX, readQIF } from './statements';

export interface Opened { app: string; /** From the file name, for a file that names no account. */ name: string; tables: Tables; notes: string[]; notices: string[]; repeats?: Repeat[] }

/** Read any supported export. What the file contains decides how, not its name. */
export async function openExport(bytes: Uint8Array, filename: string, sql: () => Promise<SqlJsStatic>): Promise<Opened> {
  const notes: string[] = [];
  const name = filename.replace(/\.[^.]*$/,'').replace(/[_\s]+/g,' ').trim().slice(0,40);
  const finish = (app: string, c: Converted): Opened => ({ app, name, tables: c.tables, notes: [...notes,...c.notes], notices: c.notices, repeats: c.repeats });
  let tables: Tables;
  if (new TextDecoder().decode(bytes.slice(0,16)) === 'SQLite format 3\0') tables = readSQLite(await sql(),bytes,notes);
  else if (bytes[0] === 0x50 && bytes[1] === 0x4b) tables = tabulate(await readExcel(bytes),notes);
  else {
    const text = decodeText(bytes,notes).replace(/^\uFEFF/,'');
    const start = text.slice(0,4000);
    if (/<OFX>/i.test(start)) return finish('Bank file (OFX)',readOFX(text));
    if (/^\s*!(type|account|option|clear)\b/i.test(start)) return finish('QIF',readQIF(text));
    if (/^\s*<(!doctype html|html|table)/i.test(start)) throw Error('This is a web page saved as a spreadsheet. Open it in Excel, Numbers or Google Sheets and save it as .xlsx or CSV.');
    tables = parseText(text,filename,notes);
  }
  if (!tables.size) throw Error('No records found.');
  const known = recognize(tables);
  return known ? finish(known.app,known) : { app: '', name, tables, notes, notices: [] };
}
