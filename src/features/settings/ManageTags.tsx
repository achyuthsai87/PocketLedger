import { useMemo, useState } from 'react';
import { ChevronDown, Hash, Merge, Pencil, Tags, Trash2 } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page } from '@/components/ui';
import { getDb } from '@/data/db';
import { changeTags, type TagChange } from '@/data/manageTags';
import { parseTags, tagUsage, type TagUsage } from '@/domain/tags';

const countText = (n:number) => n + (n === 1 ? ' transaction' : ' transactions');

export function ManageTags() {
  const {fullState:{entries}} = useLedger();
  const {toast, confirm} = useUI();
  const tags = useMemo(()=>tagUsage(entries),[entries]);
  const unused = tags.filter(t=>!t.count);
  const [query,setQuery] = useState('');
  const [selected,setSelected] = useState('');
  const [busy,setBusy] = useState(false);
  const matches = tags.filter(t=>t.name.toLowerCase().includes(query.trim().replace(/^#/,'').toLowerCase()));

  async function apply(action:TagChange, tag?:TagUsage) {
    if (busy) return;
    const cleanup = action.kind === 'cleanup';
    const verb = cleanup ? 'Delete unused tags' : action.kind === 'delete' ? 'Delete tag' : action.kind === 'merge' ? 'Merge tags' : 'Rename tag';
    const destination = action.kind==='merge' || action.kind==='rename' ? action.target : '';
    const message = cleanup
      ? 'Remove '+unused.length+' unused tag'+(unused.length===1?'':'s')+' from recently deleted transactions? Restoring those transactions won’t restore the tags.'
      : (destination ? 'Change #'+tag!.name+' to #'+destination : 'Remove #'+tag!.name)+' on '+countText(tag!.count)+
        (tag!.deleted ? ' and '+tag!.deleted+' recently deleted' : '')+' across all currencies?'+
        (action.kind==='merge' ? ' Transactions with both tags will keep one copy.' : '');
    if (!await confirm({title:verb+'?', message:message+' All transactions and balances will be preserved.',
      confirmLabel:verb, danger:action.kind!=='rename'})) return;
    setBusy(true);
    try {
      await changeTags(getDb(),action,entries);
      setSelected('');
      setQuery('');
      toast(cleanup ? 'Unused tags deleted' : action.kind==='delete' ? 'Tag deleted' : action.kind==='merge' ? 'Tags merged' : 'Tag renamed');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Couldn’t update tags.',{tone:'error'});
    } finally { setBusy(false); }
  }

  return <Page title="Manage Tags" back="/settings" subtitle="All currencies · All time">
    {!tags.length ? <EmptyState icon={<Tags aria-hidden />} title="No tags yet">
      Open More options on a transaction to create a tag or choose a suggestion.
    </EmptyState> : <>
      <input className="input" type="search" placeholder="Search tags" aria-label="Search tags" value={query} onChange={e=>setQuery(e.target.value)} />
      <Card title={query ? 'Search results' : 'Most used'}>
        {!matches.length && <p className="muted">No matching tags</p>}
        <div className="divide-y divide-line">
          {matches.map(t=><div key={t.name}>
            <button type="button" className="flex min-h-16 w-full items-center gap-3 text-left"
              disabled={busy} aria-expanded={selected===t.name} onClick={()=>setSelected(selected===t.name?'':t.name)}>
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-t text-accent"><Hash aria-hidden className="size-5" /></span>
              <span className="min-w-0 flex-1">
                <strong className="block break-words">{t.name}</strong>
                <span className="muted text-sm">{countText(t.count)}{t.deleted>0 && ' · '+t.deleted+' recently deleted'}</span>
              </span>
              <ChevronDown aria-hidden className={'size-4 shrink-0 '+(selected===t.name?'rotate-180':'')} />
            </button>
            {selected===t.name && <TagActions tag={t} tags={tags} busy={busy} apply={apply} />}
          </div>)}
        </div>
      </Card>
      {unused.length>0 && <Card title="Unused tags">
        <p className="muted text-sm">These tags only appear on recently deleted transactions.</p>
        <button type="button" className="btn mt-2 w-full text-bad" disabled={busy} onClick={()=>void apply({kind:'cleanup'})}>
          <Trash2 aria-hidden className="size-4" />Delete unused tags ({unused.length})
        </button>
      </Card>}
    </>}
  </Page>;
}

function TagActions({tag,tags,busy,apply}:{tag:TagUsage;tags:TagUsage[];busy:boolean;apply:(a:TagChange,t:TagUsage)=>Promise<void>}) {
  const [mode,setMode] = useState<'rename'|'merge'>();
  const [name,setName] = useState(tag.name);
  const [target,setTarget] = useState('');
  const clean = parseTags(name)[0] ?? '';
  const others = tags.filter(t=>t.name!==tag.name);
  const invalid = !clean || name.includes(',') || clean.length>40 ? 'Enter one tag of up to 40 characters.'
    : others.some(t=>t.name.toLowerCase()===clean.toLowerCase()) ? 'This tag already exists. Use Merge instead.' : '';
  return <fieldset disabled={busy} className="min-w-0 space-y-2 pb-3">
    <div className="flex flex-wrap gap-2">
      <button type="button" className="chip" aria-expanded={mode==='rename'} onClick={()=>setMode(mode==='rename'?undefined:'rename')}><Pencil className="size-4" aria-hidden />Rename</button>
      {others.length>0 && <button type="button" className="chip" aria-expanded={mode==='merge'} onClick={()=>setMode(mode==='merge'?undefined:'merge')}><Merge className="size-4" aria-hidden />Merge</button>}
      <button type="button" className="chip text-bad" onClick={()=>void apply({kind:'delete',source:tag.name},tag)}><Trash2 aria-hidden className="size-4" />Delete</button>
    </div>
    {mode==='rename' && <>
      <label className="block">New tag name<input className="input" value={name} onChange={e=>setName(e.target.value)} /></label>
      {invalid && <p role="alert" className="text-sm text-bad">{invalid}</p>}
      <button type="button" className="btn btn-primary w-full" disabled={!!invalid || clean===tag.name} onClick={()=>void apply({kind:'rename',source:tag.name,target:clean},tag)}>Rename tag</button>
    </>}
    {mode==='merge' && <>
      <label className="block">Merge into<select className="input" value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">Choose a tag</option>
        {others.map(t=><option key={t.name} value={t.name}>{t.name}</option>)}
      </select></label>
      <button type="button" className="btn btn-primary w-full" disabled={!target} onClick={()=>void apply({kind:'merge',source:tag.name,target},tag)}>Merge tags</button>
    </>}
  </fieldset>;
}
