import { isISODate, type ISODate } from './dates';
import { ACCOUNT_TYPES, ASSET_CLASSES, type Account, type AssetClass, type Holding, type PaymentFrequency, type SipPlan } from './types';

/**
 * Holdings: what is inside an investment account. Each one has units, the
 * total you paid (cost) and what it is worth now (value). Gain = value − cost.
 * They are records you keep up to date by hand; nothing here moves money or
 * touches the journal. The account's own balance still comes from its entries.
 */

const MAX_UNITS_MICRO = 1e15; // 1 billion units, with six decimals
const MAX_MINOR = 9_000_000_000_000_000;

/** "12.5" -> 12_500_000. Up to six decimals; no signs, exponents or separators other than ".". */
export function parseUnits(input: string): { ok: true; micro: number } | { ok: false; error: string } {
  const s = String(input ?? '').trim().replace(/,/g, '');
  if (!s) return { ok: false, error: 'Enter how many units you hold.' };
  if (!/^\d*\.?\d*$/.test(s) || s === '.') return { ok: false, error: 'Use digits and a decimal point, like 12.5.' };
  const [whole = '0', frac = ''] = s.split('.');
  if (frac.length > 6) return { ok: false, error: 'Units can have up to 6 decimal places.' };
  const micro = Number(whole || '0') * 1_000_000 + Number(frac.padEnd(6, '0') || '0');
  if (!Number.isSafeInteger(micro) || micro > MAX_UNITS_MICRO) return { ok: false, error: 'That’s too many units.' };
  return { ok: true, micro };
}

/** 12_500_000 -> "12.5" (no trailing zeros). */
export function unitsText(micro: number): string {
  const whole = Math.trunc(micro / 1_000_000);
  const frac = String(micro % 1_000_000).padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

export interface HoldingInput {
  accountId: string;
  name: string;
  symbol?: string | null;
  unitsMicro: number;
  costMinor: number;
  valueMinor: number;
  valueDate: ISODate;
  assetClass?: AssetClass | null;
  sip?: SipPlan | null;
  notes?: string | null;
}

export const ASSET_CLASS_LABEL: Record<AssetClass, string> = { stock: 'Stock', fund: 'Mutual fund', etf: 'ETF', bond: 'Bond', cash: 'Cash-like', other: 'Other' };
const SIP_FREQUENCIES: PaymentFrequency[] = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'];

export function validateHolding(input: HoldingInput, accounts: readonly Account[], today: ISODate): Record<string, string> {
  const e: Record<string, string> = {};
  const acc = accounts.find((a) => a.id === input.accountId);
  if (!acc) e.accountId = 'Choose an account.';
  else if (ACCOUNT_TYPES[acc.accountType].cls !== 'investment') e.accountId = 'Holdings belong in an investment account.';
  const name = input.name.trim();
  if (!name) e.name = 'Give this holding a name.';
  else if (name.length > 80) e.name = 'Keep the name under 80 characters.';
  if (input.symbol && input.symbol.trim().length > 20) e.symbol = 'Keep the symbol under 20 characters.';
  if (!Number.isSafeInteger(input.unitsMicro) || input.unitsMicro <= 0) e.units = 'Enter how many units you hold.';
  else if (input.unitsMicro > MAX_UNITS_MICRO) e.units = 'That’s too many units.';
  if (!Number.isSafeInteger(input.costMinor) || input.costMinor < 0 || input.costMinor > MAX_MINOR) e.cost = 'Enter what you paid in total (0 or more).';
  if (!Number.isSafeInteger(input.valueMinor) || input.valueMinor < 0 || input.valueMinor > MAX_MINOR) e.value = 'Enter what it’s worth now (0 or more).';
  if (!isISODate(input.valueDate)) e.valueDate = 'Choose the date of this value.';
  else if (input.valueDate > today) e.valueDate = 'The value date can’t be in the future.';
  if (input.assetClass != null && !ASSET_CLASSES.includes(input.assetClass)) e.assetClass = 'Choose one of the listed types.';
  if (input.sip) {
    const p = input.sip;
    if (!Number.isSafeInteger(p.amountMinor) || p.amountMinor <= 0 || p.amountMinor > MAX_MINOR) e.sipAmount = 'Enter the amount of each instalment, above zero.';
    if (!SIP_FREQUENCIES.includes(p.frequency)) e.sipFrequency = 'Choose how often it repeats.';
    if (!isISODate(p.startDate)) e.sipStart = 'Choose the first instalment date.';
    if (p.endDate && (!isISODate(p.endDate) || (isISODate(p.startDate) && p.endDate < p.startDate))) e.sipEnd = 'The end date must be on or after the start.';
  }
  if (input.notes && input.notes.length > 500) e.notes = 'Keep notes under 500 characters.';
  return e;
}

interface HoldingLine {
  holding: Holding;
  gainMinor: number;
  /** Gain as a fraction of cost; null when nothing was paid. */
  gainPct: number | null;
  /** Share of the holdings' total value, 0..1; null when the total is 0. */
  share: number | null;
}

export interface HoldingsSummary {
  lines: HoldingLine[];
  costMinor: number;
  valueMinor: number;
  gainMinor: number;
  gainPct: number | null;
  /** The account's recorded balance minus the holdings' total value. 0 when they agree. */
  differenceMinor: number;
  /** The oldest value date among the holdings (how stale the numbers are). */
  oldestValueDate: ISODate | null;
}

/** Largest holding first. `balanceMinor` is the account's balance as recorded in the books. */
export function holdingsSummary(holdings: readonly Holding[], balanceMinor: number): HoldingsSummary {
  const costMinor = holdings.reduce((a, h) => a + h.costMinor, 0);
  const valueMinor = holdings.reduce((a, h) => a + h.valueMinor, 0);
  const lines = [...holdings]
    .sort((a, b) => b.valueMinor - a.valueMinor || a.name.localeCompare(b.name))
    .map((h) => ({
      holding: h,
      gainMinor: h.valueMinor - h.costMinor,
      gainPct: h.costMinor > 0 ? (h.valueMinor - h.costMinor) / h.costMinor : null,
      share: valueMinor > 0 ? h.valueMinor / valueMinor : null,
    }));
  const dates = holdings.map((h) => h.valueDate).sort();
  return {
    lines, costMinor, valueMinor,
    gainMinor: valueMinor - costMinor,
    gainPct: costMinor > 0 ? (valueMinor - costMinor) / costMinor : null,
    differenceMinor: balanceMinor - valueMinor,
    oldestValueDate: dates[0] ?? null,
  };
}

/** Problems with holdings read from a backup, so a damaged file is refused before anything changes. */
export function checkHoldingsIntegrity(holdings: readonly Holding[], ledger: { accounts: readonly Account[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const accounts = ledger.accounts.map((a) => ({ ...a, isArchived: false }));
  for (const h of holdings) {
    if (typeof h.id !== 'string' || !h.id) { out.push('a holding has no id'); continue; }
    if (seen.has(h.id)) out.push(`holding: duplicate id ${h.id}`);
    seen.add(h.id);
    for (const [k, m] of Object.entries(validateHolding({ ...h, valueDate: isISODate(h.valueDate) ? h.valueDate : '2000-01-01' }, accounts, '9999-12-31'))) {
      // Older versions let an account with holdings change type; only a missing account is damage.
      if (k === 'accountId' && accounts.some((a) => a.id === h.accountId)) continue;
      if (k !== 'valueDate' || !isISODate(h.valueDate)) out.push(`holding ${h.id}: ${m}`);
    }
    if (out.length >= 50) break;
  }
  return out;
}
