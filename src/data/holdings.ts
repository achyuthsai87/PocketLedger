import { nowISO, type ISODate } from '@/domain/dates';
import { validateHolding, type HoldingInput } from '@/domain/holdings';
import type { Holding } from '@/domain/types';
import { ValidationError } from '@/domain/validation';
import type { PocketLedgerDB } from './db';

/** Holdings are notes about value: saving or deleting one never touches the journal. */
const fail = (fields: Record<string, string>): never => { throw new ValidationError(fields); };

export async function saveHolding(db: PocketLedgerDB, input: HoldingInput, opts: { id?: string; today: ISODate }): Promise<string> {
  return db.transaction('rw', db.holdings, db.accounts, async () => {
    const existing = opts.id ? await db.holdings.get(opts.id) : undefined;
    if (opts.id && !existing) fail({ id: 'This holding no longer exists.' });
    const errors = validateHolding(input, await db.accounts.toArray(), opts.today);
    if (Object.keys(errors).length) fail(errors);
    const now = nowISO();
    const h: Holding = {
      id: existing?.id ?? crypto.randomUUID(),
      accountId: input.accountId,
      name: input.name.trim(),
      symbol: input.symbol?.trim() || null,
      unitsMicro: input.unitsMicro,
      costMinor: input.costMinor,
      valueMinor: input.valueMinor,
      valueDate: input.valueDate,
      assetClass: input.assetClass ?? null,
      sip: input.sip ? { amountMinor: input.sip.amountMinor, frequency: input.sip.frequency, startDate: input.sip.startDate, endDate: input.sip.endDate || null } : null,
      notes: input.notes?.trim() || null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await db.holdings.put(h);
    return h.id;
  });
}

export async function deleteHolding(db: PocketLedgerDB, id: string): Promise<void> {
  await db.holdings.delete(id);
}
