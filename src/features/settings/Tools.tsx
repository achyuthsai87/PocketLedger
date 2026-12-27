import { compressReceipt, receiptError } from '../transactions/Receipt';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useLedger } from '@/app/ledger';
import { deviceTools, useTools, updateTools } from '@/app/deviceTools';
import { useUI } from '@/app/ui';
import { Page, Card } from '@/components/ui';
import { readCapture } from '@/domain/capture';
import { fetchRate, convertMinor } from '@/app/rates';
import { balancesByAccount } from '@/domain/ledger';
import { isISODate } from '@/domain/dates';

const links = [
  ['Accounts', '/accounts'],
  ['People & IOUs', '/people'],
  ['Bills', '/recurring'],
  ['Analytics', '/analytics'],
  ['Categories', '/categories'],
  ['Capture', '/capture'],
  ['Debt', '/debt'],
  ['Settings', '/settings'],
] as const;
export function Shortcuts() {
  const { shortcuts } = useTools();
  return shortcuts?.length ? (
    <div className="flex flex-wrap gap-2">
      {links
        .filter(([, path]) => shortcuts.includes(path))
        .map(([name, path]) => (
          <Link key={path} to={path} className="chip">
            {name}
          </Link>
        ))}
    </div>
  ) : null;
}
export function Capture() {
  const [params] = useSearchParams();
  const { openSheet } = useUI();
  const [text, setText] = useState((params.get('text') ?? '').slice(0, 8000));
  const [photo, setPhoto] = useState('');
  const [status, setStatus] = useState('');
  const share = params.get('share');
  useEffect(() => {
    if (!share) return;
    const channel = new MessageChannel();
    channel.port1.onmessage = async (e) => {
      if (!e.data?.image && !e.data?.text) {
        setStatus('Share expired or too large. Choose a photo below.');
        return;
      }
      setText(e.data.text);
      if (e.data.image)
        try {
          setPhoto(await compressReceipt(e.data.image));
        } catch (error) {
          setStatus(receiptError(error));
        }
    };
    const timer = setTimeout(
      () => navigator.serviceWorker?.controller?.postMessage({ receiptToken: share }, [channel.port2]),
      0,
    );
    return () => {
      clearTimeout(timer);
      channel.port1.close();
    };
  }, [share]);
  const suggestion = readCapture(text);
  return (
    <Page title="Quick capture" back="/tools">
      <Card title="Review a purchase">
        {status && <p role="status">{status}</p>}
        {photo && <img className="max-h-32" alt="Shared receipt" src={photo} />}
        <label>
          Paste receipt text or a payment notification
          <textarea className="input" maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="muted my-3 text-sm">
          Only suggestions go into the form. Verify the account, date, currency and amount before saving.
        </p>
        <button
          className="btn btn-primary"
          onClick={() =>
            openSheet({
              kind: 'entry',
              init: {
                mode: 'expense',
                receipt: photo || undefined,
                showReceipt: !!photo,
                ...suggestion,
                merchant: (params.get('merchant') || suggestion.merchant).slice(0, 80),
                amount: (params.get('amount') || suggestion.amount).slice(0, 24),
              },
            })
          }
        >
          Review expense
        </button>
        <button
          className="btn"
          onClick={() => openSheet({ kind: 'entry', init: { mode: 'expense', showReceipt: true } })}
        >
          Scan receipt
        </button>
      </Card>
      <Card title="Apple Shortcuts & app links">
        <p className="text-sm">
          Use a Wallet transaction trigger where supported. URL-encode the merchant and amount, then use Open URLs
          with this template. The same link works with Android automation. Details in a link can remain in browser
          history.
        </p>
        <input
          readOnly
          aria-label="Capture link"
          className="input mt-3"
          value={location.origin + location.pathname + '#/capture?amount=12.50&merchant=Example'}
          onFocus={(e) => e.target.select()}
        />
      </Card>
    </Page>
  );
}

function changeList(list: string[] = [], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
export function Tools() {
  const L = useLedger();
  const t = useTools();
  const { toast } = useUI();
  const accounts = L.state.accounts.filter((a) => !a.isArchived);
  const [account, setAccount] = useState('');
  const [merchant, setMerchant] = useState('');
  const [category, setCategory] = useState('');
  const [rate, setRate] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const currencies = [...new Set(L.fullState.accounts.map((a) => a.currencyCode))].filter((x) => x !== L.base);
  const key = code + '/' + L.base;
  const fx = t.rates?.[key];
  function saveRate(value: number, date: string) {
    if (!Number.isFinite(value) || value <= 0 || !isISODate(date)) throw Error('Invalid rate');
    updateTools({ rates: { ...deviceTools().rates, [key]: { value, date, checked: L.today } } });
    setRate('');
  }
  async function refresh() {
    setBusy(true);
    try {
      const data = await fetchRate(key);
      saveRate(data.value, data.date);
    } catch {
      toast('Rate unavailable. Enter a rate manually.');
    } finally {
      setBusy(false);
    }
  }
  const categories = L.state.categories.filter((c) => !c.isArchived);
  const actual = balancesByAccount(L.fullState, { asOf: L.today });
  const totals = L.fullState.accounts
    .filter((a) => !a.isArchived)
    .map((a) => {
      const value = a.currencyCode === L.base ? 1 : t.rates?.[a.currencyCode + '/' + L.base]?.value;
      return value ? convertMinor(actual.get(a.id) ?? 0, a.currencyCode, L.base, value) : null;
    });
  return (
    <Page title="Shortcuts, rules & rates" back="/more">
      <p className="muted text-sm">
        These preferences stay on this device. They are separate from ledger backups.
      </p>
      <Link className="btn btn-primary" to="/capture">
        Quick capture · receipt or message
      </Link>
      <Card title="Home shortcuts">
        <div className="flex flex-wrap gap-2">
          {links.map(([name, path]) => (
            <button
              className="chip"
              aria-pressed={!!t.shortcuts?.includes(path)}
              key={path}
              onClick={() => updateTools({ shortcuts: changeList(t.shortcuts, path) })}
            >
              {t.shortcuts?.includes(path) ? '✓ ' : ''}
              {name}
            </button>
          ))}
        </div>
        <Link className="mt-3 block text-accent" to="/settings?section=appearance">
          Opening screen & tab order
        </Link>
      </Card>
      <Card title="Account cards">
        <p className="muted text-sm">Hold a Home card to change its color, logo, order or primary status.</p>
        <label>
          Primary account
          <select
            className="input"
            value={t.primary ?? ''}
            onChange={(e) => updateTools({ primary: e.target.value })}
          >
            <option value="">Last used</option>
            {accounts.map((a) => (
              <option value={a.id} key={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      </Card>
      <Card title="Favorite categories">
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <button
              className="chip"
              aria-pressed={!!t.favorites?.includes(c.id)}
              key={c.id}
              onClick={() => updateTools({ favorites: changeList(t.favorites, c.id) })}
            >
              {t.favorites?.includes(c.id) ? '★ ' : ''}
              {c.name}
            </button>
          ))}
        </div>
      </Card>
      <Card title="Merchant rules">
        <p className="muted mb-3 text-sm">
          An exact name suggests an account and category. You decide whether to apply them.
        </p>
        <label>
          Merchant
          <input className="input" maxLength={80} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        </label>
        <label>
          Pay from
          <select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Select account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Select category</option>
            {categories
              .filter((c) => c.type === 'expense')
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <button
          className="btn mt-2"
          disabled={!merchant.trim() || !account || !category}
          onClick={() => {
            updateTools({
              rules: [
                { merchant: merchant.trim(), account, category },
                ...(t.rules ?? []).filter((r) => r.merchant.toLowerCase() !== merchant.trim().toLowerCase()),
              ],
            });
            setMerchant('');
          }}
        >
          Save rule
        </button>
        {t.rules?.map((r) => (
          <div className="row" key={r.merchant}>
            <span>
              {r.merchant} · {L.accountsById.get(r.account)?.name} · {L.categoriesById.get(r.category)?.name}
            </span>
            <button className="btn" onClick={() => updateTools({ rules: t.rules?.filter((x) => x !== r) })}>
              Remove
            </button>
          </div>
        ))}
      </Card>
      <Card title="Currency estimates">
        <p>
          Estimated net balance · all active currencies ·{' '}
          {totals.includes(null)
            ? 'Missing rates'
            : L.fmt.money(
                totals.reduce<number>((s, x) => s + (x ?? 0), 0),
                L.base,
              )}
        </p>
        <p className="muted text-sm">
          Estimates use saved rates. Your ledger and balances stay in the original currency. Refresh sends only the
          currency pair to Frankfurter.
        </p>
        <label>
          Convert to {L.base}
          <select
            disabled={busy}
            className="input"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setRate('');
            }}
          >
            <option value="">Select currency</option>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        {code && (
          <>
            {fx && (
              <p>
                1 {code} = {fx.value} {L.base} · {fx.date}
              </p>
            )}
            <button className="btn" disabled={busy} onClick={refresh}>
              {busy ? 'Refreshing…' : 'Refresh rate'}
            </button>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={!!t.automatic?.includes(key)}
                onChange={() => updateTools({ automatic: changeList(t.automatic, key) })}
              />
              Refresh this rate daily when the app opens
            </label>
            <label>
              Manual rate
              <input
                className="input"
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </label>
            <button
              className="btn"
              disabled={busy || !Number.isFinite(Number(rate)) || Number(rate) <= 0}
              onClick={() => saveRate(Number(rate), L.today)}
            >
              Save rate
            </button>
          </>
        )}
      </Card>
    </Page>
  );
}
