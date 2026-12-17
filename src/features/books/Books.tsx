import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, Page } from '@/components/ui';
import { checkBooks } from '@/domain/journal';
import { buildItems } from '@/features/transactions/items';

/**
 * Proof that the books balance, in plain words: every stored transaction is
 * re-checked, and net worth is rebuilt from opening balances, income and
 * spending to show it matches what the accounts say.
 */
export function Books() {
  const L = useLedger();
  const fmt = useFmt();
  const report = useMemo(() => checkBooks(L.fullState), [L.fullState]);
  const names = useMemo(() => new Map(buildItems(L, { includeDeleted: true }).map((i) => [i.entry.id, `${i.title} · ${fmt.date(i.date, 'short')}`])), [L, fmt]);

  return (
    <Page title="Books check" back="/more">
      <Card>
        <div className="flex items-start gap-3">
          {report.ok
            ? <CheckCircle2 className="mt-0.5 size-6 flex-none text-good" aria-hidden />
            : <AlertTriangle className="mt-0.5 size-6 flex-none text-bad" aria-hidden />}
          <div>
            <p className="font-semibold">{report.ok ? 'Your books balance' : 'Something doesn’t add up'}</p>
            <p className="muted mt-1 text-sm">PocketLedger uses double-entry bookkeeping. Every transaction records where money came from and where it went, and the two sides must be equal, so money can’t appear or vanish by mistake. This page re-checks everything stored on this device.</p>
          </div>
        </div>
      </Card>

      {!report.currencies.length && <Card><p className="muted text-sm">Nothing recorded yet.</p></Card>}

      {report.currencies.map((c) => {
        const cur = c.currency;
        const accountsSay = L.totals.get(cur)?.netWorth ?? 0;
        const parts: [string, number][] = [
          ['Opening balances', c.openingMinor],
          ['Income', c.incomeMinor],
          ['Spending', -c.spendingMinor],
          ['Balance adjustments', c.adjustmentsMinor],
          ['Currency exchange', c.exchangeMinor],
        ];
        return (
          <Card key={cur} title={report.currencies.length > 1 ? `Proof in ${cur}` : 'Proof'}>
            <dl className="tnum flex flex-col gap-1.5 text-[15px]">
              {parts.filter(([k, v]) => v !== 0 || k === 'Opening balances' || k === 'Income' || k === 'Spending').map(([k, v]) => (
                <div key={k} className="row"><dt className="muted">{k}</dt><dd>{fmt.money(v, cur, { signDisplay: 'exceptZero' })}</dd></div>
              ))}
              <div className="row border-t border-line pt-2 font-semibold"><dt>Net worth</dt><dd>{fmt.money(c.netWorthMinor, cur)}</dd></div>
              <div className="row text-[14px]">
                <dt className="muted">Your accounts add up to</dt>
                <dd className={accountsSay === c.netWorthMinor ? 'text-good' : 'text-bad'}>{fmt.money(accountsSay, cur)} {accountsSay === c.netWorthMinor ? '✓' : '✗'}</dd>
              </div>
            </dl>
            <p className="muted mt-3 text-[13px]">Checked {c.transactions} transaction{c.transactions === 1 ? '' : 's'} and {c.openings} opening balance{c.openings === 1 ? '' : 's'}: debits {fmt.money(c.debitsMinor, cur)} {c.debitsMinor === c.creditsMinor ? '=' : '≠'} credits {fmt.money(c.creditsMinor, cur)}. Pending and deleted entries are left out, as everywhere else.</p>
          </Card>
        );
      })}

      {!report.ok && (
        <Card title="What’s wrong">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {report.unbalanced.map((id) => <li key={id}>{names.get(id) ?? 'An entry'} doesn’t balance.</li>)}
            {report.orphanLines > 0 && <li>{report.orphanLines} line{report.orphanLines === 1 ? '' : 's'} point to an account or category that no longer exists.</li>}
          </ul>
          <p className="muted mt-2 text-[13px]">The app never saves an unbalanced entry, so this points to damaged storage. Export a backup now, then restore your most recent good backup.</p>
        </Card>
      )}
    </Page>
  );
}
