import { useState } from 'react';
import { Check } from 'lucide-react';
import { useDirty } from '@/app/modalLayer';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import { addCategory, editCategory } from '@/data/repo';
import { isEssentialCategory } from '@/domain/planning';
import type { Category, CategoryType } from '@/domain/types';
import { CategoryGlyph, icons } from './categoryIcons';
import { categoryTone } from './categoryTone';
import { Segmented, Sheet, Switch } from './ui';

const aliases: Record<string, string> = {
  'shopping-cart': 'groceries food', utensils: 'dining restaurants food', zap: 'utilities electricity',
  'shopping-bag': 'shopping', 'heart-pulse': 'health medicine', 'graduation-cap': 'education school',
  film: 'movies entertainment', repeat: 'subscriptions', plane: 'travel', briefcase: 'salary work',
  house: 'home rent', fuel: 'gas petrol', fitness: 'gym', internet: 'wifi', bus: 'transport',
};

export function CategoryEditor({ category, type, initialName = '', onClose, onSaved }: {
  category?: Category; type?: CategoryType; initialName?: string; onClose: () => void; onSaved?: (id: string) => void;
}) {
  const { toast } = useUI();
  const [kind, setKind] = useState<CategoryType>(category?.type ?? type ?? 'expense');
  const [name, setName] = useState(category?.name ?? initialName.slice(0, 40));
  const [iconKey, setIcon] = useState(category?.iconKey ?? 'tag');
  const [tone, setTone] = useState(category ? categoryTone(category) : 'violet');
  const [essential, setEssential] = useState(category ? isEssentialCategory(category) : false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = useDirty({ name, kind, iconKey, tone, essential });
  const matches = Object.entries(icons).filter(([key]) =>
    (key.replaceAll('-', ' ') + ' ' + (aliases[key] ?? '')).includes(search.trim().toLowerCase()));
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const style = { iconKey, colorToken: category && categoryTone(category) === tone ? category.colorToken : 'tone-' + tone,
        isEssential: kind === 'expense' && essential };
      if (category) await editCategory(getDb(), category.id, name, style);
      const id = category?.id ?? await addCategory(getDb(), name, kind, style);
      onClose();
      onSaved?.(id);
      toast(category ? 'Category updated' : 'Category added');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t save category.');
      setBusy(false);
    }
  }
  return <Sheet open title={category ? 'Edit category' : 'New category'} dirty={dirty} busy={busy} onClose={onClose}
    footer={<><p role="alert" className="text-sm text-bad">{error}</p>
      <button type="button" className="btn btn-primary w-full" disabled={busy || !name.trim()} onClick={save}>{category ? 'Save category' : 'Add category'}</button></>}>
    <div className="space-y-4">
      {!category && !type && <Segmented label="Category type" value={kind} onChange={setKind} options={[{ value: 'expense', label: 'Spending' }, { value: 'income', label: 'Money in' }]} />}
      <div className="flex items-center gap-3">
        <span className={`tone-${tone} grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--tone-bg)] text-[var(--tone-ink)]`}><CategoryGlyph iconKey={iconKey} className="size-5 text-[color:var(--tone-ink)]" /></span>
        <input className="input min-w-0" aria-label="Category name" autoComplete="off" placeholder="Category name" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div role="group" aria-label="Color" className="flex justify-between">
        {(['mint','rose','gold','blue','violet','peach'] as const).map(t => <button type="button" key={t} aria-label={t} aria-pressed={tone === t}
          className={`tone-${t} grid size-11 place-items-center`} onClick={() => setTone(t)}>
          <span className="grid size-8 place-items-center rounded-full bg-[var(--tone-dot)]">{tone === t && <Check className="size-5 text-black" aria-hidden />}</span>
        </button>)}
      </div>
      {kind === 'expense' && <Switch label="Essential spending" hint="Counts toward your emergency fund target." checked={essential} onChange={setEssential} />}
      <input className="input" type="search" aria-label="Search icons" placeholder="Search icons" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="grid grid-cols-6 gap-y-1">
        {matches.map(([key, Icon]) => <button key={key} type="button" aria-label={key.replaceAll('-', ' ') + ' icon'} aria-pressed={iconKey === key}
          className="grid min-h-11 place-items-center rounded-xl aria-pressed:bg-accent aria-pressed:text-btn-ink" onClick={() => setIcon(key)}><Icon aria-hidden className="size-5" /></button>)}
      </div>
      {!matches.length && <p role="status">No matching icons</p>}
    </div>
  </Sheet>;
}
