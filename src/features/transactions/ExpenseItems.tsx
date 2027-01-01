import { useDirty } from '@/app/modalLayer';
import { useState } from 'react';
import { ReceiptText, Trash2 } from 'lucide-react';
import { readItem } from '@/domain/itemMemo';
import type { Category } from '@/domain/types';
import { EntryPad } from './EntryPad';
import { categoryIcon } from './EntryPickers';
import type { SplitRow } from './entryForm';

type Common = { cats: Category[]; rows: SplitRow[] };
const colors = ['#21985a', '#2f7fd6', '#e0602f', '#8b8799', '#9662ed', '#cc5182'];
export function ItemList({
  cats,
  rows,
  open,
  money,
}: Common & { open: (index: number) => void; money: (s: string) => string }) {
  const ids = [...new Set(rows.map((r) => r.categoryId))];
  const tone = (r: SplitRow) => colors[ids.indexOf(r.categoryId) % colors.length]!;
  return (
    <div className="item-list">
      {!rows.length ? (
        <div className="item-empty">
          <ReceiptText size={40} />
          <strong>Add your receipt, line by line</strong>The total adds itself up.
        </div>
      ) : (
        <>
          <div className="item-bar" aria-hidden>
            {rows.map((r) => (
              <i
                key={r.key}
                style={{ background: tone(r), flexGrow: Number(r.amount.replace(',', '.')) || 0 }}
              />
            ))}
          </div>
          {rows.map((r, i) => {
            const cat = cats.find((c) => c.id === r.categoryId);
            const Icon = categoryIcon(cat?.iconKey ?? '');
            return (
              <button type="button" className="item-card" key={r.key} onClick={() => open(i)}>
                <i style={{ color: tone(r), background: tone(r) + '22' }}>
                  <Icon size={21} />
                </i>
                <span>
                  {readItem(r.memo)?.name || cat?.name}
                  <small>{cat?.name}</small>
                </span>
                <b>{r.amount ? money(r.amount) : 'Set amount'}</b>
              </button>
            );
          })}
          <button type="button" className="item-add" onClick={() => open(rows.length)}>
            ＋ Add item
          </button>
        </>
      )}
    </div>
  );
}
export function ItemEditor({
  rows,
  cats,
  index,
  initial,
  currency,
  locale,
  cancel,
  commit,
  remove,
}: Common & {
  index: number;
  initial: string;
  currency: string;
  locale: string;
  cancel: () => void;
  commit: (r: SplitRow, next: boolean) => void;
  remove: () => void;
}) {
  const row = rows[index],
    item = readItem(row?.memo);
  const [amount, setAmount] = useState(row?.amount ?? '');
  const [name, setName] = useState(item?.name ?? '');
  const [tags, setTags] = useState(item?.tags ?? '');
  const [note, setNote] = useState(item?.note ?? row?.memo ?? '');
  const [id, pick] = useState(row?.categoryId || rows.at(-1)?.categoryId || initial || cats[0]?.id);
  const dirty = useDirty({ amount, name, tags, note, id });
  const cat = cats.find((c) => c.id === id);
  const memo =
    'Item ' +
    (index + 1) +
    ': ' +
    (name.trim() || cat?.name) +
    (tags.trim() ? '\nTags: ' + tags.trim() : '') +
    (note.trim() ? '\nNote: ' + note.trim() : '');
  const title = row ? 'Edit item' : 'Item ' + (index + 1);
  function keep(next: boolean) {
    if (!cat || memo.length > 120 || !(Number(amount.replace(',', '.')) > 0)) return;
    commit({ amount, categoryId: cat.id, memo, key: row?.key ?? 0 }, next);
  }
  const quick = cats.slice(0, 4);
  if (cat && !quick.includes(cat)) quick[3] = cat;
  const blank = !row && !amount && !name && !tags && !note;
  return (
    <EntryPad
      title={title}
      types={<b>{title}</b>}
      mode="expense"
      currency={currency}
      locale={locale}
      amount={amount}
      expression=""
      setAmount={setAmount}
      summary=""
      attachment=""
      attach={() => {}}
      details={() => {}}
      busy={false}
      dirty={dirty}
      cancel={cancel}
      action={row ? 'Save item' : 'Add and next'}
      save={() => keep(!row)}
      error={
        !cat
          ? 'Choose a category'
          : memo.length > 120
            ? 'Shorten the item details by ' + (memo.length - 120) + ' characters.'
            : undefined
      }
      line={{
        blank,
        done: () => (blank ? cancel() : keep(false)),
        fields: (
          <div className="item-fields">
            <input
              aria-label="Item tags"
              placeholder="# Tags"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
            />
            <input
              aria-label="Item note"
              placeholder="Note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            {row && (
              <button type="button" aria-label="Remove item" onClick={remove}>
                <Trash2 size={20} />
              </button>
            )}
          </div>
        ),
      }}
      chips={null}
    >
      <input
        aria-label="Item name"
        placeholder="Item name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="item-cats">
        {quick.map((c) => {
          const Icon = categoryIcon(c.iconKey);
          return (
            <button type="button" key={c.id} aria-pressed={id === c.id} onClick={() => pick(c.id)}>
              <Icon size={15} />
              {c.name}
            </button>
          );
        })}
        <label>
          All categories ⌄
          <select aria-label="Item category" value={id} onChange={(e) => pick(e.target.value)}>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </EntryPad>
  );
}
