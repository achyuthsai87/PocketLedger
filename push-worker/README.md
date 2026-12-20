# Personal iPhone payment reminders

Install PocketLedger on the iPhone Home Screen using iOS 16.4 or newer. Open the installed app, tap the bell, find **iPhone reminders**, paste the private activation key, tap **Turn on iPhone reminders** and allow notifications. Keep the key in a password manager. It grants control over the schedule. The app keeps it in local storage on this device, outside ledger exports. Use only one phone. Turn reminders off online before changing phones or clearing site data.

The phone schedules one generic alert at 9 AM in the ledger time zone on the configured lead date and the due date. Dates already past 9 AM are skipped. Open online at least weekly and after payments. Offline changes and pending deliveries can leave stale alerts. The bell remains available independently. Always check actual statements.

Cloudflare D1 holds a push subscription, delivery times and retry metadata. These times may reveal payment patterns. No ledger entries or amounts are uploaded. The Worker clears expired subscriptions after seven days without refresh. D1 recovery history may retain deleted records. Apple handles delivery. Cron checks every five minutes, with up to three attempts for temporary failures and a 30-minute push lifetime. Delivery and exact timing are not guaranteed.

## Maintenance

Run `npm ci && node --test worker.test.mjs` here on Node 22.13+ before deploying. Use Wrangler with the intended account and D1 binding. Initialize a fresh database with schema.sql. Set Worker secrets DEVICE_KEY (32 random base64url characters), PRIVATE_KEY and PUBLIC_KEY (VAPID P-256 raw scalar and uncompressed point in base64url). Keep secrets outside Git and logs. Only the public key and Worker origin go in src/app/push-config.json. Update the allowed Pages origin in worker.mjs for a fork. Deploy with `wrangler deploy` separately from GitHub Pages. Rotating VAPID keys requires resubscription. If a phone is lost, rotate DEVICE_KEY and clear both D1 tables.
