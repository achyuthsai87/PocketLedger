import { useState } from 'react';
import { Link } from 'react-router';
import { useLedger } from '@/app/ledger';
import { Card, Page, Segmented } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { parseMoneyInput, toInputString } from '@/domain/money';
import { isISODate } from '@/domain/dates';
import { accountBalance } from '@/domain/ledger';
import { getDb } from '@/data/db';
import { createAccount, addTransfer } from '@/data/repo';
import { useUI } from '@/app/ui';

export function DueLoans() {
  const L = useLedger();
  return (
    <>
      {L.state.accounts
        .filter((a) => !a.isArchived && a.iou?.due && isISODate(a.iou.due) && a.iou.due <= L.today && L.balances.get(a.id))
        .map((a) => (
          <Link key={a.id} className="card block text-warn" to="/people">
            {a.name} · {a.accountType === 'other_asset' ? 'Collection' : 'Repayment'} due {L.fmt.date(a.iou!.due!)}
          </Link>
        ))}
    </>
  );
}

export function People() {
  const L = useLedger();
  const { toast } = useUI();
  const [person, setPerson] = useState('');
  const [mode, setMode] = useState<'lend' | 'borrow'>('lend');
  const [target, setTarget] = useState('');
  const [cash, setCash] = useState('');
  const [amount, setAmount] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const people = L.state.accounts.filter((a) => a.iou && !a.isArchived);
  const loan = people.find((a) => a.id === target);
  const accounts = L.state.accounts.filter(
    (a) =>
      !a.isArchived &&
      ['checking', 'cash', 'savings'].includes(a.accountType) &&
      (!loan || a.currencyCode === loan.currencyCode),
  );
  const bank = accounts.find((a) => a.id === cash) ?? accounts[0];
  const cur = bank?.currencyCode ?? loan?.currencyCode ?? L.base;
  async function save() {
    if (!bank || busy) return;
    setError('');
    setBusy(true);
    try {
      const parsed = parseMoneyInput(amount, cur, L.settings.locale);
      if (!parsed.ok || !parsed.minor) throw Error('Enter a positive amount.');
      if (target && !loan) throw Error('Choose an open loan.');
      if (!loan && (!person.trim() || (due && !isISODate(due)))) throw Error('Check the name and due date.');
      const db = getDb();
      await db.transaction(
        'rw',
        [db.accounts, db.entries, db.postings, db.categories, db.statements],
        async () => {
          const lend = loan ? loan.accountType === 'other_asset' : mode === 'lend';
          if (loan) {
            const balance =
              accountBalance(
                loan,
                { entries: await db.entries.toArray(), postings: await db.postings.toArray() },
                { asOf: L.today },
              ) ?? 0;
            if ((lend ? balance : -balance) < parsed.minor)
              throw Error('Repayment exceeds the outstanding balance.');
          }
          const id =
            loan?.id ??
            (await createAccount(
              db,
              {
                name: person.trim(),
                accountType: lend ? 'other_asset' : 'other_debt',
                currencyCode: cur,
                openingBalanceMinor: 0,
                openingDate: L.today,
              },
              { iou: due ? { due } : {} },
            ));
          const out = loan ? !lend : lend;
          await addTransfer(db, {
            fromAccountId: out ? bank.id : id,
            toAccountId: out ? id : bank.id,
            date: L.today,
            amountMinor: parsed.minor,
            notes: loan ? 'IOU repayment' : lend ? 'Money lent' : 'Money borrowed',
          });
        },
      );
      setTarget('');
      setAmount('');
      setPerson('');
      setDue('');
      toast('Transfer recorded');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record this transfer.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page title="People & IOUs" back="/more">
      <Card title={loan ? 'Repayment · ' + loan.name : 'New IOU'}>
        <div className="space-y-3">
          {!loan && (
            <>
              <Segmented
                label="Direction"
                value={mode}
                onChange={setMode}
                options={[
                  { label: 'I lent', value: 'lend' },
                  { label: 'I borrowed', value: 'borrow' },
                ]}
              />
              <label className="block">
                Person
                <input
                  className="input"
                  maxLength={40}
                  value={person}
                  onChange={(e) => setPerson(e.target.value)}
                />
              </label>
              <label className="block">
                Due date · optional
                <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
              </label>
            </>
          )}
          <label className="block">
            Linked account
            <select
              className="input"
              value={bank?.id ?? ''}
              onChange={(e) => {
                setCash(e.target.value);
                setAmount('');
              }}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currencyCode}
                </option>
              ))}
            </select>
          </label>
          <MoneyField currency={cur} value={amount} onChange={setAmount} label="Amount" />
          <p className="muted text-sm">
            Records a transfer today. Each IOU has its own account and history. Due dates appear on Home.
          </p>
          {!bank && <p>Add a cash or bank account in {cur} first.</p>}
          {error && <p role="alert">{error}</p>}
          <button className="btn btn-primary w-full" disabled={busy || !bank} onClick={save}>
            {loan ? 'Save repayment' : 'Record IOU'}
          </button>
          {loan && (
            <button
              className="btn"
              onClick={() => {
                setTarget('');
                setAmount('');
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </Card>
      {people.map((a) => {
        const balance = L.balances.get(a.id) ?? 0;
        return (
          <Card
            key={a.id}
            title={a.name}
            action={
              <Link className="text-accent" to={'/accounts/' + a.id}>
                History
              </Link>
            }
          >
            <p>
              {balance === 0
                ? 'Settled'
                : (balance > 0 ? 'Owes you ' : 'You owe ') + L.fmt.money(Math.abs(balance), a.currencyCode)}
            </p>
            {!!balance && a.iou?.due && isISODate(a.iou.due) && <p>Due {L.fmt.date(a.iou.due)}</p>}
            {!!balance && (
              <button
                className="btn mt-2"
                onClick={() => {
                  setTarget(a.id);
                  setError('');
                  setAmount(toInputString(Math.abs(balance), a.currencyCode));
                  document.getElementById('main')?.scrollTo(0, 0);
                }}
              >
                Record repayment
              </button>
            )}
          </Card>
        );
      })}
    </Page>
  );
}
