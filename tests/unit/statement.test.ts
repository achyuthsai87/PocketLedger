import { describe, expect, it } from 'vitest';
import { Book } from '../helpers';
import { customPeriod } from '@/domain/dates';
import { buildStatement } from '@/domain/statement';
import { pdfMoney, pdfText, statementPdf } from '@/features/backup/statementPdf';
import regularData from '@/assets/fonts/NotoSans-400Regular.ttf?inline';
import boldData from '@/assets/fonts/NotoSans-700Bold.ttf?inline';

const bytes64 = (dataUrl: string) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;
const diskFonts = async () => ({ regular: bytes64(regularData), bold: bytes64(boldData) });

function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 100_000);
  const card = b.account('Visa', 'credit_card');
  b.entry({ type: 'income', accountId: chk.id, amountMinor: 300_000, date: '2026-05-01', categoryId: 'sys-salary' });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 45_000, date: '2026-05-03', categoryId: 'sys-groceries' });
  b.entry({ type: 'expense', accountId: card.id, amountMinor: 15_000, date: '2026-05-10', categoryId: 'sys-dining' });
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 10_000, interestMinor: 500, date: '2026-05-20' });
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_999, date: '2026-06-02', categoryId: 'sys-groceries' }); // next month
  return { b, chk, card };
}
const may = customPeriod('2026-05-01', '2026-05-31');

describe('PDF statement', () => {
  it('totals the period and lists every posted transaction in it', () => {
    const st = buildStatement(setup().b.state, may, 'USD');
    expect(st.summary.income).toBe(300_000);
    expect(st.summary.spending).toBe(60_500);
    expect(st.spending.map((c) => c.amountMinor)).toEqual([45_000, 15_000, 500]);
    expect(st.spending[0]!.name).toBe('Groceries');
    expect(st.spending.reduce((s, c) => s + c.share, 0)).toBeCloseTo(1);
    expect(st.transactions.map((t) => [t.date, t.category, t.amountMinor])).toEqual([
      ['2026-05-01', expect.any(String), 300_000],
      ['2026-05-03', expect.any(String), -45_000],
      ['2026-05-10', expect.any(String), -15_000],
      ['2026-05-20', 'Transfer', 10_000],
      ['2026-05-20', expect.any(String), -500],
    ]);
  });

  it('shows balances at the end of the period, debts as owed', () => {
    const st = buildStatement(setup().b.state, may, 'USD');
    expect(st.balances).toEqual([
      expect.objectContaining({ name: 'Checking', liability: false, amountMinor: 100_000 + 300_000 - 45_000 - 10_500 }),
      expect.objectContaining({ name: 'Visa', liability: true, amountMinor: 15_000 - 10_000 }),
    ]);
  });

  it('writes a real PDF and keeps text Helvetica can draw', async () => {
    const bytes = await statementPdf(buildStatement(setup().b.state, may, 'USD'), { locale: 'en-US', periodLabel: 'May 2026', generatedOn: 'Jun 1, 2026', date: (d) => d, owner: 'Sam' });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
    expect(pdfText('Café → 東京 🍣')).toBe('Café -> ?? ?');
    expect(pdfMoney(12345650, 'INR', 'en-IN')).toMatch(/^INR\s?1,23,456\.50$/);
    expect(pdfMoney(123456, 'EUR', 'de-DE')).toBe('1.234,56 €');
  });

  it('embeds Noto Sans so rupees, Polish and Cyrillic print as written', async () => {
    expect(pdfText('Łódź Щука 東京', 'noto')).toBe('Łódź Щука ??');
    expect(pdfMoney(12345650, 'INR', 'en-IN', 'noto')).toBe('₹1,23,456.50');
    const bytes = await statementPdf(buildStatement(setup().b.state, may, 'USD'), { locale: 'en-US', periodLabel: 'May 2026', generatedOn: 'Jun 1, 2026', date: (d) => d }, diskFonts);
    const raw = new TextDecoder('latin1').decode(bytes);
    expect(raw).toMatch(/\/FontFile2/);
    expect(raw).toMatch(/NotoSans/);
  });
});

it.each([0, 125])('reports both sides of a currency transfer with a %i cent fee', feeMinor => {
  const b = new Book();
  const usd = b.account('Checking', 'checking', 100_000);
  const inr = b.account('Savings', 'savings', 0, { currencyCode: 'INR' });
  b.transfer({ fromAccountId: usd.id, toAccountId: inr.id, date: '2026-05-10',
    amountMinor: 10_000, toAmountMinor: 845_000, feeMinor });
  const sent = buildStatement(b.state, may, 'USD');
  const received = buildStatement(b.state, may, 'INR');
  const route = { transfer: true, account: 'Checking → Savings' };
  expect(sent.transactions).toMatchObject([
    { ...route, amountMinor: 10_000 },
    ...(feeMinor ? [{ transfer: false, account: 'Checking', amountMinor: -feeMinor }] : []),
  ]);
  expect(received.transactions).toMatchObject([{ ...route, amountMinor: 845_000 }]);
  expect(sent.balances[0]?.amountMinor).toBe(90_000 - feeMinor);
  expect(sent.summary.spending).toBe(feeMinor);
  expect(received.summary.spending).toBe(0);
});
