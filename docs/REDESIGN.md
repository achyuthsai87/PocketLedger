# PocketLedger redesign checklist

Baseline 88b60e8. Use the 43-page interaction plan, 72 screen references and Build Specs measurements. Mark complete with PR, test or device evidence. Keep owner additions distinct from the team plan.

## Visual work
- [x] 0A · #54, v0.20.0 · Shared light and dark tokens, type, spacing, controls and launch handoff. Review 320–430px layouts and both themes.
- [x] 0B shell · v0.21.0, decision 50 · Home, Activity, central Add, Analytics and Budget. Avatar opens You. Old routes, scroll memory and Back order covered by the browser suites.
- [x] 0C · v0.21.0 · Safe to Spend runway, cash and month-spending tiles, payments before month end and recent entries. Same-day items share one runway marker; overdue items sit at Today. Month-end labels kept until payday logic exists. Spending sparkline built in v0.28.0 (decision 58).
- [x] 0D · v0.22.0, decision 51 · Floating alert one at a time for late, due today and estimates to check; heads-up inline; bell and Notifications keep unresolved items until the journal resolves them; deferred over any open layer. Remaining amounts cover partial payments and reversals reopen reminders. No snooze. See reminder-popup component tests.
- [x] 0E · v0.23.0, decision 52 · Activity, search, filters, entry and details. Filter sheet with chip groups and a live count, totals strip, label-left entry rows with a centred amount, detail header with status chip and merchant month stats. Cents, paise, splits, refunds, payment links and pending states unchanged. See merchant-summary unit tests.
- [x] 0E · v0.24.0, decision 53 · Analytics explains changes inline. Insights adds evidence and actions. Remove repetitive charts. Use progress and forecasts appropriately across Budget, Goals and Plan. Plan's payday views built in v0.27.0 (decision 57). See month-story unit tests.
- [x] 0E · v0.25.0, decision 54 · Accounts, cards, bills, payoff, You, backup, settings, categories, recovery and onboarding. Retain access to all existing functions. Payday-based parts built with H8 (v0.26.0) and Plan (v0.27.0).
- [x] 0F · v0.25.1–0.25.2, decision 55 · Review all 36 designs in both themes, including empty, offline, failed sync and large text. Vary screen hierarchy, avoid repeated hero cards, test long amounts and accessible colour contrast.

## Owner decisions · design review (2026-12-17)
- Build specs board wins over the design-system board (dark colours, 60pt hero, 24 radius, 74–78 rows).
- Fix inconsistencies while building rather than copying them. See decision 50.
- Keep the native number input for amounts; restyle around it.
- Mockup copy (names, versions, sample amounts) is illustrative. The greeting uses the synced Settings name.
- Reminders are in-app only. Face ID lock: not built (decision 58). Pinch-zoom: stays off. Hide amounts in app switcher and Wi-Fi-only backup: dropped. Cushion: with payday (H8), built in v0.26.0.

## Owner requirement · currency setup
- [x] Start with no mode and no currency selected. Never infer either from locale, timezone or location. Require an explicit choice before continuing personal setup.
- [x] Single tracks exactly one chosen currency. Hide all other records, reminders and selectors while preserving existing data.
- [x] Separate requires at least two selected currencies. Keep cash, spending, budgets, goals, payday, cushions and forecasts independent. Remember the active view. Retain reminders across tracked currencies.
- [x] Together requires at least two currencies. Show currency-labelled activity and separate totals. No FX service, inferred rates or mixed Safe to Spend. Require explicit base selection if conversion is ever separately approved.
- [x] Support changes in Settings, upgrades and restart without losing history. Test USD-only, INR-only and both modes. Adding INR must never raise USD spending room or vice versa.

## Financial work · separate from visual changes
- [x] H8 · v0.26.0, decision 56 · Confirm payday schedules, fallback, delayed income and post-payday obligations. Never count unreceived money as available.
- [ ] H9 · Test 90 days through yesterday, 28 covered and 10 active days, gaps, recurring and exceptional charges, refunds, percentile cap and 10% stability band. Validate thresholds by currency and resolve insufficient-history versus unmet-cushion precedence.
- [ ] H9 · Test goal/transfer overlap first. Hold a zero-default cushion last per currency. Short precedes cushion. Reconcile unique sources across 20 seeds. Emergency goal exception remains open.
- [ ] H10 · Define forecasts, goal pace, notification read state, migration, old backups, sync compatibility and recovery before changing storage.

## Reliability and release
- [x] Owner requests · v0.32.0, decision 61 · Back follows real history; Export picker with PDF statement; 7-day history with Show more; Backup setup guide with copyable Apps Script.
- [x] Audit · v0.31.1, decision 60 · Strict amount parsing (no dropped letters), lakh grouping, Swiss apostrophe, ledger recomputed per day not per minute.
- [x] Mockups part 1 · v0.35.0, decision 65 · Category colours, You sheet values and bare icons, Recently deleted, grouped Categories, Activity chips and totals.
- [x] Mockups part 2 · v0.36.0, decision 66 · Accounts, single-card view, Debt overview, Payoff planner.
- [x] Mockups part 3 · v0.37.0, decision 67 · Settings and Backup & sync as row lists with sub-pages.
- [x] Mockups part 4 · v0.38.0, decision 68 · Analytics period line, spending ring with a once-per-launch sweep.
- [x] Long-press menus · v0.39.0, decision 69 · iOS-style menus on transactions and accounts; delete an account with its entries after a warning.
- [x] Speed with large ledgers · v0.40.0, decision 70 · paged lists, deferred search, menus mounted only while open.
- [x] Full screen and instant You links · v0.41.0, decision 71 · pages scroll under the status bar; You opens screens in one history step.
- [x] Diagnostic log · v0.42.0, decision 72 · on-device log for iPhone-only problems; pull-down jump fixed.
- [x] iPhone tap delay and back-swipe flicker · v0.43.0, decision 73 · fixes from the on-device log.
- [x] Full screen on iOS 26 · v0.44.0, decision 74 · stretch past the short viewport.
- [x] Native motion · v0.45.0, decision 75 · spring sheets, short dismissals (references: Dime, Ice Cubes, NetNewsWire).
- [x] Pinned title bar · v0.46.0, decision 76 · Back and actions pinned, compact title on scroll.
- [x] Back keeps your place · v0.47.0, decision 77 · You and Settings return scrolled where you left them.
- [x] Chin-gap fix in CSS · v0.48.0, decision 78 · the installed iOS app is sized by 100vh, as in the r/PWA thread.
- [x] Behaviour log · v0.49.0, decision 80 · the diagnostic log flags jumps, flashes, lost places, dead taps and every scroll.
- [x] iOS dark theme · v0.50.0, decision 81 · true black, Apple's neutral greys, a solid violet with white glyphs, glass tab bar, raised grey sheets; charts use Apple's system colours in both themes.
- [x] Log switch fix · v0.50.1, decision 80 · the diagnostic log can be turned off again.
- [x] Apple look · v0.51.0, decision 82 · plain cards, violet as the only tint, Liquid Glass controls, Settings-style icon squares, Apple-style charts.
- [x] iOS push and pop · v0.52.0, decision 83 · screens, Settings sections included, slide in from the right over the old one and back out on Back; the tab bar stays put.
- [x] First-launch tour · v0.53.0, decision 84 · the approved onboarding prototype runs before setup; Skip and Get started lead to setup, and setup offers it again.
- [x] Tour paging · v0.53.2, decision 85 · swipe works on touch screens, a sliding three-dot indicator replaces ten dots, phone width on wide screens.
- [x] iOS type scale and mobile audit · v0.54.0, decision 86 · iOS text styles, readable light-mode colours, dark pushed-page chips, 44 pt touch areas, tour replay in Privacy & about.
- [x] Sheet motion · v0.54.1, decision 87 · drag down closes every sheet (asks first with unsaved changes); pickers in the add sheet slide in and out.
- [x] Card days are picked · v0.54.6, decision 88 · billing-cycle and due days use a 1st–31st picker instead of typing.
- [x] Add cash and Add account in the picker · v0.54.8, decision 89 · make a Cash wallet or any account without leaving the entry.
- [x] Text follows the iPhone's text size · v0.54.12, decision 93 · every font size scales with Display & Text Size, capped at 135%.
- [x] Calculation gaps · v0.54.11, decision 92 · recorded bills held once, varying monthly bills, percentage minimums, grace period, loan interest.
- [x] Card bills work like the issuer's · v0.54.10, decision 91 · a payment pays the latest bill before it; older unpaid bills carry into the newest.
- [x] Calculation audit · v0.54.9, decision 90 · balances run through today, Upcoming entries, Debt total matches its list and names the debt missing details.
- [x] Quality fixes · v0.33.2, decision 64 · One "Add" header link, names wrap instead of truncating, You sheet details wrap, themed checkboxes and radios, grey disabled buttons, "Backup & sync".
- [x] Flicker · v0.33.1, decision 63 · No fade-in on screens; split screens preloaded so first open never shows "Loading…".
- [x] Audit · v0.33.0, decision 62 · Date formatter reuse, forecast card bills and later entries, card opening in credit, reopened Add starts empty (back.spec flake), CSP, PDF Unicode font, failed-sync banner test, unused payment calendar removed.
- [x] 1 · FEED-01–03. See write-feedback, notices and recurring component tests. Inject failed writes, rapid taps, partial disconnect and Undo failures. Announce errors and deduplicate feedback.
- [x] 2 · NAV-01/06. See e2e/scroll.spec.ts for repeated Back, direct links and transaction Edit history.
- [x] 3 · NAV-03, SHEET-02–04. See modal-layer, entry-sheet and budget component tests plus sheet and update browser tests.
- [x] 4 · NAV-02. See back-dismiss, back, holdings and scroll tests for picker, draft, confirmation, sheet and route order.
- [x] 5 · NAV-04/05. See session and budget browser tests plus session-state and write-feedback tests for restoration, repeat taps and erasure.
- [x] 6 · LIFE-01–04. See draft, entry-sheet and reminder-popup tests in Denver and Kolkata plus resume and simulated Sheets browser tests. Physical iOS suspension remains unverified.
- [x] Speed guards · v0.54.26 · Real rendering timed with 10,000 transactions; cache follows edits that keep the count; slowdowns fail the tests.
- [x] Design consistency pass · v0.54.25 · Matching category colours, one way back, a full-width scrolled title, calmer Home, one title style on Analytics, consistent money formatting and sample budget and goal.
- [x] Stress tests · v0.54.24 · Five years of generated activity, random two-phone sync with broken syncs, edge cases and timings at 47,000 transactions; big ledgers much faster.
- [x] Hand-checked scenarios · v0.54.23 · Cards, Safe to spend, accounting, dates and currencies checked against hand-worked numbers; closing-day payments fixed.
- [x] Shared money calculations · v0.54.22 · Card minimum, debt terms and spendable money each come from one function; a test checks the screens agree.
- [x] Second audit fixes · v0.54.21 · Card minimums use the % rule, duplicate and future statements refused, early pay not counted twice, goals count contributions when dated, clearer Safe to spend.
- [x] Reminders for every phone · v0.54.20 · iPhone reminders turn on with one tap, no key, for up to 20 phones.
- [x] Five weeks of alerts · v0.54.19 · iPhone alerts scheduled five weeks ahead; the push worker deploys from GitHub.
- [x] More alert times · v0.54.18 · Reminders at 9 AM, 10 AM and 8 PM; evening check at 9, 9:30 and 9:50 PM.
- [x] Evening check · v0.54.17 · A 9 PM iPhone reminder to add the day's transactions, skipped once anything is recorded that day.
- [x] Audit · v0.54.16 · Activity spending matches Analytics, no page taller than the screen, reminders for every currency, checked restored settings, one Looks like a bill list, restyled iPhone reminders panel.
- [x] Duplicates · v0.54.15 · A possible double charge can be marked Both are real and isn't flagged again.
- [x] Matching · v0.54.13 · The app asks on Home instead of silently matching a recurring bill to a recorded payment or treating payments made by hand as bills.
- [x] 7 · PERF-01–03 · v0.54.12 · 5k and 20k synthetic entries: every calculation under about 50 ms on a laptop and search about 3 ms at 20k; `tests/perf/large-ledger.test.ts` guards against anything growing much faster than the ledger. Save time on an iPhone isn't measured here.
- [ ] 8 · A11Y-02/03, KB-01. Heading focus, announcements, keyboard hints, arrow keys and axe.
- [ ] 9 · SHEET-01, A11Y-01, KB-02, SAFE-01. Check gestures and text scaling decisions. Record Safari and standalone tests for Add, Back, drag, eviction, midnight, VoiceOver and landscape with keyboard.
- [ ] Follow-ups · Evaluate Shortcuts and Reminders separately. Never create payments from reminders. Polish motion after layouts, honour reduced motion.
- [ ] Each PR · Verify current main, scope, data safety, docs, version, npm run verify and both browser suites on the exact head. Record device gaps. Merge only with authorization and verify Pages.
