import { useRef, useState } from 'react';
import { Check, CircleHelp, Hash, Plus } from 'lucide-react';
import { parseTags, uniqueTags } from '@/domain/tags';

const ideas = ['Personal', 'Work', 'Travel', 'Reimbursable', 'Family', 'Shared', 'Tax deductible', 'Subscription'];

export function TagPicker({ selected, suggestions, onChange, error }: {
  selected: string[];
  suggestions: string[];
  onChange: (tags: string[]) => void;
  error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [help, setHelp] = useState(false);
  const [showIdeas, setShowIdeas] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Keep newly created chips available if the user toggles them off and back on.
  const [created, setCreated] = useState<string[]>([]);
  const name = parseTags(query)[0] ?? '';
  const key = name.toLowerCase();
  const options = uniqueTags([...selected, ...created, ...suggestions]);
  const known = new Set(options.map(t=>t.toLowerCase()));
  const starters = ideas.filter(tag=>!known.has(tag.toLowerCase()) && tag.toLowerCase()!==key && tag.toLowerCase().includes(key));
  const initialIdeas = Math.max(0, 4 - options.length);
  const visibleIdeas = key || showIdeas ? starters : starters.slice(0,initialIdeas);
  const matches = options.filter(t => selected.includes(t) || t.toLowerCase().includes(key));
  const exact = options.find(t => t.toLowerCase() === key);
  const limit = Math.max(8, selected.length);
  const full = selected.length >= 12;
  const invalid = query.includes(',') ? 'Add one tag at a time.' : name.length > 40 ? 'Use up to 40 characters.' : '';
  function select(tag: string) {
    if (!selected.includes(tag) && !full) {
      onChange([...selected, tag]);
      if (!options.includes(tag)) setCreated([tag, ...created]);
    }
    setQuery('');
  }
  function add() {
    if (!invalid && name && !full) {
      select(exact ?? name);
      input.current?.focus();
    }
  }
  return <div className="entry-group" role="group" aria-label="Tags">
    <div className="entry-editor flex items-center gap-2 pl-3 pr-1">
      <Hash className="size-5 shrink-0 text-ink2" aria-hidden />
      <input ref={input} id="tags" className="min-h-12 min-w-0 flex-1 text-base" aria-label="Add tags"
        placeholder="Add tags" autoComplete="off" autoCapitalize="none" enterKeyHint="done"
        value={query} onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
        }} />
      {name && !exact && <button type="button" className="chip" disabled={full || !!invalid}
        onClick={add}><Plus className="size-4" aria-hidden />Create</button>}
      <button type="button" className="grid size-11 place-items-center text-ink2" aria-label="About tags"
        aria-expanded={help} onClick={() => setHelp(!help)}><CircleHelp className="size-5" aria-hidden /></button>
    </div>
    {help && <p className="muted px-3 pb-2 text-sm">Tap a tag to select or remove it. Type a new name and tap Create or press Enter. Find tagged transactions in Activity.</p>}
    {(invalid || error) && <p role="alert" className="text-bad">{invalid || error}</p>}
    {full && <p className="muted px-3 pb-2 text-sm">12 tags selected. Remove one to add another.</p>}
    {matches.length > 0 && <div className="flex flex-wrap gap-x-2 pb-2 pl-10 pr-2">
      {matches.slice(0, expanded ? undefined : limit).map(tag => {
        const active = selected.includes(tag);
        return <button key={tag} type="button" aria-pressed={active} disabled={full && !active}
          className="max-w-full py-1 disabled:opacity-50"
          onClick={() => active ? onChange(selected.filter(t => t !== tag)) : select(tag)}>
          <span className="tag-pill">
            <span className="grid size-4 shrink-0 place-items-center rounded-full bg-card text-ink">
              {active && <Check className="size-3" strokeWidth={3} aria-hidden />}
            </span>
            <span className="truncate">{tag}</span>
          </span>
        </button>;
      })}
      {matches.length > limit && <button type="button" className="min-h-11 text-sm font-semibold"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show all tags'}</button>}
    </div>}
    {!!starters.length && <div className="px-3 pb-3">
      <div className="flex items-center justify-between">
        {!!visibleIdeas.length && <p className="muted text-sm">Suggested tags</p>}
        {!key && starters.length > initialIdeas &&
          <button type="button" className="min-h-10 text-sm font-semibold text-accent"
            aria-expanded={showIdeas} onClick={()=>setShowIdeas(!showIdeas)}>
            {showIdeas ? 'Show fewer' : initialIdeas ? 'More ideas' : 'Show suggested tags'}
          </button>}
      </div>
      <div className="flex flex-wrap gap-2">
        {visibleIdeas.map(tag=>
          <button key={tag} type="button" className="chip" disabled={full} onClick={()=>select(tag)}>
            <Plus aria-hidden className="size-4" />{tag}
          </button>)}
      </div>
    </div>}
  </div>;
}
