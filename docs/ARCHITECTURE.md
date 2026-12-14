# PocketLedger architecture and decisions

Source documents: *PocketLedger Product Specification v1.0*, *Credit Cards & Debt Management Module*, and *Additional Requirements v1.2 (Debt, Google Sheets Backup & Personal Deployment)*. Where they differ, the later document wins unless it would weaken data integrity.

## Layers

| Layer | Folder | Rule |
|---|---|---|
| Domain | `src/domain` | Pure functions and types. No React, no Dexie (enforced by ESLint `no-restricted-imports`). Every money rule lives here and is unit-tested. |
| Persistence / use cases | `src/data` | Dexie schema, versioned migrations, repository functions. Each multi-record write is one IndexedDB transaction. |
| App | `src/app` | Live ledger provider (one read of all tables, derived with domain functions), UI state (sheets, toasts, confirms), shell. |
| Presentation | `src/components`, `src/features` | Screens never compute balances, totals or rates themselves; they call domain functions. UI may not import `dexie` directly. |

## Accounting model: double-entry underneath, ordinary screens on top

PocketLedger keeps true double-entry books for one person's money, and hides them. The screens still say *expense*, *income*, *transfer* and *payment*; underneath, every transaction is a **journal entry** whose **lines** (postings) are debits and credits that must be equal.

- **Money** is an integer count of minor units plus an ISO 4217 code. Precision comes from an explicit exponent table (USD 2, JPY 0, BHD 3, ...). Input is parsed with string arithmetic; extra decimals are rejected, never rounded. Decimal strings for display are exact.
- **Chart of accounts (personal finance only).**
  - *Your accounts* are the asset and liability accounts: bank, cash and investments; credit cards and loans.
  - *Categories* are the income and expense accounts. Archiving hides a category; nothing ever deletes one, so no line is orphaned.
  - *Equity* is three hidden system accounts used only as the balancing side: **Opening balances**, **Balance adjustments**, **Currency exchange**. People never choose them.
  - Deliberately left out: invoices, receivables/payables, depreciation, accruals, tax ledgers, business entities, manual journal screens.
- **Sign convention.** A line is a signed integer: debit `+`, credit `−`. Assets and expenses grow with debits; liabilities, income and equity grow with credits. So an account's balance is simply the **sum of its lines**: positive for money you have, negative for money you owe, and net worth is the sum of account balances.
- **The rule.** An entry has at least two lines, no zero lines, and its lines sum to exactly zero **in every currency**. `assertBalanced` runs inside every builder, so an unbalanced entry can't reach the database; the backup importer and the in-app *Books check* re-verify stored data.
- **Balances are never stored.** They are sums of lines. The opening balance is an *opening* entry (account vs. Opening balances) dated on the account's start date, kept in step with the account form.
- **Entries** have a kind (`income`, `expense`, `transfer`, `refund`, `adjustment`, `opening`), a status (`posted`, `pending`, `void`), a calendar date and a soft-delete timestamp. Deleting, restoring or editing an entry always applies to all of its lines at once, so a transfer can never lose a side.

| Event | Debit | Credit | Result |
|---|---|---|---|
| Opening balance $1,000 in checking | Checking 1,000 | Opening balances 1,000 | balance starts at $1,000 |
| Salary $2,000 | Checking 2,000 | Salary 2,000 | income +2,000 |
| Card purchase $80 | Groceries 80 | Visa 80 | spending +80, card debt +80, bank unchanged |
| Card payment $200 | Visa 200 | Checking 200 | bank −200, debt −200, debt repaid +200, **no expense line, so no second expense** |
| Interest $25 / fee on a card | Interest charges / Fees & charges 25 | Visa 25 | expense +25, debt +25 |
| Refund $40 to the card | Visa 40 | Shopping 40 | spending −40 in that category, debt −40, **never income** |
| Loan payment $150 = $120 principal + $30 interest | Car loan 120, Interest charges 30 | Checking 150 | only the interest is spending |
| Transfer $300 with a $2 fee | Savings 300, Fees & charges 2 | Checking 302 | only the fee is spending |
| $100 → €92 between your accounts | Currency exchange $100; Euro savings €92 | Checking $100; Currency exchange €92 | each currency balances on its own; currencies are never added |
| Split purchase $60 | Groceries 40, Household 20 | Checking 60 | one debit per category |
| Reconciliation −$12.34 | Balance adjustments 12.34 | Checking 12.34 | never income or spending |

- **Splits** are simply several category lines; parts must sum exactly to the total (validated before building).
- **Refunds** credit the purchase's category and can never add up to more than the original purchase.

## Reporting policy (also shown in the app)

- Reports use the transaction date (a calendar date with no time). Only posted entries count.
- Every figure is read from category lines, so it can be traced line by line. **Income**: credits to income categories. **Spending**: debits to spending categories minus refunds (credits to them), with each refund counted in its own date and category. Transfers, payments, opening balances and adjustments never touch an income or spending category, so they can't leak into income or spending. **Net cash flow** = income − spending. **Savings rate** = net cash flow ÷ income, shown as *N/A* with no income and allowed to go negative.
- Transfers, debt payments' principal and adjustments are never income or spending. *Moved to savings* (net transfers into savings accounts) and *Debt repaid* (principal paid from asset accounts into cards/loans) are shown as separate, labelled metrics.
- Amounts in different currencies are never added together. FX conversion with dated rate snapshots is Release 1.2.

## Debt rules

- **Credit utilization** = owed ÷ credit limit, per card. *Unavailable* (not 0%, not a crash) when the limit is missing or zero. **Overall utilization** = total owed on cards with a limit ÷ total of those limits; cards without a limit are excluded and counted. Credit-limit changes are kept as dated history.
- **Statements** are separate records (closing date, balance, minimum, due date, interest and fees for reference). New statements never overwrite old ones.
- **Statement status** comes only from posted payments explicitly linked to the statement (a transfer entry whose destination line is on that card): *Paid* (linked payments ≥ balance), *Overdue* (past due and payments made by the due date < minimum), *Partially paid*, *Payment due* (within the reminder window), *Upcoming*. A zero card balance alone never marks a statement paid.
- **Reminders** (in-app): unpaid statements; otherwise an *estimated* date from the card's due day; loans step from the next payment date by frequency, with each recorded payment covering one installment, so late payments still count.

## Data model (backup schema v5, database v7)

`accounts` (no stored balance; optional `debt` profile: last 4 digits only, credit-limit history, APR in basis points, minimum payment, due/closing days, loan terms, interest method), `entries` (journal entry headers), `postings` (lines: entry id, ledger kind `account`/`category`/`equity`, ledger id, signed amount, currency, role `principal`/`fee`/`interest`/`fx`, memo), `categories` (fixed `sys-*` ids for built-ins; `systemKey` for interest/fees), `statements`, `budgets`, `goals`, `goalContributions`, `savedFilters`, `recurring`, `holdings` (what an investment account holds), `settings`, `meta`, `backupLog`. All ids are UUIDs except built-in categories and the three equity ids (`eq-opening`, `eq-adjustments`, `eq-fx`). Timestamps are ISO; `updatedAt` on every change.

**Migrations**: Dexie versions are append-only (`this.version(n).stores(...).upgrade(...)`). Backups carry `formatVersion` and `schemaVersion`; older backups are migrated on import, newer ones are refused.

**v1 → v2 (single-entry → double-entry).** `migrateV1` (pure, in `src/domain/legacy`) converts in one pass, used both by the Dexie upgrade (inside the upgrade transaction, so a failure rolls back and leaves v1 data untouched) and by the backup importer:
- the opening-balance field becomes an *opening* entry;
- each single record keeps its id and becomes one entry (split rows become category lines);
- each linked transfer group becomes one entry with the group's id; legs deleted together stay deleted, and a fee removed by an earlier edit stays removed;
- a record that can't be read as a proper transfer or purchase (never produced by the app) becomes an adjustment for the same amount with a note, so no money is dropped.
Tests prove on a fixture covering every v1 case, in fake IndexedDB and in real Chromium, that every balance and report figure is unchanged.

## Backups

- JSON backup with every table, counts and a SHA-256 checksum of the canonical data.
- Optional password protection: AES-256-GCM with a PBKDF2-SHA-256 key (600,000 iterations), browser Web Crypto only. The password is never stored. Wrong passwords and tampering are detected.
- Import validates format, version, checksum and full ledger integrity before changing anything: every entry must balance per currency and have the shape its kind requires (for example, a purchase must credit one account and debit spending categories), every line must point at an existing account, category or equity account in the right currency, and links (refunds, statements, one opening balance per account) must hold. Restore replaces all data in one transaction, after a typed confirmation. Merge is deliberately not offered yet.
- CSV export is the journal: one row per line with Debit and Credit columns, the transaction id on every row, line type (Asset, Liability, Income, Expense, Equity), currency codes, and a formula-injection guard. A pivot by account or category reproduces every balance and total.

## Decisions and assumptions

1. **New codebase.** The earlier *Money hub* single-file app stores floats in Claude's cloud storage and has no accounts or liabilities, so it couldn't become this spec's architecture without being replaced anyway. It is left untouched and working. An importer for its backups is planned with goals (1.1).
2. **Navigation**: Home · Transactions · Analytics · Budget · More (v1.2 suggestion). Goals will live in Budget; debt screens live under More with a Home card, so no extra tabs.
3. **Calendar dates** for transactions; the chosen time zone only decides what "today" is. This removes time-zone and daylight-saving drift by design.
4. **Pending** entries are excluded from cleared balances and reports; account pages also show the balance including pending.
5. **Archived accounts** keep counting in totals and history; they are hidden from new entries.
6. **Entries before an account's opening date are rejected**, because they would double count the opening balance.
7. **Deleting a purchase that has refunds is blocked** until the refunds are removed.
8. **Statement interest/fee fields are informational.** The charge itself is recorded once, as an expense, so it is never counted twice.
9. **Restore is replace-only** for now; merge needs duplicate detection and conflict rules first.
10. **Google Sheets sync and Drive backups go through your own Apps Script, not OAuth** (since 0.3.0; signed requests since 0.4.0). An iPhone home-screen app can't keep a Google sign-in, and there is no server. One secret per person, generated by the app (260 bits), is kept in your password manager and in the script's Script properties (`PL_SECRET`), never in code or this repository. Each device holds it only as a non-extractable HMAC key and signs every request (HMAC-SHA-256 over timestamp, nonce and payload hash); the script checks the signature, a ±5-minute window and nonce replay before reading or changing anything. Changing the secret locks out lost devices. Trade-offs, stated in the setup guide: one shared secret rather than per-device tokens, and browser storage is not a vault. Each sheet belongs to one data set (a random ID carried in backups), so different data is never merged.
11. **Double-entry, kept simple.** One journal entry per real-world event (not one per account), equity used only as a hidden balancing side, and no new screens beyond a collapsed *How it's recorded* panel on each transaction and a *Books check* page under More. Fees and interest in a transfer post to the built-in Fees & Interest categories so debt reports can find them.
12. **Launch splash: the whole animation when you open the app; nothing when you come back.**
    - **Where it lives:** `index.html` holds the markup, CSS and two tiny scripts, so the splash paints before the app's JavaScript loads.
    - **The logo:** the app icon's exact shapes, from `src/brand/pocketledger-icon.svg` (measured from `public/pwa-512.png`).
    - **The writing effect:** two strokes in the tile's colour cover the P and pull back along it (`stroke-dashoffset`): the stem, then the bowl. No masks are needed, and the finished frame is the plain icon.
    - **Opening vs coming back:** a flag in `sessionStorage` tells them apart. It survives reloads (iOS reloading a paused app, Update now) but not closing the app.
    - **Opening the app:** the whole sequence plays (1.84 s), then the splash fades into Home. In the home-screen app, a leftover screen address is dropped.
    - **Coming back:** no splash, and the same screen, scrolled to where you were. The screen is restored too if iOS reloads the app at its start address.
    - **Theme and motion:** the chosen theme is read from `localStorage` before the first paint. Reduced motion shows the finished logo, still, only until the app is ready.
    - **Startup failures:** the database is opened explicitly, so a storage failure goes straight to the error screen instead of waiting forever.
13. **Zoom stays at 100%, like a native app** (0.6.1). iPhone ignores the viewport's `user-scalable=no` for pinching, so three things work together: `touch-action: pan-y` on every element (fingers scroll up and down but can't pinch or double-tap zoom; only chip rows, charts and tables scroll sideways, and the page itself never drifts left or right, 0.8.1), a script at the top of `index.html` that cancels iPhone's pinch gestures and any two-finger move before the app has loaded, and form fields of at least 16 px, so tapping one never zooms in. One-finger scrolling and taps are untouched. iPhone's own Accessibility › Zoom still works, as it does in any app.
14. **Recurring rules only propose; you confirm** (0.8.0). A rule (bill, subscription, paycheck, transfer or card payment) never writes to the journal by itself. A due date appears under *Bills & recurring* and on Home; confirming it records one ordinary entry through the same validation and balance check as anything added by hand, and marks that date handled, both in one database transaction. Skipping records nothing and can be undone. Rules are stored in their own table (`recurring`, database v6, backup schema v4), travel in backups and the Google Sheet (tab *Recurring Rules*), and older backups restore with none. Deleting a rule leaves the entries it created. Only a rule's start date and kind are locked once it has history, so past dates always mean the same thing.
15. **The payoff planner is a pure estimate** (0.8.0). `src/domain/payoff.ts` projects avalanche, snowball or your own order from recorded balances, rates and minimums (interest = balance × APR ÷ 12 each month, the same total paid every month, freed minimums rolling over). It reads the ledger and writes nothing; rates and minimums you type into the planner are only for trying things out. Every figure is labelled an estimate.
16. **Reconciling counts pending items only when you say they cleared** (0.9.0). Balances count posted entries only, so a charge your bank has already posted but you still hold as pending used to be absorbed into an adjustment and then counted again when it was marked posted. The reconcile sheet now shows the difference before saving, lists pending entries with an *already cleared at my bank* tick, marks those posted and records an adjustment only for what is left, all in one transaction. A pending entry can also be marked cleared from its detail. A card statement is checked against the books as of its closing date (matches, or differs by X); interest or fees on the statement that aren't recorded can be posted in one tap as an expense dated the statement date and linked to it, once.
17. **History is recomputed, never stored** (0.9.1). The net worth chart (Analytics) and the total-owed chart (Debt overview) call `wealthHistory` in `src/domain/history.ts`, which sums journal lines up to each month's last day (today for the current month). Posted entries only, one currency at a time, and an account that didn't exist yet adds nothing, so past months are always consistent with what the books say now, and editing an old entry changes the past honestly. Each chart has a spoken description and a table view.
18. **Each currency is reported on its own; suggestions are read, not stored** (0.10.0). Analytics gets a currency picker when accounts exist in more than one currency; every figure, chart and list is that currency only, and nothing is converted or added across currencies (there are no dated exchange rates to do that honestly). The merchant and payer fields suggest names you have used before (`src/domain/merchants.ts`), most used first, with case and spacing merged, deleted and void entries ignored. When a typed name matches, a one-tap *Use <category>* hint shows the category it is most often filed under; it never changes the category by itself, and split entries don't count toward the usual category.
19. **Holdings are notes about value, not money movement** (0.11.0). Every investment account is tracked the same way: a list of holdings, each with units (stored as whole millionths), the total paid (cost) and what it's worth now with the date of that value. Gain is value minus cost. Holdings live in their own table (`holdings`, database v7, backup schema v5, sheet tab *Holdings*) and never create journal lines; putting money in or taking it out is still an ordinary transfer. Net worth keeps using the account's recorded balance. When the holdings add up to something different, the account page says so and offers one tap to record the gap as a balance adjustment (never income or spending), so you decide when the books follow the market. Deleting an account removes its holdings; sample-data removal and *erase everything* do too.
20. **Hardening** (0.11.1). (a) A loan's reminder only moves to the next installment when payments cover the loan's minimum payment; smaller payments add up and the reminder shows what is left (loans with no minimum recorded still count each payment). (b) Restoring a deleted entry (Undo or *Recently deleted*) is checked like adding one: a refund can't return before its purchase, can't refund more than the purchase, and an entry whose account or statement is gone is refused with a plain sentence, all before anything changes. (c) The error screen offers *Save a copy of my data first* when the problem isn't the storage itself. (d) Before the database is upgraded to a newer shape, `src/data/upgradeSnapshot.ts` keeps one automatic copy of the old data as an ordinary backup file in a second database (Google connection details and sync bookkeeping are never copied; *erase everything* removes it); it can be downloaded from Backup & sync and restored like any backup. It never blocks the upgrade. (e) `.github/workflows/ci.yml` runs the same checks as the deploy plus the Playwright browser tests (iPhone and desktop sizes) on every pull request.
21. **Reliability hardening** (0.11.2). (a) An account that a recurring rule uses (as the account, or as a transfer's destination) can't be deleted: the screen and the data layer both say which rules to edit or delete first, and no rule is ever removed silently. (b) *Remove sample data* also detaches goal contributions from the sample transfers it deletes (`entryId` becomes null; amount, date and goal stay), all in one transaction. The plan check now rejects a non-null contribution link to an entry that doesn't exist; a cleared link is fine; backups made before this fix have dangling links cleared on import rather than refused. (c) Reconciling re-checks, inside its transaction, that every ticked entry exists, is pending, isn't deleted and touches the account being reconciled; otherwise nothing at all changes. (d) An encrypted backup's settings are checked before any key work: PBKDF2 with SHA-256 and AES-GCM only, 100,000 to 2,000,000 rounds (every released version wrote 600,000), a 16-byte salt, a 12-byte IV, and ciphertext that decodes and is at least 16 bytes. Anything else is refused with a plain sentence, so a crafted file can't make the phone grind. (e) The Apps Script keeps used request IDs in Script Properties (`nonce.xx`, grouped by their first two characters, pruned after 11 minutes) instead of the cache, which Google may clear early. Requests already run inside the script lock, so concurrent requests and multiple devices are serialised; a full group answers `busy` instead of forgetting an ID still in its window. The signature, 5-minute clock check and revision-based idempotency are unchanged.
## Testing

- Unit tests for every accounting rule in the three documents (money parsing/precision, dates incl. leap years and month ends, balances, transfers, cards, refunds, loans, splits, reports, utilization, statements, reminders), the exact debit/credit lines of each kind of entry, refusal of unbalanced entries, and a randomised test (20 seeds × 500 operations across six accounts and three currencies) checking that every entry balances, the accounting equation holds, and balances match an independent replay.
- Integration tests on IndexedDB (fake-indexeddb): atomic writes and rollbacks, opening balances kept in step with the account, transfer edits/deletes as one entry, the in-place v1 → v2 database upgrade, backup round trips (plain, encrypted, and v1 files), rejection of malformed, tampered, newer or unbalanced files without touching existing data.
- Component tests (React Testing Library) for the entry sheet: inline validation that keeps input, no double submission, the exact debit/credit lines saved for a purchase and a transfer, split totals.
- End-to-end tests (Playwright) on iPhone and desktop viewports: dashboard totals reconcile after reload with no external or non-GET requests, refunds, transfer edit/delete, the debit/credit panel and Books check, a real v1 database upgraded in the browser, encrypted backup into a clean install, offline use, no sideways scrolling.

## Roadmap

| Stage | Scope |
|---|---|
| Next: debt stages | Payoff planner (done in 0.8.0). Still to do: debt analytics from recorded history, interest-charge shortcut from statements, local notifications where permitted. |
| Release 1.1 | Budgets and savings goals (done: the Budget tab; refunds reduce spending, no rollover, contributions optionally recorded as transfers). Recurring rules with confirmations and upcoming bills (done in 0.8.0). Next: Money hub importer. |
| Cloud sync & recovery | Release 1 (0.4.0, done): signed requests, data set IDs, confirm before download, pause, sync history, recovery copies, sheet check and Sync Metadata. Release 2: weekly and monthly Drive snapshots with download-and-validate verification and backup statuses. Release 3: restore preview with counts and an older-than-latest warning. Release 4: safety backup before migrations, stale-sync and backup warnings, storage info, diagnostics export. |
| Release 1.2 | Investments, net-worth history, multi-currency conversion with dated rates, advanced reports. |
