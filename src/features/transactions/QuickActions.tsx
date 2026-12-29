import { requestCamera } from '@/features/transactions/receiptStream';
import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight, Camera, CalendarClock, CreditCard, Target, Copy } from 'lucide-react';
import { useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Sheet } from '@/components/ui';
import { readDashboard } from '../home/Dashboard';
import { buildItems } from './items';
import { entryActions } from './entryActions';

const options = [
  ['Expense', ArrowUpRight], ['Income', ArrowDownLeft], ['Transfer', ArrowLeftRight],
  ['Scan receipt', Camera], ['Recurring payment', CalendarClock], ['Credit card payment', CreditCard],
  ['Goal contribution', Target], ['Templates', Copy],
] as const;

export function QuickActions({ onClose }: { onClose: () => void }) {
  const L = useLedger();
  const { openSheet } = useUI();
  const [pick, setPick] = useState<string>();
  const active = L.state.accounts.filter(a => !a.isArchived && (L.settings.tracking?.mode !== 'separate' || a.currencyCode === L.base));
  const cards = active.filter(a => a.accountType === 'credit_card');
  const goals = L.plans.goals.filter(g => !g.isArchived && g.currencyCode === L.base);
  const saved = new Set(readDashboard());
  const templates = pick === 'Templates' ? buildItems(L).filter(i => i.currency === L.base && saved.has('tx:' + i.entry.id)) : [];

  function choose(action: typeof options[number][0]) {
    if (action === 'Scan receipt') return openSheet({ kind: 'scan', camera: requestCamera() });
    if (action === 'Goal contribution' || action === 'Templates' || action === 'Credit card payment') return setPick(action);
    if (!active.length) return openSheet({ kind: 'account' });
    if (action === 'Recurring payment') return openSheet({ kind: 'rule' });
    openSheet({ kind: 'entry', init: {
      mode: action === 'Income' ? 'income' : action === 'Transfer' ? 'transfer' : 'expense',
    } });
  }

  return <Sheet open onClose={onClose} title={pick ?? 'Quick actions'}>
    {!pick ? <div className="quick-grid grid grid-cols-2 gap-3">
      {options.map(([label, Icon]) => <button key={label} data-scan={label === "Scan receipt"} className="flex min-h-24 flex-col items-start gap-2 rounded-2xl bg-card p-3 text-left font-semibold" onClick={() => choose(label)}>
        <Icon aria-hidden className="size-5 text-accent" />{label}
      </button>)}
    </div> : <div className="grid gap-2">
      <button className="btn" onClick={() => setPick(undefined)}>← Quick actions</button>
      {pick === 'Credit card payment' && (cards.length ? cards.map(card =>
        <button className="btn" key={card.id} onClick={() => openSheet({kind:'entry',init:{mode:'transfer',toAccountId:card.id}})}>{card.name} · {card.currencyCode}</button>)
        : <button className="btn" onClick={() => openSheet({kind:'account',presetType:'credit_card'})}>Add credit card</button>)}
      {pick === 'Goal contribution' && (goals.length ? goals.map(g =>
        <button className="btn" key={g.id} onClick={() => openSheet({kind:'goal',id:g.id})}>{g.name}</button>)
        : <button className="btn" onClick={() => openSheet({kind:'goal'})}>New goal</button>)}
      {pick === 'Templates' && (templates.length ? templates.map(i =>
        <button className="btn" key={i.key} onClick={() => {
          const copy = entryActions(i.entry,L.state).copy;
          if (copy) openSheet(copy);
        }}>{i.title} · {L.fmt.money(i.amountMinor,i.currency)}</button>)
        : <p>Open an expense or income in Activity and choose “Use as Home template” to save it here.</p>)}
    </div>}
  </Sheet>;
}
