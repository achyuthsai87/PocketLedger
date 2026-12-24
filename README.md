# PocketLedger

**Open the app:** https://achyuthsai87.github.io/PocketLedger/ (on iPhone, open it in Safari, then Share → Add to Home Screen).

A private, offline-first personal finance app: accounts, income, spending, transfers, credit cards and loans, with balances derived exactly from what you record. Installable on iPhone, Android and desktop as a web app. No PocketLedger account or tracking. The ledger works without a server.

Underneath, it keeps **double-entry books**: every transaction is saved as debits and credits that must be equal, so money can't appear or vanish by mistake. On top, the screens stay ordinary: add an expense, income or transfer. Open any transaction's *How it's recorded* panel to see its two sides, or *More → Books check* for proof that everything balances.

**Status:** v0.54.39: double-entry core, Safe to spend that runs to your payday, a plan that shows your lowest balance ahead and a usual month, monthly budgets and savings goals, a debt payoff planner, recurring bills and income you confirm, reconciliation that handles pending items and statement checks, net worth and debt history charts, per-currency reports, PDF statements, merchant suggestions, investment holdings with gain or loss, plus optional Google Sheets sync and encrypted daily Drive backups through your own Apps Script, with every request signed (data schema v5; older data is upgraded automatically on first open). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the accounting rules, decisions and roadmap.

## Where your data lives

| What | Where |
|---|---|
| Your financial records | IndexedDB in the browser on each device: always the master copy, works offline. |
| iPhone payment alerts (optional) | A personal Cloudflare Worker stores one push subscription and up to seven days of alert times. No payment amounts, payees or account names. See [setup and limits](push-worker/README.md). |
| Google Sheet (optional) | A readable copy in **your own** Google account, kept up to date record by record. Not encrypted. |
| Google Drive (optional) | Daily full backups, encrypted on the device (AES-256-GCM) before upload. |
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
3. Every push to `main` runs `.github/workflows/deploy.yml`: data guard, type-check, lint, tests, build, deploy.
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

Choose **One currency** for a single ledger, **Separate** to switch spending and plans between currencies, or **Together** for one Activity list with totals in each currency. Safe to spend always uses the selected currency. PocketLedger never converts or adds balances across currencies.

Change these choices in Settings → Money. Hiding a currency also hides its reminders. Its history stays in the database and full backups. The active view and additional payday schedules are local preferences included in file backups. Google Sheet sync continues to share the original main currency and its payday.


## Activity shortcuts

Tap an entry for details or hold it for options. Swipe left to reveal Edit and Delete. Swipe right or tap outside to dismiss. Deleting a transfer removes both sides together after confirmation. Use Undo or Recently deleted to restore it.

### Importing transactions from another app

Open **Settings → Backup & Sync → Restore from a backup → Import from another app**. Keep the original export and save a separate PocketLedger backup first. A successful import replaces the previous undo copy and pauses connected Google Sheet sync. A failed write rolls back the entire import.

Use a complete, unencrypted SQLite export (including committed changes from any write-ahead log), a UTF-8 SQL dump with literal INSERT values, a CSV with headers, or a JSON array of flat records or object of named arrays. The reader runs locally and accepts up to 16 MiB and 25,000 rows across all tables. It never executes uploaded SQL. SQL scripts with functions, triggers, indexes, or dialect-specific escaping may require a simpler export.

Choose one transactions table. Match date (YYYY-MM-DD), amount, and optional fields using the preview. Use a decimal point without thousands separators or select integer minor units. Use income, expense or transfer as the type. Without a type, a destination means transfer and a negative value means expense. Use one row per transfer, in a single currency. Only posted transactions are supported. Remove pending, deleted and void rows before importing.

Optional accounts and categories tables support id and name. Account metadata supports currency, account_type (PocketLedger codes), opening_date, opening_balance and balance (closing balance). Balance fields use major units unless suffixed with _minor. Use account_id, to_account_id and category_id for references. Unused categories and other tables are excluded. Transaction IDs are used for duplicate checks within the file. The importer creates new accounts and reuses active categories of matching name and type. It blocks existing account names to prevent accidental repeated imports.

Compare dates, counts and each balance to the original app. Check exclusions and possible duplicates before typing IMPORT. If the source has no closing balances, PocketLedger cannot independently verify that the file contains the full history. Keep a separate copy of unsupported data such as attachments and budgets.
