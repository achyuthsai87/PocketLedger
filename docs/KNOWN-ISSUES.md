# Known issues and open items

Kept up to date as work continues. Last updated for v0.14.0.

## Open

1. **Zero-balance card reminder (Home, Debt overview).** A card with no balance owed but a usual due day still shows an estimated "payment due" in `upcomingPayments`. Safe to spend already ignores it; the reminder lists do not. Fix in `src/domain/debt.ts` (skip estimates when nothing is owed, cap at the amount owed).
2. **Safe to spend still uses budgets as expected spending.** Generous budgets lower it. Categories now have an essential flag (0.14.0, used by the emergency fund), but safe to spend doesn't use it yet.
3. **Budget pace is a straight line.** A large bill early in the month can make a budget look on pace to go over. It is labeled an estimate and is withheld in the first days.
4. **Minimums that are a share of the balance.** Payoff and payment scenarios treat the minimum as a fixed amount, so long minimum-only projections are approximate.
5. **Interest is an estimate (APR / 12).** The issuer's daily-balance method, grace period and payment timing differ. Actual interest is shown separately from recorded statements.
6. **Custom-date budgets** are left out of safe to spend.
7. **Apps Script changes can't be tested against real Google.** Only the in-memory fake runs here. After redeploying `Code.gs`, do one real sync.
8. **One flaky browser test in PR checks.** `e2e/zoom.spec.ts:12` (iPhone) failed in CI on two pull requests and passed when rerun; it passes locally and in the deploy run. The cause hasn't been found.
9. **The live site can't be opened from the workspace.** After each deploy, check Check for updates -> Update now and the version in More.
10. **Month start day other than 1** is covered by date-range unit tests only, not by screens.

## Not built yet (from the financial-intelligence spec)

- Milestone 4: spending leak detector, subscription tracker (needs a subscription flag on recurring rules), what-if simulator, monthly health report, more transaction tools.
- Milestone 5: SIP and investment tracking fields.

## Dropped by choice

- Notifications (the app isn't an official store app).
- Money hub importer.
