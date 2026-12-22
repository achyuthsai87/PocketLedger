# iPhone reminders for a small group

Install PocketLedger on the iPhone Home Screen using iOS 16.4 or newer. Open the installed app, tap the bell, find **iPhone reminders**, tap **Turn on iPhone reminders** and allow notifications. A new phone is asked once for an **invite code**; after that each phone uses its own random token, and the worker stores only its hash. Every phone keeps its own schedule. Only phones with a code join, so strangers who find the address can't fill it. The worker also takes at most 20 phones and 5 new ones a day, and after 30 wrong codes in a day it takes no new phone until the next day (UTC). Phones not opened for 36 days are removed and need a code again. Turn reminders off online before clearing site data (if you don't, the next turn-on from the same phone replaces the old entry).

The daily Safe to Spend check at 9:30 AM opens Home and can be switched off separately under iPhone reminders. The phone schedules generic alerts five weeks ahead in the ledger time zone: 9 AM, 10 AM and 8 PM on the configured lead date and the due date, and with Evening check on (the default) 7 PM, 9 PM, 9:30 PM and 9:50 PM each day, which are dropped once anything is recorded that day. The worker accepts up to 250 alerts up to 36 days ahead (deployments before 0.54.19 accept 7 within a week; the app falls back to those until the worker is updated). Times already past are skipped. The service worker picks the message by the phone's time (evening during the 7 PM hour and from 8:45 PM). Open online at least once a month and after payments. Offline changes and pending deliveries can leave stale alerts. The bell remains available independently. Always check actual statements.

## Updating from GitHub (no computer needed)

The `Deploy push worker` workflow deploys this folder whenever it changes on main, and can be run by hand from the Actions tab. It needs two repository secrets (GitHub → Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN`: in Cloudflare, My Profile → API Tokens → Create Token → the "Edit Cloudflare Workers" template, plus Account → D1 → Edit.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the Workers & Pages overview.

- `PUSH_INVITE_CODES`: the invite codes, separated by commas, each at least 12 letters or digits (case, spaces and dashes are ignored), for example one per person. Give each person their code. To stop a code working for new phones, remove it here and run the workflow again (Actions → Deploy push worker → Run workflow). Phones already on keep working. Without this secret no new phone can join.

Without the Cloudflare secrets the workflow only runs the tests. The worker's own secrets stay in Cloudflare.

Cloudflare D1 holds a push subscription, delivery times and retry metadata. These times may reveal payment patterns. No ledger entries or amounts are uploaded. The Worker clears expired subscriptions after seven days without refresh. D1 recovery history may retain deleted records. Apple handles delivery. Cron checks every five minutes, with up to three attempts for temporary failures and a 30-minute push lifetime. Delivery and exact timing are not guaranteed.

## Maintenance

Run `npm ci && node --test worker.test.mjs` here on Node 22.13+ before deploying. The worker creates its D1 tables itself (schema.sql is a reference copy) and drops the single-phone tables of 0.54.19 and earlier. Set Worker secrets PRIVATE_KEY and PUBLIC_KEY (VAPID P-256 raw scalar and uncompressed point in base64url); DEVICE_KEY is no longer used and can be deleted. Keep secrets outside Git and logs. Only the public key and Worker origin go in src/app/push-config.json. Update the allowed Pages origin in worker.mjs for a fork. Rotating VAPID keys requires every phone to turn reminders off and on.
