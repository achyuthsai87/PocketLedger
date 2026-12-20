# Personal iPhone payment reminders

Install PocketLedger on the iPhone Home Screen using iOS 16.4 or newer. Open the installed app, tap the bell, find **iPhone reminders**, paste the private activation key, tap **Turn on iPhone reminders** and allow notifications. Keep the key in a password manager. It grants control over the schedule. The app keeps it in local storage on this device, outside ledger exports. Use only one phone. Turn reminders off online before changing phones or clearing site data.

The phone schedules generic alerts five weeks ahead in the ledger time zone: 9 AM, 10 AM and 8 PM on the configured lead date and the due date, and with Evening check on (the default) 9 PM, 9:30 PM and 9:50 PM each day, which are dropped once anything is recorded that day. The worker accepts up to 250 alerts up to 36 days ahead (deployments before 0.54.19 accept 7 within a week; the app falls back to those until the worker is updated). Times already past are skipped. The service worker picks the message by the phone's time (evening from 8:45 PM). Open online at least once a month and after payments. Offline changes and pending deliveries can leave stale alerts. The bell remains available independently. Always check actual statements.

## Updating from GitHub (no computer needed)

The `Deploy push worker` workflow deploys this folder whenever it changes on main, and can be run by hand from the Actions tab. It needs two repository secrets (GitHub → Settings → Secrets and variables → Actions):

- `CLOUDFLARE_API_TOKEN`: in Cloudflare, My Profile → API Tokens → Create Token → the "Edit Cloudflare Workers" template.
- `CLOUDFLARE_ACCOUNT_ID`: shown on the Workers & Pages overview.

Without them the workflow only runs the tests. The worker's own secrets stay in Cloudflare.

Cloudflare D1 holds a push subscription, delivery times and retry metadata. These times may reveal payment patterns. No ledger entries or amounts are uploaded. The Worker clears expired subscriptions after seven days without refresh. D1 recovery history may retain deleted records. Apple handles delivery. Cron checks every five minutes, with up to three attempts for temporary failures and a 30-minute push lifetime. Delivery and exact timing are not guaranteed.

## Maintenance

Run `npm ci && node --test worker.test.mjs` here on Node 22.13+ before deploying. Use Wrangler with the intended account and D1 binding. Initialize a fresh database with schema.sql. Set Worker secrets DEVICE_KEY (32 random base64url characters), PRIVATE_KEY and PUBLIC_KEY (VAPID P-256 raw scalar and uncompressed point in base64url). Keep secrets outside Git and logs. Only the public key and Worker origin go in src/app/push-config.json. Update the allowed Pages origin in worker.mjs for a fork. Deploy with `wrangler deploy` separately from GitHub Pages. Rotating VAPID keys requires resubscription. If a phone is lost, rotate DEVICE_KEY and clear both D1 tables.
