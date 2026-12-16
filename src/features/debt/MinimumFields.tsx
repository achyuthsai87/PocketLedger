import { Field } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';

export interface MinimumDraft { rate: string; floor: string }

export function MinimumFields({ id, value, currency, onChange }: {
  id: string; value: MinimumDraft; currency: string; onChange: (value: MinimumDraft) => void;
}) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer py-2 font-medium">Does the minimum depend on the balance?</summary>
      <p className="muted mb-2 text-[13px]">For this estimate only, enter both figures from your card terms. Each month uses the larger of the balance percentage and the payment floor, capped at what you owe. Clear both to use a fixed amount.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Balance (%)" htmlFor={`share-${id}`}>
          <input className="input tnum" id={`share-${id}`} inputMode="decimal" value={value.rate} onChange={e => onChange({ ...value, rate: e.target.value })} />
        </Field>
        <MoneyField label="Payment floor" id={`floor-${id}`} currency={currency} value={value.floor} onChange={floor => onChange({ ...value, floor })} />
      </div>
    </details>
  );
}
