import { unescapeXML } from './statements';

/*
 * Reads the cells of an .xlsx workbook: a zip of XML files. Formulas, styles
 * other than dates, and everything else in the workbook are ignored.
 */
const maxUnzipped = 80 * 1024 * 1024;
const broken = () => Error('This Excel file is damaged or isn’t a kind this can read. Open it and save it again as .xlsx or CSV.');

async function unzip(bytes: Uint8Array): Promise<(name: string) => Promise<string | null>> {
  if (typeof DecompressionStream === 'undefined') throw Error('This browser can’t open Excel files. Update it, or export as CSV instead.');
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end,true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  const files = new Map<string,{ method: number; size: number; at: number; flags: number }>();
  let p = view.getUint32(end + 16,true);
  for (let n = view.getUint16(end + 10,true); n > 0; n--) {
    if (p + 46 > bytes.length || view.getUint32(p,true) !== 0x02014b50) throw broken();
    const nameLength = view.getUint16(p + 28,true);
    files.set(new TextDecoder().decode(bytes.subarray(p + 46,p + 46 + nameLength)),
      { flags: view.getUint16(p + 8,true), method: view.getUint16(p + 10,true), size: view.getUint32(p + 20,true), at: view.getUint32(p + 42,true) });
    p += 46 + nameLength + view.getUint16(p + 30,true) + view.getUint16(p + 32,true);
  }
  let budget = maxUnzipped;
  return async name => {
    const f = files.get(name);
    if (!f) return null;
    if (f.flags & 1) throw Error('This Excel file has a password. Save a copy without one.');
    if (f.at + 30 > bytes.length || ![0,8].includes(f.method)) throw broken();
    const from = f.at + 30 + view.getUint16(f.at + 26,true) + view.getUint16(f.at + 28,true);
    const packed = bytes.slice(from,from + f.size);
    if (packed.length !== f.size) throw broken();
    const chunks: Uint8Array[] = [];
    if (f.method === 0) { chunks.push(packed); budget -= packed.length; }
    else {
      const reader = new Response(packed).body!.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          budget -= value.length;
          if (budget < 0) break;
          chunks.push(value);
        }
      } catch { throw broken(); }
    }
    if (budget < 0) throw Error('This Excel file is too large. Export a shorter period or use CSV.');
    const decoder = new TextDecoder();
    return chunks.map(c => decoder.decode(c,{ stream: true })).join('') + decoder.decode();
  };
}

const tag = (name: string) => `(?:\\w+:)?${name}`;
const attribute = (attributes: string, name: string) => unescapeXML(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1] ?? '');
const T = new RegExp(`<${tag('t')}(?:\\s[^>]*)?>([^<]*)</${tag('t')}>`,'g');
const textOf = (xml: string) => [...xml.replace(new RegExp(`<${tag('rPh')}[\\s\\S]*?</${tag('rPh')}>`,'g'),'').matchAll(T)].map(m => unescapeXML(m[1]!)).join('');
function columnOf(ref: string) {
  let n = 0;
  for (const c of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + c.charCodeAt(0) - 64;
  return n - 1;
}
function dateText(serial: number, from1904: boolean) {
  const days = serial + (from1904 ? 1462 : 0);
  // Excel believes 29 February 1900 existed, so its first days are off by one.
  const iso = new Date(Math.round((days - (days < 60 ? 25568 : 25569)) * 86400) * 1000).toISOString();
  return days < 1 ? iso.slice(11,19) : Number.isInteger(serial) ? iso.slice(0,10) : iso.slice(0,10) + ' ' + iso.slice(11,19);
}

export async function readExcel(bytes: Uint8Array): Promise<{ name: string; rows: string[][] }[]> {
  const file = await unzip(bytes);
  const workbook = await file('xl/workbook.xml');
  if (!workbook) throw Error('This zip file isn’t an Excel workbook. Unzip it first (tap it in Files), then choose the file inside.');
  const links = new Map([...(await file('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map(m => [attribute(m[1]!,'Id'),attribute(m[1]!,'Target')]));
  const strings = [...(await file('xl/sharedStrings.xml') ?? '').matchAll(new RegExp(`<${tag('si')}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag('si')}>)`,'g'))].map(m => textOf(m[1] ?? ''));
  const styles = await file('xl/styles.xml') ?? '';
  const formats = new Map([...styles.matchAll(new RegExp(`<${tag('numFmt')}\\s([^>]*)>`,'g'))].map(m => [Number(attribute(m[1]!,'numFmtId')),attribute(m[1]!,'formatCode')]));
  const isDate = (id: number) => {
    const code = formats.get(id);
    if (code == null) return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
    return !/^general$/i.test(code) && /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g,''));
  };
  const cellFormats = new RegExp(`<${tag('cellXfs')}[^>]*>([\\s\\S]*?)</${tag('cellXfs')}>`).exec(styles)?.[1] ?? '';
  const dateStyles = [...cellFormats.matchAll(new RegExp(`<${tag('xf')}\\s([^>]*)>`,'g'))].map(m => isDate(Number(attribute(m[1]!,'numFmtId'))));
  const from1904 = /date1904="(1|true)"/.test(workbook);

  const sheets: { name: string; rows: string[][] }[] = [];
  for (const m of workbook.matchAll(new RegExp(`<${tag('sheet')}\\s([^>]*)>`,'g'))) {
    const target = links.get(attribute(m[1]!,'(?:\\w+:)?id')) ?? '';
    const xml = await file(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    if (xml == null) continue;
    const rows: string[][] = [];
    for (const row of xml.matchAll(new RegExp(`<${tag('row')}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag('row')}>`,'g'))) {
      const cells: string[] = [];
      for (const c of row[1]!.matchAll(new RegExp(`<${tag('c')}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag('c')}>)`,'g'))) {
        const attributes = c[1] ?? '';
        const inner = c[2] ?? '';
        const at = columnOf(attribute(attributes,'r'));
        const type = attribute(attributes,'t');
        const v = unescapeXML(new RegExp(`<${tag('v')}(?:\\s[^>]*)?>([^<]*)</${tag('v')}>`).exec(inner)?.[1] ?? '');
        let text = v;
        if (type === 's') { if (strings[Number(v)] == null) throw broken(); text = strings[Number(v)]!; }
        else if (type === 'inlineStr') text = textOf(inner);
        else if (type === 'e') text = '';
        else if (type === 'b') text = v === '1' ? 'true' : 'false';
        else if (v && (!type || type === 'n')) {
          const n = Number(v);
          if (!Number.isFinite(n)) throw broken();
          text = dateStyles[Number(attribute(attributes,'s') || 0)] ? dateText(n,from1904) : /e/i.test(v) ? n.toFixed(Math.abs(n) < 1 ? 12 : 6).replace(/\.?0+$/,'') : v;
        }
        const index = at >= 0 ? at : cells.length;
        if (index > 500) throw broken();
        while (cells.length < index) cells.push('');
        cells[index] = text;
      }
      if (cells.some(c => c.trim())) rows.push(cells);
      if (rows.length > 25100) throw Error('Split the export into files of at most 25,000 rows.');
    }
    if (rows.length) sheets.push({ name: attribute(m[1]!,'name') || `Sheet ${sheets.length + 1}`, rows });
  }
  if (!sheets.length) throw Error('This Excel file has no data.');
  return sheets;
}
