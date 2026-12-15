# Known issues and open items

Kept up to date as work continues. Last updated for v0.16.2.

## Open

1. **Safe to spend still uses budgets as expected spending.** Generous budgets lower it. Categories now have an essential flag (0.14.0, used by the emergency fund), but safe to spend doesn't use it yet.
2. **Budget pace is a straight line.** A large bill early in the month can make a budget look on pace to go over. It is labeled an estimate and is withheld in the first days.
3. **Minimums that are a share of the balance.** Payoff and payment scenarios treat the minimum as a fixed amount, so long minimum-only projections are approximate.
4. **Interest is an estimate (APR / 12).** The issuer's daily-balance method, grace period and payment timing differ. Actual interest is shown separately from recorded statements.
5. **Custom-date budgets** are left out of safe to spend.
6. **Apps Script changes can't be tested against real Google.** Only the in-memory fake runs here. After redeploying `Code.gs`, do one real sync.
7. **The live site can't be opened from the workspace.** After each deploy, check Check for updates -> Update now and the version in More.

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
