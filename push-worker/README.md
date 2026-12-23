# phone reminders for a small group

On iOS 16.4 or newer, install PocketLedger on the Home Screen and open it from there. On Android, open it in Chrome or Firefox. Tap the bell, find **Phone reminders**, tap **Turn on phone reminders** and allow notifications. A new phone is asked once for an **invite code**; after that each phone uses its own random token, and the worker stores only its hash. Every phone keeps its own schedule. Only phones with a code join, so strangers who find the address can't fill it. The worker also takes at most 20 phones and 5 new ones a day, and after 30 wrong codes in a day it takes no new phone until the next day (UTC). Phones not opened for 36 days are removed and need a code again. Turn reminders off online before clearing site data (if you don't, the next turn-on from the same phone replaces the old entry).

The daily Safe to Spend check at 9:30 AM opens Home and can be switched off separately under phone reminders. The phone schedules alerts five weeks ahead in the ledger time zone: 9 AM on the configured lead date and the due date, and with Evening check on (the default) 7 PM every day even after logging transactions. The worker accepts up to 250 alerts up to 36 days ahead (deployments before 0.54.19 accept 7 within a week; the app falls back to those until the worker is updated). Times already past are skipped. Legacy delivery uses the original alert timestamp and the locally saved ledger time zone. It falls back to phone time if local storage is unavailable. Open online at least once a month and after payments. Offline changes and pending deliveries can leave stale alerts. The bell remains available independently. Always check actual statements.

## Updating from GitHub (no computer needed)

The `Deploy push worker` workflow deploys this folder whenever it changes on main, and can be run by hand from the Actions tab. It needs two repository secrets (GitHub → Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN`: in Cloudflare, My Profile → API Tokens → Create Token → the "Edit Cloudflare Workers" template, plus Account → D1 → Edit.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the Workers & Pages overview.

- `PUSH_INVITE_CODES`: the invite codes, separated by commas, each at least 12 letters or digits (case, spaces and dashes are ignored), for example one per person. Give each person their code. To stop a code working for new phones, remove it here and run the workflow again (Actions → Deploy push worker → Run workflow). Phones already on keep working. Without this secret no new phone can join.

Without the Cloudflare secrets the workflow only runs the tests. The worker's own secrets stay in Cloudflare.

Cloudflare D1 holds a push subscription, delivery times, alert categories and retry metadata. These times may reveal payment patterns. No ledger entries or amounts are uploaded. The Worker clears expired subscriptions after 36 days without refresh. D1 recovery history may retain deleted records. Apple, Google or Mozilla handles delivery. Cron checks every five minutes, with up to three attempts for temporary failures and a 30-minute push lifetime. Delivery and exact timing are not guaranteed.

## Maintenance

Run `npm ci && node --test worker.test.mjs` here on Node 22.13+ before deploying. The worker creates its D1 tables itself (schema.sql is a reference copy) and drops the single-phone tables of 0.54.19 and earlier. Set Worker secrets PRIVATE_KEY and PUBLIC_KEY (VAPID P-256 raw scalar and uncompressed point in base64url); DEVICE_KEY is no longer used and can be deleted. Keep secrets outside Git and logs. Only the public key and Worker origin go in src/app/push-config.json. Update the allowed Pages origin in worker.mjs for a fork. Rotating VAPID keys requires every phone to turn reminders off and on.

## Typed reminder rollout

Deploy the compatible Cloudflare worker first, then publish the app and service worker. Existing subscriptions and schedules need no database migration. The page asks the active service worker for its alert version over a MessageChannel. A missing reply keeps the legacy schedule. Only version 1 readers enable the parallel kinds array, aligned with the sorted times array. Older servers ignore the extra fields and keep sending timestamp reminders.

Version 1 pushes carry version, type and scheduledAt. The type and original UTC timestamp identify a grouped alert per phone. A due payment takes priority when an advance warning shares its slot. Names, amounts and preview text stay on the device. The worker stores the type map alongside the subscription under the same revision. A legacy replacement clears that map. For rollback, keep the compatible browser reader until all typed schedules have been replaced or expired.
