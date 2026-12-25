import { useState } from 'react';
import type { Question, TypeAnswer } from '@/data/import/ask';
import type { Answers } from '@/data/import/auto';

const kinds: [TypeAnswer,string][] = [
  ['expense','Money I spent'],['income','Money I received'],['transfer','Moved between my accounts'],['transferout','Moved out to another account'],['transferin','Moved in from another account'],
  ['refund','Refund'],['adjustment','Balance correction'],['skip','Leave these out'],
];
const longDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** One question at a time, with buttons to tap and an example from the person's own file. */
export function ImportQuestion({ question: q, answers, onAnswer }: { question: Question; answers: Answers; onAnswer: (a: Partial<Answers>) => void }) {
  const [types,setTypes] = useState<Record<string,TypeAnswer>>({});
  const title = (text: string) => <p role="status" className="text-[17px] font-semibold">{text}</p>;
  const choice = (label: string, a: Partial<Answers>, sub?: string) => <button key={label} type="button" className="btn h-auto w-full flex-col gap-0 py-3" onClick={() => onAnswer(a)}>
    <span className="break-words">{label}</span>{sub && <span className="muted max-w-full truncate text-sm font-normal">{sub}</span>}
  </button>;
  switch (q.kind) {
    case 'dateOrder': return <>{title(`What date is ${q.sample}?`)}{q.options.map(o => choice(longDay(o.date),{ dateOrder: o.order }))}</>;
    case 'decimal': {
      const comma = q.sample.includes(',');
      const [whole,part] = q.sample.split(comma ? ',' : '.');
      return <>{title(`How much is ${q.sample}?`)}
        {choice(`${Number(whole! + part!).toLocaleString()} (${comma ? 'comma' : 'point'} separates thousands)`,{ decimal: comma ? '.' : ',' })}
        {choice(`${whole} and a fraction`,{ decimal: comma ? ',' : '.' })}
      </>;
    }
    case 'currency': return <>{title(`Which currency is ${q.sample}?`)}
      <select className="input" aria-label="Currency of the file" defaultValue="" onChange={e => onAnswer({ currency: e.target.value })}>
        <option value="" disabled>Choose</option>{q.options.map(c => <option key={c}>{c}</option>)}
      </select></>;
    case 'direction': return <>{title('Is this money you spent or received?')}
      <ul className="muted text-sm">{q.examples.map((e,i) => <li key={i} className="break-words">{e}</li>)}</ul>
      {choice('Spent',{ direction: 'expense' })}{choice('Received',{ direction: 'income' })}</>;
    case 'column': return <>{title(q.field === 'date' ? 'Which of these is the date?' : 'Which of these is the amount?')}
      {q.options.map(o => choice(o.examples.join(', ') || o.column,{ columns: { ...answers.columns, [q.field]: o.column } },o.column))}</>;
    case 'balances': return <>{title('Some balances don’t match')}
      <ul className="max-h-56 list-disc overflow-auto break-words pl-5 text-sm">{q.lines.map(l => <li key={l}>{l}</li>)}</ul>
      <p className="muted text-sm">Part of the history may be missing from the file. You can still import it and correct the balances afterwards.</p>
      {choice('Continue anyway',{ ignoreBalances: true })}</>;
    case 'types': return <>{title('What do these mean in your old app?')}
      {q.values.map(v => <label key={v.value} className="text-sm"><strong className="break-words">{v.value}</strong> <span className="muted break-words">for example {v.example}</span>
        <select className="input mt-1" aria-label={`Meaning of ${v.value}`} value={types[v.value] ?? ''} onChange={e => setTypes({ ...types, [v.value]: e.target.value as TypeAnswer })}>
          <option value="" disabled>Choose</option>{kinds.map(([k,label]) => <option key={k} value={k}>{label}</option>)}
        </select></label>)}
      <button type="button" className="btn btn-primary" disabled={q.values.some(v => !types[v.value])} onClick={() => onAnswer({ types: { ...answers.types, ...types } })}>Continue</button></>;
  }
}
