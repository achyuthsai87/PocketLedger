# Known issues and open items

Kept up to date as work continues. Last updated for v0.17.4.

## Open

1. **Budget forecasts can't spot every fixed bill.** Bills confirmed from Recurring count once, and a single purchase of 30% of the budget or more counts as a one-off. A smaller bill typed in by hand looks like everyday spending and is carried at its pace. Forecasts are labeled estimates and withheld in the first days.
2. **Minimums that are a share of the balance.** Payoff and payment scenarios treat the minimum as a fixed amount, so long minimum-only projections are approximate.
3. **Interest is an estimate (APR / 12).** The issuer's daily-balance method, grace period and payment timing differ. Actual interest is shown separately from recorded statements.
4. **Apps Script changes can't be tested against real Google.** Only the in-memory fake runs here. After redeploying `Code.gs`, do one real sync.
5. **The live site can't be opened from the workspace.** After each deploy, check Check for updates -> Update now and the version in More.

## Fixed in 0.17.4

- Meeting a card minimum no longer makes the remaining statement balance a required cash reserve. Linked pending payments count once in Safe to Spend and leave the reminder active until posted.
- A zero usual minimum no longer generates an estimated payment. A recurring transfer outside the calendar window no longer hides a minimum inside it.
- A partial payment no longer reduces the fixed monthly amount used for interest comparisons to the remainder of one minimum.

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

- A SIP is a plan only. It isn't counted in safe to spend or the 30-day calendar unless you also set up a recurring transfer for it.
- Holding values are typed in by hand; there are no live prices (no outside services, by design).

## Dropped by choice

- Notifications (the app isn't an official store app).
- Money hub importer.
