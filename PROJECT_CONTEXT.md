# PocketLedger: project context and assistant handover

Updated 2026-12-18. This is a living orientation document, not a substitute for reading current code. Repository: https://github.com/achyuthsai87/PocketLedger. Live app: https://achyuthsai87.github.io/PocketLedger/.

## Purpose and owner preferences
An offline-first personal finance PWA designed for the iPhone 16 Pro (402 × 874 CSS pixels). Keep it inexpensive, private, fast, beautiful and straightforward. GitHub hosts code, never financial records. No unnecessary features, accounts, servers, tracking, theme proliferation or visibility toggles. Preserve existing useful functionality. Prefer conclusions and actionable guidance over dashboards that require hunting for answers.

## Architecture and invariants
React, TypeScript, Vite, Dexie/IndexedDB, GitHub Pages, Node 22+. Read README.md, docs/ARCHITECTURE.md and docs/KNOWN-ISSUES.md first. Domain functions in src/domain are pure; persistence and atomic writes in src/data; providers in src/app; UI in src/features and src/components. Keep calculations out of presentation. Backup schema v5, database v7 as documented at this snapshot; verify before changes.
- Integer minor units, explicit currency precision, balanced postings per currency, derived balances, no floating-point money accounting or adding currencies together.
- Ordinary expense/income/transfer UI over double-entry journals. Credit-card payments are transfers, not expenses; interest and fees are expenses; refunds reduce spending, not income. Preserve posted/pending/void and soft-delete semantics, reporting dates, split totals, historical records and links.
- Recurring rules propose entries; confirmation is explicit and atomic. Statements and actual linked payments are distinct from estimated obligations. Never silently write financial transactions.
- IndexedDB is master. Optional signed Apps Script sync to user's Google Sheet; optional encrypted daily Drive backup; JSON export/restore and CSV. Preserve encryption, validation, replay protection, migration and atomic restore. No secrets, exports, personal data or private sync URLs in repository. No paid external service without approval.

## Current baseline (verify on every new session)
- v0.54.32 fixes a loan's page showing "Next payment" with the date typed at setup (stuck in the past) beside the real "Next payment due". Root cause: DebtProfile.nextPaymentDate is the schedule's start, fixed at setup and never moved (upcomingPayments advances from it per recorded installment), but the loan page and edit form presented it as the next payment. The page now shows only the derived date (cardOverview.nextDueDate, with the frequency under it); the edit form calls the stored field "Schedule starts". The stored key keeps its name for backups, sync and older devices. cardOverview looks 370 days ahead for loans (120 for cards) so quarterly and yearly loans still have a next payment.
- v0.54.31 fixes a loan or card payment with interest or a fee showing only its principal in all Activity (and the detail sheet's From row) while its subtitle said "incl. … interest". Root cause: TransferParts had one `amountMinor`, documented as "leaves the source" but holding the principal. It now has `paidMinor` (all that leaves the source: principal + fee + interest) and `principalMinor`, so each caller picks one; Activity rows, From and entryAmount use paidMinor, the loan's own list uses toAmountMinor, and ActivityItem.movedMinor carries the moved part to listTotals.
- v0.54.30 colours the Monthly report's "Kept" band green (var(--good)): a soft 35% band, with a solid end bar and legend dot, matching its green amount and the headline figure. Categories now have 18 colours, one per category (decision 110): green and grey are not offered, Groceries defaults to yellow (gold), income categories are no longer green, and charts show each category's own colour exactly. The chart's income bar uses the text colour, so it shows in light mode too.
- v0.54.29 removes sample plans only by explicit isSample flags retained on edits. Older unflagged plans must be reviewed manually because notes are editable. Card details distinguish minimum paid from statement paid without assuming a grace period.
- v0.54.28 makes iPhone reminders invite-only: a new phone (or one unused for 36 days) must enter a code from the GitHub secret PUSH_INVITE_CODES, which the push-worker workflow copies to the worker's INVITE_CODES. No codes set means no new phones; phones already on keep working. 30 wrong codes a day close sign-ups until the next UTC day.
- v0.54.27 fixes a sync race: a record edited on this phone while a sync is downloading the same record's change from another device is kept and shown as a conflict, instead of being overwritten (tests/integration/sync-edit-during-download.test.ts). Budget's pace-mark help no longer says "dark mark" (it is white in dark mode).
- v0.54.26 adds e2e/render-perf.spec.ts (10k-transaction backup restored, tab/sheet/scroll timings), tests/integration/cache-edits.test.ts and failing speed limits in tests/perf/large-ledger.test.ts; debt.ts caches only transfer→account links.
- v0.54.25 is a design consistency pass: flow chart uses category tones, no ✕ on detail screens (back only), full-width fading title bar on tabs, formatMoney uses U+2212 minus, Analytics cards all use Story, sample data adds a budget and goal (SAMPLE_NOTE).
- v0.54.24 adds tests/stress/ (seeded multi-year generator, invariants, STRESS=1 benchmark), tests/integration/sync-random.test.ts and tests/reference/edge-cases.test.ts; card payments and line/entry lookups are indexed once per ledger (debt.ts paymentsByAccount, journal.ts cached).
- v0.54.23 adds tests/reference/ (hand-worked scenarios) and fixes closing-day card payments: a payment pays a statement from the day after it closes through the next close.
- v0.54.22 makes each shared money figure one function (cardMinimum, debtTerms/monthlyMinimums, isSpendable) and adds tests/unit/cross-screen.test.ts. The More menu's debt-free date now uses % minimums like Debt.
- v0.54.21 fixes the second (outside) audit: card % minimums, blank minimums, duplicate/future statements, Amount missing chip, early pay, income questions, dated goal contributions, unlinked pending card payments, budget pace mark, interest wording, erase removes push, reminders card when not installed, build ID in Settings.
- v0.54.20 lets any phone turn on iPhone reminders with no key (own random token, up to 20 phones, 5 new a day). The worker must be deployed for this; until then phones with the old key keep using the old single-phone path.
- v0.54.19 schedules iPhone alerts five weeks ahead (up to 250) and adds a GitHub workflow that deploys push-worker/ once CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID secrets exist. Until it deploys, the phone falls back to 7 alerts within a week.
- v0.54.18 adds iPhone alert times: reminders at 9 AM, 10 AM and 8 PM on warning and due days, and an Evening check at 9, 9:30 and 9:50 PM only on days nothing was recorded yet. Redeploy the push worker once (`wrangler deploy`) to allow more than 7 alerts; until then the app sends the earliest 7.
- v0.54.17 adds category creation in transaction pickers and split rows. Long-press a tile to edit. Categories supports icon and color selection, protected deletion and confirmed reassignment across all currencies. Linked budgets, recurring rules and saved filters block deletion. No schema or Apps Script change.
- v0.54.16 fixes the audit: Activity's Spent includes transfer interest and fees, no page is taller than the screen, phone reminders cover every currency, restored settings are checked, one Looks like a bill list on Home, Bills and Insights, and a restyled iPhone reminders panel.
- All pull-down sheets guard the left edge across the panel and backdrop on phones. Pushed routes and transaction pickers retain native Back. Check edge gestures on an installed iPhone after navigation changes.
- v0.54.15 adds Both are real to Insights' possible double charge, so a pair of real identical charges isn't flagged again (both always counted).
- v0.54.14 adds optional iPhone Web Push from Notifications. The personal Cloudflare Worker has its own deployment and D1 database. Keep private keys outside Git. See push-worker/README.md for tests and operational limits. Real device delivery still needs verification.
- v0.54.13 asks instead of guessing: Home's Check these card asks whether a recorded payment is a recurring bill (both held back until answered) and suggests adding payments made by hand each month to Bills; only linked entries count as bills.
- v0.54.12 makes text follow the iPhone's Display & Text Size setting (capped at 135%), by scaling every font size in the built CSS.
- v0.54.11 closes calculation gaps: a recurring bill recorded as pending is held once, varying monthly bills count as bills, cards save a percentage minimum for the debt-free date, the grace period is recognised and loan installments pay interest first.
- v0.54.10 makes card bills work like the issuer's: any card payment pays the latest bill closed before it, unpaid older bills carry into the newest (never owed twice), and the payment form says which bill it pays.
- v0.54.9 counts balances through today everywhere (later entries are marked Upcoming), makes the Debt total match its list, and names the debt the debt-free date waits on.
- v0.54.8 adds Add cash and Add account to the add sheet's account picker: make a Cash wallet or any account without leaving the entry, and it comes back picked.
- v0.54.7 holds the returning dock at its first frame until the full-screen You layer leaves. This keeps its rise and fade visible after dismissal.
- v0.54.6 replaces the typed billing-cycle and payment-due days on cards with a 1st–31st picker (iOS wheel).
- v0.54.5 hides the dock throughout You and its nested pages. The dock rises and fades back on return unless motion is reduced. The same pages reached from a main tab retain the dock.
- v0.54.4 adds Reserve Tier Savings under Cash & bank. It stores an optional savingsTier on a normal savings account and retains all existing savings calculations.
- v0.54.3 moves the dock with detail screens entering and leaving You. Other screen transitions keep it stationary.
- v0.54.2 separates link taps from dock gestures and cancels interrupted screen transitions. Live screen slides avoid blocking WebKit snapshots. Outgoing layers are inert and bounded, with a simpler fallback for very large pages and password forms. Long-press actions hand their Back slot directly to the next screen or confirmation. Verify perceived motion and touch response on a physical iPhone as well as in WebKit.
- v0.54.1 lets every sheet close with a drag down (asking first if there are unsaved changes) and slides the add sheet's account, category and date pickers in and out like iOS screens.
- v0.54.0 moves text to the iOS type scale (34 pt titles, 22 pt section headings, 17 pt rows), fixes the mobile audit (light-mode colours, contrast, dark chips on pushed pages, 44 pt touch areas, quick-tap slides), adds tour replay to Privacy & about and removes unused code.
- v0.53.3 aligns Plan with Safe to Spend using shared payment matching. Plan covers known debt obligations through chart end and excludes overdue unconfirmed inflows. Pending linked principal offsets required cash without clearing payment reminders. Home retains its payday cutoff. No stored data or Apps Script changes.
- v0.53.2 makes the tour swipe on iPhone, replaces its ten dots with a sliding three-dot indicator, keeps it phone width on iPad and desktop, and stops quick taps during a slide from skipping screens.
- v0.53.1 improves Google recovery. Sheets and due Drive backups retry temporary connection failures while visible. Public Wi-Fi may require sign-in or block Apps Script even when the phone reports online. Check cellular before changing setup. No Apps Script update required.
- v0.53.0 adds the first-launch tour from the onboarding review: ten screens before setup, once per device (`pl-tour` in localStorage), with Take the tour on setup to see it again. The name entered there is saved to Settings.
- v0.52.1 pins a single centered heading on mobile detail pages. Round Back goes up one level. Close returns to the last known tab or Home, while Add and Edit retain their action slot. Long mobile titles can wrap to two lines. Account scroll tests place rows below the measured header.
- v0.52.0 pushes and pops screens like iOS: a view transition slides the new screen in from the right over the old one (Back reverses it), Settings sections included; tabs, sheets and the system Back do not slide.
- v0.51.0 restyles both themes after iOS 26/27: answer cards are plain cards, violet is only the tint, lavender is gone, controls are Liquid Glass, Settings rows use coloured icon squares and switches are green. Light canvas is #F2F2F7.
- v0.50.1 fixes the diagnostic log switch, which could not be turned off: the log tells its readers after a tap, never during it.
- v0.50.0 gives dark mode iOS system colours: true black, #1C1C1E/#2C2C2E greys, a violet with white glyphs, a glass tab bar and raised grey sheets. Charts and status colours use Apple's system palette in both themes.
- v0.38.1 removes the standalone status gradient. The root canvas shares the theme background, and sheet backdrops stay edge to edge while the keyboard moves the form. Verify icon contrast and transitions on a physical Home Screen install.
- v0.37.1 keeps You above its tab until the destination commits. Push detail pages from the right and restore from the left on Back. You and Add transaction share a 420ms upward entrance and downward dismissal.
  Animate the scroll container inside the clipped app frame to keep the document and content widths stable throughout iPhone navigation.
  Native selection and clipboard menus are restricted to editors, including when a held transaction opens a sheet.
- v0.35.1 requests black-translucent iOS Home Screen mode with viewport-fit=cover. The app paints behind the status icons and keeps controls below the safe inset. Verify on the installed iPhone. Do not delete local app data to refresh.
  Sheets use direct transform tweens. You tracks a pull from the top, accepts a short fast flick and finishes the remaining travel on release.
- v0.35.0 (decision 65) rebuilds the You sheet, Recently deleted, Categories and Activity rows to the mockups, with category colours.
- v0.36.0 (decision 66) rebuilds Accounts, the single-card view, Debt and the payoff planner to the mockups.
- v0.37.0 (decision 67) turns Settings and Backup & sync into row lists whose rows open sub-pages (`?section=`). Face ID is abandoned for good.
- v0.38.0 (decision 68) adds the spending ring to Analytics, right after "What changed"; it sweeps in once per app launch.
- v0.39.0 (decision 69) replaces the long-press bottom sheet with iOS-style context menus on transactions and accounts, and lets an account with entries be deleted after a warning that lists what changes.
- v0.40.0 (decision 70) draws Activity and account lists in pages of 60 and defers search, so large ledgers open and search quickly.
- v0.41.0 (decision 71) lets pages scroll under the status bar (full screen) and opens screens from You without waiting on a history rewind.
- v0.42.0 (decision 72) adds a temporary diagnostic log (Settings → App updates), fixes the pull-down jump, and waits for slow history steps.
- v0.43.0 (decision 73) follows link taps on finger lift (Safari delayed them ~400 ms) and keeps You's history entry under screens opened from it, so the iPhone back swipe returns to You without a flicker.
- v0.44.0 (decision 74) works around the iOS 26 short-viewport bug so the installed app fills the screen to the bottom edge.
- v0.44.1 stops the app sliding a page a second time after the iPhone back swipe.
- v0.45.0 (decision 75) follows Dime, Ice Cubes and NetNewsWire for motion: sheets open on a spring and close with a short ease.
- v0.46.0 (decision 76) pins an iOS-style title bar on phones: Back and actions stay put, a small title appears once the large one scrolls away.
- v0.46.1 re-measures the iOS 26 viewport gap after start-up (it read 0 on the user's iPhone), so the tab bar reaches the bottom edge.
- v0.46.2 sizes the iOS 26 installed app by the screen height and places bottom elements from the top, since iOS flips the window height.
- v0.47.0 (decision 77) keeps your scroll place on Back: the You sheet and the Settings list no longer jump to the top.
- v0.47.1 applies the saved scroll place before the first frame, so Settings no longer blinks on Back.
- v0.48.0 (decision 78) sizes the installed iOS app by 100vh in CSS (the r/PWA chin-gap fix) instead of a measuring script.
- v0.48.1 (decision 79) removes the status strip and full-width navigation blur. Keep the initial safe inset and 100vh sizing. Content scrolls under system icons with individual backgrounds for compact controls.
- v0.49.1 isolates native scroll momentum across primary tabs. Keep RouteTracker outside the keyed main element so Back history survives tab switches.
- v0.48.2 uses a 62px mobile dock with 20px side margins and aligned 52px tabs and Add button. Installed iOS positioning shares the dock height. Holding a tab expands the highlight. Drag previews use cached tab bounds and one scheduled update per frame. Release resolves the destination immediately, even before a pending frame paints.
- v0.49.0 (decision 80) makes the diagnostic log flag what a person sees (jumps, flashes, lost scroll places, dead and missed taps, stuttering or stuck scrolls) and log every scroll; Home starts at the top after setup.
- v0.49.2 shows the pinned bar's small title from the first frame when a scrolled screen comes back (it blinked on Back), and the log flags that case.
- v0.34.4 replaces the floating You sheet and gradient with a full-screen view. Swipe down on the header or from the top of the list to dismiss. Done and Back remain available.
- v0.34.3 keeps the top edge clear of You dimming even when the OS reserves its own status area and reports zero inset. WebKit covers You → Accounts at zero inset. Confirm the native bar separately on an installed iPhone. You uses a 380ms slide over an independent gradient backdrop without a full-screen mask or moving shadow. The animated backdrop starts below the protected strip. Pixel baselines wait for Home and splash dismissal.
- The mobile dock previews tabs during a slide and commits only on release over a tab. Home explains how to set up Safe to spend if only non-spendable accounts exist.
- v0.34.2 masks the You backdrop and sheet shadow above the top safe inset throughout the transition. Regression coverage compares status-area pixels with You open and after entering Settings.
- v0.34.1 keeps the top safe area outside the scrolling screen. You uses a fixed overlay without keyboard viewport resizing. Form sheets retain keyboard handling.
- v0.34.0, based on 7234e84. Analytics groups period choices under the date. Money flow uses the selected report currency. Insights shows pattern count and evidence for every repeating charge. One short movement on page entry keeps content fully opaque. Progress bars use transforms and formatters are shared per ledger snapshot. No calculation, storage or sync changes.
- v0.33.2 (decision 64): design-audit quality fixes (one "Add" header link, no cut-off names or amounts, themed checkboxes and radios, grey disabled buttons, "Backup & sync").
- v0.33.1 (decision 63): no screen flicker. Pages, Home and Activity day groups no longer fade in from transparent; split screens are preloaded after start so none shows "Loading…" on first open.
Verified main at a8cd555 (v0.32.0) before starting v0.33.0.
- v0.33.0 (decision 62) closes every remaining audit item: reopened Add starts empty after Discard (was the back.spec flake), forecast counts card-charged bills and later recorded outflows, cards can open in credit, cached date formatters, CSP, Unicode PDF font, failed-sync banner test, unused payment calendar removed.
- v0.32.0 (decision 61): Back returns to the real previous screen (fixed parents only as a fallback), one Export card with a PDF statement, 7-day device history showing the last two with Show more, and a setup guide card with copyable script at the end of Backup & Sync.
- v0.31.1 fixes audit findings (decision 60). Amounts with a letter inside the number are refused, not silently changed. Indian lakh grouping and the curly Swiss apostrophe are accepted. The ledger is recomputed when the date changes, not on every minute tick.
- v0.31.0 adds swipe-left Edit and Delete in Activity. A swipe alone never writes. Both actions reuse existing flows, with explicit deletion confirmation and Undo. Long press and tap remain available. Activity can clear a no-match search and all filters in one tap. Transaction entry keeps the amount area stable while typing and shows the currency code for automatic decimals.
- Floating transaction sheets show a dimmed, blurred view of the originating screen. Compact keyboard layouts still fill the visual viewport. Verify opening and keyboard dismissal on a physical iPhone.
- v0.30.0 adds explicit currency setup, Settings changes and a persistent active view. New personal ledgers require a mode and one or more currencies. Existing ledgers keep their old visibility until the owner opts in. See decision 59. Home now prioritizes cash and spending over the optional payday prompt.
- v0.29.0: softer light surfaces, lighter type, moving lavender tab selection with reduced-motion support, pinned filters and transaction options on hold. Sample data now loads in a single Dexie transaction. Keep the original confirmation and recovery flow for deletes.
- Remaining review: screen-specific layout and motion, and physical iPhone checks for touch, keyboard, glass and safe areas.
- GitHub Actions use Node 24-compatible releases for checks and Pages. The app build and test runtime remains Node 22.
- v0.22.0 adds in-app alerts (0D): floating alert, bell and Notifications. See decision 51.
- v0.23.0 redesigns Activity, filters, the add sheet and transaction detail (0E part 1). See decision 52.
- v0.26.0 adds payday and cushion: Safe to spend runs to the next payday (monthly on one date, twice a month, every 2 weeks, weekly or varies), never counts pay before it is recorded, flags a late paycheck, and holds a cushion back last. Bills splits into before and after payday. See decision 56.
- v0.27.0 adds Plan's payday views: the lowest point of checking and cash until the end of next month (pay estimated as a range, low end counted), two ways to stay above zero that only open filled-in forms, a merged Coming up list, and a usual month. See decision 57.
- v0.28.0 gives each account page a plum balance card and adds the Home spending sparkline. Face ID lock is not built and pinch-zoom stays off, both by the owner's choice. See decision 58.
- v0.25.2 finishes the 0F review: long amounts shrink to fit instead of being cut off, and Home shows offline and Google Sheet sync problems. See decision 55. Next: payday (H8), including monthly pay on one date.
- v0.25.1 starts the 0F review: every screen checked in light, dark, empty and enlarged text with an accessibility audit (no contrast failures). Fixes: filter chips report their state correctly, amounts and category names wrap instead of being cut off, debts keep the account order. Pinch-zoom stays off by decision 13.
- v0.25.0 restyles Accounts, cards, debt, payoff, bills, backup, settings, categories, recently deleted and first run (0E part 3). See decision 54. Next: 0F review of every screen in both themes, then payday (H8), including monthly pay on one date.
- v0.24.0 redesigns Analytics, Insights, Budget, Goals and Plan (0E part 2). See decision 53. 
- v0.21.0 starts the visual redesign: new tab bar, You sheet and Home (0B, 0C). See decision 50 and the owner decisions in docs/REDESIGN.md. Next: 0D alerts, then 0E screens.
- v0.20.6 covers Batch 6 (LIFE-01–04). See decision 49. Next benchmark performance on synthetic data. Currency setup remains pending.
- v0.20.5 covers Batch 5 (NAV-04 and NAV-05). See decision 48.
- v0.20.4 covers Batch 4 (NAV-02 and the NAV-06 regression test). See decision 47.
- v0.20.3 covers Batch 3 (NAV-03 and SHEET-02–04). See decision 46.
- v0.20.2 covers Batch 2 (NAV-01 and NAV-06 probe). See decision 45.
- v0.20.1 addresses Batch 1 (FEED-01–03). See decision 44.
- v0.20.0 starts Batch 0A. See [redesign checklist](docs/REDESIGN.md) and decision 43. Onboarding must start with both mode and currency unset. Existing settings remain unchanged in this visual batch.
- v0.19.2 keeps the phone entry backdrop at the app background color throughout keyboard opening. Check for a flash on a physical iPhone when tapping +.
- v0.19.1 removes the exposed backdrop at the top corners of the compact entry sheet. Verify keyboard opening and closing below the Dynamic Island on a physical iPhone.
- v0.19.0 implements the approved design/entry-preview direction in the transaction sheet. The main amount keeps native input and automatic cents. See decision 42. Verify keyboard, date selection and focus on physical iPhones.
- v0.18.7 separates purchase funding accounts under Budget → Plan. New primary transaction amounts and Plan prices default to automatic cents or paise for two-decimal currencies. See decision 41.
- #40 and #41 added and corrected opening reminders, minimum estimates and statement-linked pending reservations. See architecture decision 35.
- v0.18.2 brings both Safe to Spend fixes together. See decision 36 for date boundaries, loan schedules, cash reservations and how overlapping budgets are interpreted. No stored financial records change.
- v0.18.3 corrects rolling purchase totals, the 90-day baseline, net refund comparisons and suggestions. Reports retain refund dates. See decision 37. Next focus on analytics clarity and everyday usability.
- Sheet autofocus preserves a field already selected while opening. Browser tests for scrolling, holdings and recurring bills wait for the sample ledger to finish loading.

Recent work:
- #32: analytics/refund visibility, currency selection, savings scenario, settings retry, weighted savings rate and reliability improvements.
- #33 v0.17.1: Safe to Spend reserves essential budget room, separates discretionary room, prorates active custom budgets and avoids overlapping recurring bill reservations. All-spending budgets remain conservative.
- #34 v0.17.2: emergency-fund estimate averages completed months with recorded essential spending rather than treating missing data as zero.
- #35: same-reporting-month linked refunds reduce purchase-based insights, including custom month boundaries. Later-period refunds do not rewrite historical purchase insights. Rolling windows are covered in decision 37.
- #36: reconciliation component test waits for Dexie live-query UI refresh after database commit. No production calculation change.
- #37 v0.17.3: budget forecast counts confirmed and still-due recurring bills once, large one-off purchases (>=30% of budget) once, and extrapolates only everyday net spending. Early-period everyday forecasts withheld. Budget UI and alerts share logic. Smaller manually entered fixed bills can still be misclassified; threshold is a documented heuristic. Do not spend time perfecting this before higher-priority fixes.

## Work order
Current phase: fix existing issues, not feature expansion or AI.
1. Initial audit completed in v0.18.1. Recheck credit-card minimum-payment estimates, due-date reminders, linked/partial payments, statement vs current balance, zero balances, due-day boundaries and duplicate Safe to Spend reservations. Known limitations: issuer-specific minimum formulas, monthly APR/12 rather than issuer daily balance. Distinguish actual statement values from estimates. Reproduce problems before changing code.
2. Safe to Spend audit completed for v0.18.2. Keep unlinked recurring bills and pending purchases separate unless there is evidence they are the same payment.
3. Cross-period refund audit completed for v0.18.3. Only explicitly linked posted refunds through the analysis date can change purchase-level insights.
4. v0.18.4 separates minimum-only and rollover estimates, supports temporary percentage and floor assumptions, and handles manual bills in budget forecasts. See decision 38. No changes to recorded dues, sync or storage.
5. v0.18.6 addresses #47. Overview owns the single monthly report and expandable transaction evidence. Insights covers recent patterns and actions. Tab switches replace history while nested views support Back. Verify edge swipes in Safari and the installed iPhone app. See decision 40.
6. Polish visual consistency: premium, restrained, soft lavender/pastel and white surfaces, subtle texture, elegant typography, rounded cards, delicate navigation, readable pastel charts, meaningful motion and reduced-motion support. References: Budget App by InnerGrow (https://apps.apple.com/us/app/budget-app-spending-tracker/id1525179720), Apple Wallet/Health, Things 3. Inspiration, not a pixel-for-pixel clone. Preserve accessibility and existing launch logo animation. Avoid redesigning unrelated screens during bug fixes.

## Deferred roadmap (not authorization to implement)
- Goal amount/deadline -> required contribution, progress/shortfall, adjust when ahead/behind; integrate with Safe to Spend without double counting existing goal money or planned savings. Verify existing capabilities first.
- Savings opportunities from actual spending patterns: recurring subscriptions for review, frequent purchases, category increases; show evidence and realistic savings, no unsupported judgments, no automatic cancellations.
- Merchant/category intelligence and correction memory; mixed retailers need review or splits, not blanket classification.
- Receipt scanning: local OCR first, optional AI for ambiguous items; review and match existing transaction, allocate discounts/tax correctly, never duplicate expenses or invent prices.
- AI behind the scenes, no chatbot tab or AI branding. AI may classify fixed/recurring/variable/exceptional spending and learn corrections; deterministic code computes balances, budgets, debt, forecasts and goals. Prefer local processing and low cost. PWA on iPhone/iPad; no Mac assumed. Never embed API keys in public frontend. Assess feasibility and privacy before any integration. No AI work until explicitly requested.
- SIP plans and holdings: verify existing functionality and known limitations; no live price service or new integration without approval.

## Continuous integration
GitHub splits iPhone WebKit across two runners with two workers each (four concurrent workers). Desktop Chromium uses four workers on one runner. Both iPhone shards and desktop must pass the browser-tests check. npm, browser binaries and content-based ESLint results are cached. System libraries and all test suites run on every PR.

## Assistant working agreement
Read latest repository and relevant code/tests/docs. Use direct GitHub tools when available rather than repeatedly handing work back to the owner. Identify reproducible issue, explain impact, make smallest coherent change on a separate branch, add regression tests, update relevant documentation. Do not rewrite architecture, remove features, change financial semantics silently, bypass failing checks or commit user data.
Run npm run verify and npm run test:e2e when environment supports them; use relevant time-zone tests (America/Denver and Asia/Kolkata) for calendar logic. Check GitHub checks and browser-tests on exact latest PR head. If merge authorized, require both successful and mergeable, merge with expected head SHA, then verify resulting main GitHub Pages deployment. If failed, inspect logs and report actionable cause; distinguish local tests, CI, deployment and actual device testing. Never claim manual device testing without doing it.
Do not assume prior merge permission applies to unrelated PRs. If ongoing monitoring is requested and available, set up a verified automation and notify on terminal success or actionable failure; stop after completion. Otherwise state monitoring limitation, do not promise background work. Owner prefers proactive completion updates, not repeated requests to check status.
Keep this document current after meaningful decisions; avoid duplicating detailed architecture and known-issue docs. If documentation conflicts with code, investigate and report rather than blindly follow stale text. Ask only when a material decision or permission is missing.
