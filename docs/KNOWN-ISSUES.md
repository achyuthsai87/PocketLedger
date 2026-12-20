# Known issues and open items

Kept up to date as work continues. Last updated for v0.54.39.

- Opt-in iPhone reminders need an installed app, notification permission and an online refresh at least monthly (alerts are scheduled five weeks ahead). Changes made offline can leave old alerts scheduled. Delivery is best effort.
## Open

1. **Bills paid by hand are suggested, not assumed.** Home suggests adding a payee to Bills once it has been paid about a month apart three times in a row with the highest charge at most 10% above the lowest. Groceries and Dining out are excluded. Split bills, irregular dates and quarterly bills aren't suggested; add those in Bills yourself.
2. **Issuer-specific minimums.** A card can save a percentage with a floor; fees, interest-plus-principal rules and past-due adjustments aren't modelled. Use the actual statement for payments.
3. **Interest is an estimate (APR / 12).** The grace period is recognised (last bill paid in full on time), but the issuer's daily-balance method and payment timing differ. Promotional rates and cash-advance rates aren't modelled. Actual interest is shown separately from recorded statements.
4. **Apps Script changes can't be tested against real Google.** Only the in-memory fake runs here. After redeploying `Code.gs`, do one real sync.
5. **The live site can't be opened from the workspace.** After each deploy, check Check for updates -> Update now and the version in Privacy & about.
6. **Text size is capped.** Text follows the iPhone's Display & Text Size up to 135% (the largest standard size); the larger accessibility sizes stop there so screens still fit. Only checked in a desktop browser at that scale; check on the phone.
7. **iPhone tests run in a slow simulator.** GitHub runs the iPhone tests in software-rendered WebKit, where a slide takes about half a second to start. Tests wait for slides and time the app inside the page; a failure that passes on a re-run is still worth a look.
8. **Main bundle size.** The main script is about 1 MB (320 KB compressed) because every screen is loaded up front, so opening a screen never waits on the network. The service worker caches it after the first visit; charts and PDF export load on demand.
9. **Dates, not times.** Entries have a date but no time, so a purchase on a statement's closing day is always counted in that statement, as most issuers do. A charge the issuer posts after its cut-off will show in the next statement instead; record the statement as the issuer shows it.

## Premium audit (v0.54.39, 2026-12-20)

Found by checking every screen in light and dark mode with sample data at iPhone 16 Pro size (Chromium, not a real iPhone; motion and touch not checked). Ordered small to big. **(premium)** marks the ones that most stop the app feeling premium.

### Small
1. **(premium)** Activity filter chips are clipped: the selected "All" chip's glow is cut off in a hard square and "Pending" is sliced at the right edge with no fade.
2. **(premium)** Activity's search field has no background; the placeholder floats on the page.
3. **(premium)** Plain browser ▶ disclosure triangles in 8 places (How it's recorded, Show as a table, Does the minimum depend…, Monthly breakdown, What if…). Use chevron rows.
4. Titles truncated: "Sample Visa (rest of s…", "Pay in full to avoid intere…", "Sample Car loan (i…", "Example Apartments, D…".
5. Bad wraps: "Last entry Dec / 15", "24.99% · $35.00 / minimum", "Debt-free May / 2029" on You, "Payment to Sample Car / loan"; Home's Available cash card puts "Checking" and its amount on separate lines.
6. Transaction detail sheet says "Cancel" on a read-only view (should be Done); its title is just "Spending".
7. Split expenses and transfers show a generic ↗ arrow icon instead of a category icon.
8. Goals shows "No date" twice on one row.
9. Account icons are plain grey (car loan uses a bank icon), unlike Settings' coloured squares.
10. Dashed-border cards look like wireframes ("… isn't in any budget", "New goal").
11. Onboarding shows a generic bank icon, not the PocketLedger mark; the splash mark's dot is green while the app tint is violet.
12. "Auto decimal on · 1250 → 12.50" helper shows under the amount on every new entry.
13. Inconsistent signs: Plan's Coming up shows "$312.16" beside "−$285.00"; an Activity day with only a transfer has no day total.
14. "1 visit · $60.00 total · $60.00 each" shown for a single visit.
15. Card page's "Low" pill doesn't say what is low.
16. Settings' cushion footnote sits at the bottom, under the unrelated "You and your data" group.

### Medium
17. **(premium)** Tab bar glass is too transparent: text behind it is readable through the labels.
18. **(premium)** Prose instead of figures: Debt's "Interest so far: … this month, … this year; … repaid this year", Analytics' "Nov 1 – Nov 20: … in, … out, … net", net worth hidden in a sentence on Accounts.
19. **(premium)** Button pile-ups: three stacked buttons on transaction detail; card page has "Record payment" alone then two below; Bills' "Looks like a bill" has three pairs of large purple buttons; Budget has both an "Add budget" link and a floating "New budget" button.
20. **(premium)** Section headings are large and sit right on the cards (Accounts' Spendable / Owed / Saved); Settings uses big headings where iOS uses small grey group labels.
21. Budget's top bar is purple while the Groceries bar is green for the same measure.
22. Analytics disagrees with itself: the monthly report's "Everything else" ($66.74) and the donut's ($33.99) group categories differently on one screen.
23. Payoff planner shows two interest totals for no extra: the hero ($918.43, rollover plan) and the table's "None (minimums)" ($919.02, minimums only). The "Saved" column compares against the table's row, not the plan above.
24. Payoff planner repeats controls: extra amount set three ways (stepper, $0–$200 chips, "Try another extra amount"); method chosen twice (tabs and the "Avalanche or snowball?" card).
25. "What if you pay a little more?" table is cramped: 4 columns wrap each cell onto 3–4 lines.
26. Account page puts "How this balance is calculated" above the activity list; Reconcile floats alone.
27. Insights' "What if…" is a large card holding only a ▶ triangle.

### Big
28. **(premium, biggest)** Explanation text everywhere: Budget ("The upright mark shows…"), Accounts (two paragraphs), Debt, Notifications, Goals, Plan (three footnotes), Insights (spells out "total kept ÷ total income"), card page ("It is not a credit score"). Show the figure; move explanations behind an ⓘ.
29. **(premium)** Charts look like defaults: Debt chart's $0–$10K axis makes a flat line, Home sparkline starts with a vertical spike, "What changed" draws a full-width red bar for $3, Plan chart has no scale and a kink, and no chart can be scrubbed for exact values.
30. **(premium)** Screens are too dense: Analytics stacks 7+ cards, the Payoff planner 8 sections. One answer per screen, the rest one tap deeper.
31. **(premium)** Inconsistent look across screens: button styles, grey vs coloured icons, bar colours, dashed vs solid cards and heading sizes vary. One design-system pass would fix much of the list above.
32. Main script is about 1 MB (342 KB compressed), slowing the first open (see Open item 8).

## Fixed in 0.54.9 to 0.54.11

- Balances run through today; the Debt total matches its list (0.54.9). Card payments pay the latest bill closed before them and unpaid bills carry into the next (0.54.10). A recurring bill also recorded as pending is held once; varying monthly bills are bills; a card's percentage minimum is saved; the grace period is recognised; loan installments pay interest first (0.54.11).

## Fixed in 0.54.0

- iOS text styles throughout (34 pt large titles, 22 pt section headings, 17 pt rows and body, 15 pt subheadlines). Light mode no longer uses dark-mode greens and oranges, and every text colour passes 4.5:1. Dark pushed pages lift chips above their cards. Small links get a 44 pt touch area. Quick taps during a slide keep the slide. Privacy & about can replay the tour. Unused code removed.

## Fixed in 0.20.6

- Recover unsaved transaction forms on same-session reload, refresh reminders on a new foreground day and advance untouched dates. Recovery depends on the browser retaining session storage. Test actual iOS eviction, midnight and network suspension on a physical device. If a save was interrupted, check Transactions before entering it again.

## Fixed in 0.20.5

- Restore transaction search and filters, Budget and Analytics sections, report selections and corresponding scroll positions within the browser session. Re-tapping a tab returns to the top. If session storage is blocked, selections survive navigation only while the app stays loaded.

## Fixed in 0.20.4

- Browser Back dismisses the top picker, confirmation or sheet before navigating. Test edge swipes on a physical iPhone in Safari and standalone mode. A browser retains Forward slots after Back. Reopening to the same depth reuses them.

## Fixed in 0.20.3

- Close, backdrop and Escape protect changed forms. Updates wait for modal work. Test physical iPhone VoiceOver, keyboard focus restoration and native gestures separately.

## Fixed in 0.20.2

- Back from account detail no longer adds another list entry. Direct links replace the current detail with its parent. Verify the native edge swipe on a physical iPhone.

## Fixed in 0.20.1

- Account actions, statement deletion, destructive settings, sample removal, onboarding currency and Google disconnect or backup shutdown report failed writes. A failed upgrade snapshot deletion is reported separately after erasure. Undo reports its outcome. Check VoiceOver announcements on a physical iPhone.

## Design transition in 0.20.0

- Shared surfaces and type use the new palette. Individual screen redesigns and explicit currency setup are still pending. Check launch, keyboard and status-bar transitions on an iPhone in light and dark mode.

## Fixed in 0.19.2

- Phone entry no longer fades a dark backdrop in while the keyboard opens. Verify the transition on a physical iPhone.

## Fixed in 0.19.1

- The compact transaction sheet fills the visible phone viewport without rounded corners or shadows under the status bar. Floating sheets retain rounded corners.

## Fixed in 0.19.0

- The entry sheet separates account types, keeps selected categories visible and groups secondary fields under More details. Cross-currency card shortcuts fill the received amount. Editing statement charges preserves their description and link.

## Fixed in 0.18.7

- Before you buy distinguishes checking, cash, savings and credit by account. New transaction amounts and Plan prices support automatic cents or paise. Verify with the native iPhone decimal keyboard.

## Fixed in 0.18.6

- #47 consolidates the monthly report in Overview, expands category evidence in place and keeps primary tab selections out of Back history. Check edge swipes on a physical iPhone in Safari and standalone mode.

## Fixed in 0.18.5

- Analytics excludes future activity from current results and compares elapsed days with the equivalent prior window. Monthly income reductions now lower What if projections.

## Fixed in 0.18.4

- Minimum-only comparisons stop each payment when that debt clears. Card estimates can recalculate a balance percentage down to a floor.
- A small manual bill with a matching schedule or three consistent monthly charges no longer gets extrapolated as everyday spending.

## Fixed in 0.18.3

- Cross-month linked refunds now reduce rolling merchant totals and the 90-day purchase baseline. Net refund comparisons show amounts without misleading percentages.
- Fully reversed charges no longer trigger duplicate warnings, and a charge refunded in full doesn't count toward a Looks like a bill pattern.

## Fixed in 0.18.2

- Safe to Spend no longer counts future paychecks, misses later installments, reserves cleared loans, drops larger planned transfers or offsets this month’s budget with last month’s bill.
- Pending cash purchases reduce matching budget room. Overlapping limits for the same category count once. Pending transfers within spendable cash reserve fees without reserving principal.

## Fixed in 0.18.1

- A late payment linked to a recorded statement cannot satisfy the next estimate. A met minimum no longer turns the remaining balance into a payment request or cash reserve.
- Pending principal linked to a statement no longer reserves spendable cash twice. Partial payments no longer distort fixed monthly comparisons.
- Recent estimated dates can prompt a statement check. Dismissing new reminders preserves earlier dismissals that day.

## Fixed in 0.18.0

- Opening the app now shows a closable reminder for late, due-today and due-soon card, loan and bill payments (once a day per set of items). It is not a notification: nothing appears while the app is closed.
- A card with no statement recorded no longer shows its full usual minimum as due after you have already paid toward it since the last due date.

## Fixed in 0.17.3

- Budget forecasts no longer stretch a bill or large purchase across the month. They separate recurring bills (confirmed and still due, each counted once), one-off purchases (counted as they were) and everyday spending (carried at its own pace). A $800 rent paid on the 5th of a $2,000 budget now projects $800, not $4,960.

## Fixed in 0.17.2

- The emergency fund no longer counts a month with no essential spending (for example, only dining recorded) as a zero month. It averages only months where essential spending was recorded, so the target is no longer too low.

## Fixed in 0.17.1

- Safe to spend no longer holds back every budget. It holds back room left in essential-category budgets (the essential flag in Settings, with the built-in defaults), and shows room in other budgets separately as a suggested amount for extras, along with the stricter figure if you keep to them. A single all-spending budget can't be split, so all of its room is still held back and the card says so.
- Custom-date budgets that are running are included, scaled to the share of what is left that falls in this month.

## Fixed in 0.16.1

- A card that owes nothing no longer shows an estimated "payment due" on Home or the Debt overview, and an estimate never exceeds what is owed.
- The flaky zoom browser test: it raced the page loading. It now holds the app back so the "before it loads" check is the same on any machine, and waits for the screen's fields. It passed 40 of 40 repeated runs.
- A month that starts on another day (such as the 15th) now has a browser test of the safe-to-spend card.

## Remaining gaps


- Without a statement, the issuer’s cycle is uncertain. A shifted due date across a month boundary can affect estimates. Check the issuer statement before relying on an estimate.


- A SIP is a plan only. It isn't counted in safe to spend or the 30-day calendar unless you also set up a recurring transfer for it.
- Holding values are typed in by hand; there are no live prices (no outside services, by design).

## Dropped by choice

- Notifications (the app isn't an official store app).
- Money hub importer.
