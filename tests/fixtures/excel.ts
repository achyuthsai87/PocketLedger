export type Cell = string | number | { date: number };
const xml = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const letter = (i: number): string => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** A small .xlsx, laid out as Excel writes it: shared strings, numbers, and dates as styled numbers. */
export async function workbook(sheets: [string,Cell[][]][], packed: boolean, only?: Record<string,string>) {
  const strings: string[] = [];
  const cell = (v: Cell, r: number, c: number) => {
    if (v === '') return '';
    const ref = letter(c) + (r + 1);
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    if (typeof v === 'object') return `<c r="${ref}" s="1"><v>${v.date / 86_400_000 + 25569}</v></c>`;
    strings.push(v);
    return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
  };
  const files: Record<string,string> = only ?? {
    ...Object.fromEntries(sheets.map(([,rows],i) => [`xl/worksheets/sheet${i + 1}.xml`,`<worksheet><sheetData>${rows.map((row,r) => `<row r="${r + 1}">${row.map((v,c) => cell(v,r,c)).join('')}</row>`).join('')}</sheetData></worksheet>`])),
    'xl/workbook.xml': `<workbook><sheets>${sheets.map(([name],i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${sheets.map((_,i) => `<Relationship Id="rId${i + 1}" Type="x" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    'xl/styles.xml': '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  };
  if (!only) files['xl/sharedStrings.xml'] = `<sst>${strings.map(s => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`;
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  const u = (n: number, size: number) => new Uint8Array(Array.from({ length: size },(_,i) => (n >>> (8 * i)) & 255));
  const flat = (list: Uint8Array[]) => new Uint8Array(list.flatMap(a => [...a]));
  for (const [name,text] of Object.entries(files)) {
    const raw = new TextEncoder().encode(text);
    const data = packed ? new Uint8Array(await new Response(new Response(raw).body!.pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()) : raw;
    const n = new TextEncoder().encode(name);
    const common = [u(20,2),u(0,2),u(packed ? 8 : 0,2),u(0,4),u(0,4),u(data.length,4),u(raw.length,4),u(n.length,2),u(0,2)];
    parts.push(flat([u(0x04034b50,4),...common,n,data]));
    index.push(flat([u(0x02014b50,4),u(20,2),...common,u(0,2),u(0,2),u(0,2),u(0,4),u(at,4),n]));
    at += parts.at(-1)!.length;
  }
  const directory = flat(index);
  return flat([...parts,directory,u(0x06054b50,4),u(0,4),u(index.length,2),u(index.length,2),u(directory.length,4),u(at,4),u(0,2)]);
}
