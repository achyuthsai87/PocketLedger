# PocketLedger

**Open the app:** https://achyuthsai87.github.io/PocketLedger/ (on iPhone, open it in Safari, then Share → Add to Home Screen).

A private, offline-first personal finance app: accounts, income, spending, transfers, credit cards and loans, with balances derived exactly from what you record. Installable on iPhone, Android and desktop as a web app. No PocketLedger account or tracking. The ledger works without a server.

Underneath, it keeps **double-entry books**: every transaction is saved as debits and credits that must be equal, so money can't appear or vanish by mistake. On top, the screens stay ordinary: add an expense, income or transfer. Open any transaction's *How it's recorded* panel to see its two sides, or *More → Books check* for proof that everything balances.

**Version 0.60.0** includes five interactive Analytics views, monthly Activity charts and expandable filters, keypad-first entry with live calculations and image or PDF attachments, redesigned transaction details with editable merchant icons and pinned actions, a reorderable Home screen, interactive spending charts, Activity filters and bulk edits, a radial quick-action menu with optional tactile feedback, on-device PaddleOCR for English and Spanish, improved price matching on folded receipts, multi-photo receipt scanning, encrypted receipt recovery, double-entry core, Safe to spend that runs to your payday, a plan that shows your lowest balance ahead and a usual month, monthly budgets and savings goals, a debt payoff planner, recurring bills and income you confirm, reconciliation that handles pending items and statement checks, net worth and debt history charts, per-currency reports, PDF statements, merchant suggestions, investment holdings with gain or loss, plus optional Google Sheets sync and encrypted daily Drive backups through your own Apps Script, with every request signed (data schema v5; older data is upgraded automatically on first open). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the accounting rules, decisions and roadmap.

## Where your data lives

| What | Where |
|---|---|
| Your financial records | IndexedDB in the browser on each device: always the master copy, works offline. |
| iPhone payment alerts (optional) | A personal Cloudflare Worker stores one push subscription and up to seven days of alert times. No payment amounts, payees or account names. See [setup and limits](push-worker/README.md). |
| Google Sheet (optional) | A readable copy in **your own** Google account, kept up to date record by record. Not encrypted. |
| Google Drive (optional) | Daily encrypted backups and separate encrypted receipt files. Keep the original backup password. |
| Backup files | Files you export (optionally password-protected), saved wherever you choose. |
| App code | This repository, published to GitHub Pages. Contains no personal data, URLs, secrets or keys. |
| Sync secret (optional) | Your password manager and your script's Script properties. On each device only as a signing key that can't be read back out. |

Set up sync and Drive backups in **Settings → Backup & Sync**; the step-by-step guide is [apps-script/README.md](apps-script/README.md). Without them, browsers can clear site storage, so export backups regularly. Never commit backup or export files: `.gitignore` blocks the default file names and CI fails if a tracked file looks like one (`npm run check:data`).

## Develop

Requires Node 22+.

```bash
npm install
npm run dev          # http://localhost:5173
npm run verify       # data guard + type-check + lint + unit/integration/component tests + build
npx playwright install --with-deps webkit chromium  # once per machine or browser upgrade
npm run test:e2e     # Playwright end-to-end tests against the production build (iPhone + desktop viewports)
```

## Deploy to GitHub Pages

1. Create a repository (for example `pocketledger`) and push this project to its `main` branch.
   GitHub Pages from a **private** repository needs a paid plan (GitHub Pro); on GitHub Free the repository must be public. The published site is reachable by anyone with its URL either way, which is fine because the app holds no data.
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Pages promotes the successful same-repository PR build when its source tree matches the merge exactly. The build ID identifies the tested build. Direct pushes, manual deployments and missing or stale artifacts run full verification before deployment.
4. The app will be at `https://<your-username>.github.io/<repository>/`. Asset paths are relative and routing uses the URL hash, so any repository name works.

## Install on iPhone

Open the site in **Safari** → Share → **Add to Home Screen**. After the first load it works offline. When a new version is deployed, the app shows “A new version is ready” and updates only when you tap Reload; your data is unaffected by updates.

Data in the installed home-screen app is separate from data in a Safari tab. Use backup/restore to move data between them or between devices.

## Project layout

```
src/
  domain/      pure TypeScript finance rules: money, dates, ledger, reports, debt, validation (no UI, no database)
  data/        Dexie database, repositories (atomic use cases), backup/restore, CSV, sample data, file saving
  app/         providers (live ledger, UI state), app shell, routing, update prompt
  components/  shared UI primitives, money input, charts
  features/    screens: home, activity, analytics, budget, accounts, debt, backup, settings, onboarding, transactions
tests/         unit (domain), integration (database + backup), component (React Testing Library)
e2e/           Playwright end-to-end tests
```


## Currency views

Choose **One currency** for a single ledger, **Separate** to switch spending and plans between currencies, or **Together** for one Activity list with totals in each currency. Safe to spend always uses the selected currency. It holds back recent card purchases as soon as you record them and, with no payday set, looks at least two weeks ahead. PocketLedger never converts or adds balances across currencies.

Change these choices in Settings → Money. Hiding a currency also hides its reminders. Its history stays in the database and full backups. The active view and additional payday schedules are local preferences included in file backups. Google Sheet sync continues to share the original main currency and its payday.


## Activity shortcuts

Use **# Add tags** when adding or editing a transaction. Tap an existing tag or type a new name and tap Create or press Enter. Tap a selected tag to remove it. Use up to 12 tags of 40 characters each. Tags apply to the entire transaction, including split purchases.

Search for `#Travel` in Activity, or use **Filters → Tag** for an exact match. Combine a tag with a date range to see totals for that period. Tags are included in backups and the journal CSV.

Tap an entry for details or hold it for options. Swipe left to reveal Edit and Delete. Swipe right or tap outside to dismiss. Deleting a transfer removes both sides together after confirmation. Use Undo or Recently deleted to restore it.

### Importing transactions from another app

Open **Settings → Backup & Sync → Restore from a backup → Import from another app**. Keep the original export and save a separate PocketLedger backup first. A successful import replaces the previous undo copy and pauses connected Google Sheet sync. A failed write rolls back the entire import.

Use a complete, unencrypted SQLite export (including committed changes from any write-ahead log), a SQL dump with literal INSERT values, a CSV with headings, an Excel workbook (.xlsx), JSON, QIF, or an OFX or QFX bank file. The reader runs locally, never executes uploaded SQL, and accepts up to 16 MiB and 25,000 rows in a table. Older .xls files and web pages saved as .xls need saving as .xlsx or CSV first, for example in Google Sheets.

Choose the file, check the accounts and balances shown, and tap Import. Which table holds the transactions, which column is which, and which accounts and categories they belong to are worked out from the file. Common date styles, timestamps, currency symbols, thousands separators and decimal commas are read. You are asked one plain question at a time, and only when the file can be read two ways: whether 03/04/2026 is in March or April, how much 1,250 is, what an unfamiliar type means, which currency $ is, or whether amounts without a sign were spent or received. If something was still read wrongly, **Something looks wrong?** lets you correct it, including the columns of an unrecognized file.

- Each account shows what kind it is: bank, savings, cash, credit card, loan or investment. This comes from the file or the account's name, and you can change it before importing. An account below zero that nothing identifies has to be answered, because a card's debt must not count as cash.
- Short titles, such as “Chai”, become the merchant or payer.
- Payments a Cashew data file repeats weekly, every two weeks, monthly, every three months or yearly go into Plan. Any other interval is listed as left out. Cashew's CSV doesn't say how often a payment repeats.
- Transfers written as two rows are joined. If the other side isn't in the file, the row becomes a balance adjustment, so the balance stays right.
- Expenses with the opposite sign from the rest become refunds.
- Pending, deleted, void and zero rows, and exact repeats of one record, are left out.
- Unused columns can be kept in each transaction's notes, under Something looks wrong?

The preview accounts for every record read: imported, joined to a transfer, or left out with its record number and reason. After saving, everything is read back and compared to the preview; any difference rolls the import back.

Optional accounts and categories tables support id and name. Account metadata supports currency, account_type (unknown types become checking), opening_date, opening_balance and balance (closing balance). Balance fields use major units unless suffixed with _minor. Use account_id, to_account_id and category_id for references. Unused categories and other tables are excluded. Transaction IDs are used for duplicate checks within the file. The importer creates new accounts and reuses active categories of matching name and type. If you already have accounts with the same names, it warns that the file may have been imported before, and offers to add them as separate accounts. If the file's own closing balances don't match its transactions, the import shows the difference and waits until you say to go ahead.

**Cashew** exports are recognized. Prefer its data file (Settings & Customization → Backups → Export Cashew Data File, a `.sql` file) over its CSV, which leaves out unpaid transactions and loan details. The two records Cashew keeps for a transfer become one transfer, balance corrections and open loans become balance adjustments, subcategories go to the notes, and each balance is checked against the sum of Cashew's paid transactions. Unpaid and upcoming transactions, settled loans, budgets and goals are left out and listed.

**Other apps recognized by their headings** follow that app's own rules: Money Manager (Realbyte), Wallet by BudgetBakers, Spendee, Monefy, 1Money, Bluecoins, Ivy Wallet, Money Lover, AndroMoney, YNAB, Actual, Mint, Monarch and Firefly III, in their English exports. Their two-record transfers are joined, including transfers between currencies when the pair is certain; opening balances and balance corrections become balance adjustments, not income or spending; subcategories go to the notes. 1Money and OFX files state closing balances, so opening balances are worked out from them. OFX account numbers are shortened to the last four digits. Any other app, or an export in another language, is worked out from its headings and contents. Use the old app's export, not its backup file.

These layouts come from the apps' own code and published exports, not from every version of each app. If an export changes, it is read like any other file.

Compare dates, counts and each balance to the original app. Check what was left out and possible repeats before importing. If the source has no closing balances, PocketLedger cannot independently verify that the file contains the full history. Keep a separate copy of unsupported data such as attachments and budgets.

## Personalizing PocketLedger

- Open **Home → Customize Home** to hide or move cards, pin individual budgets and goals in the selected currency, and choose quick actions. Use the arrows on a touchscreen or drag with a mouse. The spending calendar, category and merchant cards open the corresponding activity. Category and merchant rankings use gross purchases, with split purchases grouped separately. The calendar shows net daily spending.
- Use **Settings → Look** for the accent color, opening screen and tab next to Home. The **Hide** button masks formatted amounts on Home for the current session. This is a display preference, not a lock. Other screens, photos, input fields and exports can still show amounts.
- Open a simple expense or income and tap **Use as Home template**. Each template links to the original entry. Editing that entry changes the template. Copies omit receipt photos. Home layout, shortcuts, template links, tab and color preferences stay on the device.
- In **New budget**, enable **Flexible budget**. A blank selection matches all accounts or categories in the chosen currency. Category exclusions and account filters also apply to manual assignments. Select **Custom dates** and enable repetition for consecutive cycles of the same length. Changing filters recalculates history. Flexible budgets can overlap, so they are tracked separately from headline totals and Safe to spend.
- In a transaction, open **More details** to exclude it from budget tracking or assign it to one manual budget in addition to applicable automatic budgets. Only posted spending and refunds affect actual budget spending. Reports and balances still include excluded entries.
- **Quick actions → Scan receipt** opens the rear camera and reads photos on the device. Use the pencil buttons to correct fields, then choose **Continue** to review the unsaved expense, add a category and select **Save expense**. For a single photo with distracting background text, choose **Crop and rescan** and drag around the receipt. For long bills, add photos in order with at least two distinct item rows overlapping each pair. Check totals, dates, missing rows and repeated items before applying suggestions. Review the original photos before saving. The app compresses saved photos to JPEG, up to 24,000 bytes per page, after review.
- **Scan only** discards the new photos when you save. **Attach first photo to ledger** includes a single compressed JPEG in backups and readable Sheets sync. Existing attachments stay in the ledger.
- **Encrypted Drive** keeps compressed pages encrypted in this browser until Drive confirms the upload. The Sheet and ledger backups contain a link. For existing Google connections, [update Code.gs and redeploy the existing Apps Script](apps-script/README.md#receipt-photos-and-recovery) to use receipt uploads and link checks. Keep the same deployment URL.
- Before replacing a phone or clearing app data, check **Backup & sync** for pending changes. Save an encrypted recovery file off-device for any pending receipt and keep the original password separately. A link alone cannot recover a lost pending photo. [Recovery instructions](apps-script/README.md#replacing-a-phone-or-restoring-browser-data).

## Finding features

- **Home** keeps account balances at the top. Monthly income and spending, standard monthly budget progress and a single Needs attention section follow Safe to spend. Customize Home preserves existing choices, including the previous cash and spending card and bill checks.
- **Activity** opens on transactions. Calendar replaces active filters with one day. Scheduled opens recurring bills and income. Subscriptions shows the selected currency's recurring subscriptions, including a list for editing paused rules.
- **Planning** contains Budgets, Goals, Cash flow and a link to the debt payoff planner. Existing links to `#/budget` still work.
- **Analytics** offers Overview, Spending, Net worth, Trends and Insights.
- **More** opens accounts, cards, investments, bills, debt tools, data recovery, categories and settings. Personalization lets you reorder Activity, Analytics and Planning after Home.
- Tap **+** to record a transaction. Hold it for half a second, press Shift+Enter while it has focus, or choose **More → Quick actions** for shortcuts to receipts, transfers, recurring payments, card payments, goal contributions and templates.

### Release checks

Every PR runs the data guard, TypeScript build, lint and complete unit suite. WebKit and Chromium share the production build. Only documentation and the stylesheets listed in .github/scripts/plan.mjs qualify for focused browser coverage. Other changes run all browser tests across eight jobs. CI retries a failing browser test once. Scheduled checks run the full suite nightly at 04:27 UTC. Require the browser-tests check on main to enforce all jobs before merging.
