import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, ArrowRight, Paintbrush, Pencil, Star } from 'lucide-react';
import { useUI } from '@/app/ui';
import { useTools, updateTools } from '@/app/deviceTools';
import { useContextMenu } from '@/components/ContextMenu';
import { Sheet } from '@/components/ui';
import type { Account } from '@/domain/types';
import { currencyExponent } from '@/domain/money';

export function AccountOptions({
  account,
  accounts,
  children,
}: {
  account: Account;
  accounts: Account[];
  children: ReactNode;
}) {
  const { openSheet, toast } = useUI();
  const prefs = useTools();
  const id = account.id;
  const [editing, setEditing] = useState(false);
  const style = prefs.cards?.[id] ?? { icon: '', color: '' };
  function move(step: number) {
    const ids = accounts.map((a) => a.id);
    const index = ids.indexOf(id);
    ids.splice(index, 1);
    ids.splice(index + step, 0, id);
    updateTools({ order: [...ids, ...(prefs.order ?? []).filter((x) => !ids.includes(x))] });
  }
  const { trigger, menu } = useContextMenu(
    () => [
      [
        {
          label: prefs.primary === id ? 'Clear primary' : 'Make primary',
          icon: <Star />,
          onSelect: () => {
            updateTools({ primary: prefs.primary === id ? '' : id });
            toast('Default account updated');
          },
        },
        { label: 'Edit account', icon: <Pencil />, onSelect: () => openSheet({ kind: 'account', id }) },
        { label: 'Customize card', icon: <Paintbrush />, onSelect: () => setEditing(true) },
        ...(accounts[0]?.id === id ? [] : [{ label: 'Move left', icon: <ArrowLeft />, onSelect: () => move(-1) }]),
        ...(accounts.at(-1)?.id === id
          ? []
          : [{ label: 'Move right', icon: <ArrowRight />, onSelect: () => move(1) }]),
      ],
    ],
    { label: account.name },
  );
  function change(patch: Partial<typeof style>) {
    try {
      updateTools({ cards: { ...prefs.cards, [id]: { ...style, ...patch } } });
    } catch {
      toast('Could not save this card. Check device storage.');
    }
  }
  return (
    <>
      <Link
        {...trigger}
        to={'/accounts/' + id}
        style={{ borderColor: style.color || undefined }}
        className="flex [container-type:inline-size] basis-[calc((100%_-_1rem)/_3)] min-w-0 shrink-0 snap-start flex-col gap-1 rounded-2xl border border-line bg-card px-2 py-3 active:opacity-70 sm:px-4"
      >
        {children}
      </Link>
      {menu}
      {editing && (
        <Sheet open title={account.name} onClose={() => setEditing(false)}>
          <div className="space-y-4">
            <label className="block">
              Symbol or bank initials
              <input
                className="input"
                maxLength={4}
                value={style.icon}
                onChange={(e) => change({ icon: e.target.value, logo: undefined })}
              />
            </label>
            <label className="row">
              Card color
              <input
                type="color"
                value={style.color || '#7955dd'}
                onChange={(e) => change({ color: e.target.value })}
              />
            </label>
            <label className="block">
              Bank logo from device
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="block w-full"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const image = await createImageBitmap(file);
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 64;
                    canvas.getContext('2d')!.drawImage(image, 0, 0, 64, 64);
                    image.close();
                    change({ logo: canvas.toDataURL('image/png') });
                  } catch {
                    toast('Could not read logo.');
                  }
                }}
              />
            </label>
            <label className="block">
              Minimum decimals on card
              <select
                className="input"
                value={style.digits ?? currencyExponent(account.currencyCode)}
                onChange={(e) => change({ digits: Number(e.target.value) })}
              >
                {Array.from({ length: currencyExponent(account.currencyCode) + 1 }, (_, n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <p className="muted text-sm">
              Only trailing zeros are hidden. Transactions always retain the full currency precision.
            </p>
            <button
              className="btn"
              onClick={() => change({ icon: '', color: '', logo: undefined, digits: undefined })}
            >
              Reset appearance
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
