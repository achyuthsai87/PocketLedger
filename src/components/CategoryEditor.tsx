import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { useDirty } from '@/app/modalLayer';
import { useUI } from '@/app/ui';
import { getDb } from '@/data/db';
import { addCategory, editCategory } from '@/data/repo';
import { isEssentialCategory } from '@/domain/planning';
import type { Category, CategoryType } from '@/domain/types';
import { CategoryGlyph, categoryIconKey, icons } from './categoryIcons';
import { useLedger } from '@/app/ledger';
import { CATEGORY_TONES, TONE_NAMES, tonesInUse, type Tone } from './categoryTone';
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
  const L = useLedger();
  const [kind, setKind] = useState<CategoryType>(category?.type ?? type ?? 'expense');
  // Colours another category of this type already shows can't be picked, so no two ever match in a chart.
  // Only if every colour is taken are they all offered again.
  const used = useMemo(() => new Set(L.state.postings.map((p) => p.ledgerId)), [L.state.postings]);
  const taken = tonesInUse(L.state.categories, L.categoryTones, kind, used, category?.id);
  const free = CATEGORY_TONES.filter((t) => !taken.has(t));
  const open = (t: Tone) => !taken.has(t) || !free.length;
  const [name, setName] = useState(category?.name ?? initialName.slice(0, 40));
  const [parent,setParent] = useState(category?.parentCategoryId ?? '');
  const [pickedIcon, setIcon] = useState(category?.iconKey ?? 'tag');
  // Until an icon is picked, it follows the name being typed.
  const iconKey = categoryIconKey({ name, type: kind, iconKey: pickedIcon });
  const [picked, setTone] = useState<Tone | null>(category ? L.toneOf(category.id) : null);
  // A new category starts on the first free colour, and moves off a colour that switching type made taken.
  const tone: Tone = picked && (open(picked) || picked === (category && L.toneOf(category.id))) ? picked : free[0] ?? CATEGORY_TONES[0]!;
  const [essential, setEssential] = useState(category ? isEssentialCategory(category) : false);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = useDirty({ name, kind, parent, iconKey, tone, essential });
  const matches = Object.entries(icons).filter(([key]) => key !== 'tag' &&
    (key.replaceAll('-', ' ') + ' ' + (aliases[key] ?? '')).includes(search.trim().toLowerCase()));
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const style = { parentCategoryId:parent || null, iconKey, colorToken: category && L.toneOf(category.id) === tone ? category.colorToken : 'tone-' + tone,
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
      {!category && !type && <Segmented label="Category type" value={kind} onChange={v=>{setKind(v);setParent('');}} options={[{ value: 'expense', label: 'Spending' }, { value: 'income', label: 'Money in' }]} />}
      <div className="flex items-center gap-3">
        <span className={`tone-${tone} grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--tone-bg)] text-[var(--tone-ink)]`}><CategoryGlyph iconKey={iconKey} className="size-5 text-[color:var(--tone-ink)]" /></span>
        <input className="input min-w-0" aria-label="Category name" autoComplete="off" placeholder="Category name" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div>
        <label className="block">Parent category
          <select className="input" value={parent} onChange={e=>setParent(e.target.value)}>
            <option value="">Main category</option>
            {L.state.categories.filter(c=>c.type===kind && !c.parentCategoryId && !c.isArchived && c.id!==category?.id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div role="group" aria-label="Color"  className="grid grid-cols-6 justify-items-center">
          {CATEGORY_TONES.map(t => {
            const by = taken.get(t);
            return <button type="button" key={t} aria-label={by ? `${TONE_NAMES[t]}, used by ${by.name}` : TONE_NAMES[t]} aria-pressed={tone === t}
              disabled={!open(t)} className={`tone-${t} grid size-11 place-items-center disabled:opacity-25`} onClick={() => setTone(t)}>
              <span className={`grid size-8 place-items-center rounded-full bg-[var(--tone-dot)] ${tone === t ? 'ring-2 ring-[var(--tone-dot)] ring-offset-2 ring-offset-[var(--card)]' : ''}`}>{tone === t && <Check className="size-5 text-white [filter:drop-shadow(0_0_1px_rgb(0_0_0/60%))]" aria-hidden />}</span>
            </button>;
          })}
        </div>
        <p className="muted mt-1 text-[13px]">{free.length ? 'Faded colours are used by another category.' : 'Every colour is in use, so this one will match another category.'} Green and grey are kept for money kept and “Everything else” in charts.</p>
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
