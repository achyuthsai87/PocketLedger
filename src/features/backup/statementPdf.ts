import type { Statement } from '@/domain/statement';
import { formatMoney, toDecimalString } from '@/domain/money';
import regularUrl from '@/assets/fonts/NotoSans-400Regular.ttf?url';
import boldUrl from '@/assets/fonts/NotoSans-700Bold.ttf?url';

/**
 * Lay a statement out as an A4 PDF. Loaded only when someone exports one, so the PDF library
 * and font never weigh on the app's start. Text is set in Noto Sans (cut to Latin, Greek,
 * Cyrillic, Vietnamese and currency signs, so ₹, ₩, ₽ and ł all print). Scripts outside it
 * (Chinese, Arabic, Devanagari…) and emoji become "?". If the font can't load, the PDF's
 * built-in Helvetica is used and anything outside it becomes "?" or a currency code.
 */

// The ranges the bundled Noto Sans subset covers.
const NOTO = /[\u0020-\u007e\u00a0-\u024f\u0370-\u03ff\u0400-\u04ff\u1e00-\u1eff\u2000-\u206f\u20a0-\u20cf\u2122\u2212]/;
// Characters Helvetica's built-in WinAnsi encoding can draw beyond Latin-1.
const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export type PdfFont = 'noto' | 'helvetica';
const drawable = (ch: string, font: PdfFont) => (font === 'noto' ? NOTO.test(ch) : ch.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.includes(ch));

export function pdfText(s: string, font: PdfFont = 'helvetica'): string {
  return [...s.replace(/[\u202f\u2009\u00a0]/g, ' ').replace(/→/g, '->').replace(/[−]/g, '-')].map((ch) => (drawable(ch, font) ? ch : '?')).join('');
}

export function pdfMoney(minor: number, currency: string, locale: string, font: PdfFont = 'helvetica'): string {
  const plain = formatMoney(minor, currency, locale).replace(/[\u202f\u2009\u00a0]/g, ' ').replace(/−/g, '-');
  if ([...plain].every((ch) => drawable(ch, font))) return plain;
  const coded = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' }).format(Number(toDecimalString(minor, currency)));
  return pdfText(coded, font);
}

/** The font files as bytes. Overridable so tests can read them from disk. */
export type FontLoader = () => Promise<{ regular: ArrayBuffer; bold: ArrayBuffer }>;
const fetchFonts: FontLoader = async () => {
  const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`font ${r.status}`); return r.arrayBuffer(); };
  const [regular, bold] = await Promise.all([get(regularUrl), get(boldUrl)]);
  return { regular, bold };
};
const base64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

export interface StatementLabels {
  owner?: string;
  locale: string;
  periodLabel: string;
  generatedOn: string;
  date: (iso: string) => string;
}

const PLUM: [number, number, number] = [74, 35, 90];
const INK2: [number, number, number] = [110, 104, 120];

export async function statementPdf(st: Statement, l: StatementLabels, loadFonts: FontLoader = fetchFonts): Promise<Uint8Array<ArrayBuffer>> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let font: PdfFont = 'helvetica';
  try {
    const f = await loadFonts();
    doc.addFileToVFS('NotoSans-Regular.ttf', base64(f.regular));
    doc.addFileToVFS('NotoSans-Bold.ttf', base64(f.bold));
    doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
    doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
    font = 'noto';
  } catch {
    // Offline before the font was ever cached, or blocked: Helvetica still makes a readable PDF.
  }
  const FONT = font === 'noto' ? 'NotoSans' : 'helvetica';
  const txt = (v: string) => pdfText(v, font);
  const m = (v: number) => pdfMoney(v, st.currency, l.locale, font);
  const W = doc.internal.pageSize.getWidth();
  const left = 40;
  let y = 48;

  doc.setFont(FONT, 'bold').setFontSize(18).setTextColor(...PLUM);
  doc.text('PocketLedger statement', left, y);
  doc.setFont(FONT, 'normal').setFontSize(10).setTextColor(...INK2);
  y += 18;
  doc.text(txt([l.owner, l.periodLabel, st.currency].filter(Boolean).join('  ·  ')), left, y);
  y += 14;
  doc.text(txt(`Made on ${l.generatedOn}. Posted transactions only; pending items are left out.`), left, y);
  y += 22;

  const s = st.summary;
  const rate = s.savingsRate === null ? 'N/A' : `${Math.round(s.savingsRate * 100)}%`;
  const head = { fillColor: PLUM, textColor: 255, fontStyle: 'bold' as const };
  const base = { font: FONT, fontSize: 9, cellPadding: 4, lineColor: [225, 220, 230] as [number, number, number] };
  const right = { halign: 'right' as const };
  const after = () => ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20);
  const title = (t: string) => {
    if (y > doc.internal.pageSize.getHeight() - 80) { doc.addPage(); y = 48; }
    doc.setFont(FONT, 'bold').setFontSize(12).setTextColor(...PLUM).text(t, left, y);
    y += 8;
  };

  title('Summary');
  autoTable(doc, {
    startY: y, margin: { left, right: left }, theme: 'grid', styles: base, headStyles: head, columnStyles: { 1: right },
    head: [['', 'Amount']],
    body: [
      ['Income', m(s.income)],
      ['Spending (after refunds)', m(s.spending)],
      ['Net cash flow', m(s.netCashFlow)],
      ['Savings rate', rate],
      ...(s.movedToSavings ? [['Moved to savings', m(s.movedToSavings)]] : []),
      ...(s.debtRepayments ? [['Debt repaid', m(s.debtRepayments)]] : []),
      ...(s.interest || s.fees ? [['Interest and fees', m(s.interest + s.fees)]] : []),
    ],
  });
  y = after();

  if (st.spending.length) {
    title('Spending by category');
    autoTable(doc, {
      startY: y, margin: { left, right: left }, theme: 'grid', styles: base, headStyles: head, columnStyles: { 1: right, 2: right },
      head: [['Category', 'Amount', 'Share']],
      body: st.spending.map((c) => [txt(c.name), m(c.amountMinor), `${Math.round(c.share * 100)}%`]),
    });
    y = after();
  }
  if (st.income.length) {
    title('Income by category');
    autoTable(doc, {
      startY: y, margin: { left, right: left }, theme: 'grid', styles: base, headStyles: head, columnStyles: { 1: right },
      head: [['Category', 'Amount']],
      body: st.income.map((c) => [txt(c.name), m(c.amountMinor)]),
    });
    y = after();
  }
  if (st.balances.length) {
    title(txt(`Balances on ${l.date(st.period.end)}`));
    autoTable(doc, {
      startY: y, margin: { left, right: left }, theme: 'grid', styles: base, headStyles: head, columnStyles: { 2: right },
      head: [['Account', 'Type', 'Balance']],
      body: st.balances.map((b) => [txt(b.name), txt(b.type), b.liability ? (b.amountMinor >= 0 ? `${m(b.amountMinor)} owed` : `${m(-b.amountMinor)} in credit`) : m(b.amountMinor)]),
    });
    y = after();
  }

  title(`Transactions (${st.transactions.length})`);
  autoTable(doc, {
    startY: y, margin: { left, right: left }, theme: 'striped', styles: base, headStyles: head,
    columnStyles: { 0: { cellWidth: 62 }, 4: { ...right, cellWidth: 78 } },
    head: [['Date', 'Description', 'Category', 'Account', 'Amount']],
    body: st.transactions.length
      ? st.transactions.map((t) => [l.date(t.date), txt(t.description), txt(t.category), txt(t.account), t.transfer ? m(t.amountMinor) : (t.amountMinor > 0 ? '+' : '') + m(t.amountMinor)])
      : [[{ content: 'No posted transactions in this period.', colSpan: 5 }]],
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i).setFont(FONT, 'normal').setFontSize(8).setTextColor(...INK2);
    doc.text(`Page ${i} of ${pages}`, W - left, doc.internal.pageSize.getHeight() - 24, { align: 'right' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
