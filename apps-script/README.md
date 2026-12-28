# PocketLedger: Google Sheets sync and Drive backups

PocketLedger keeps your records on your device. If you want a cloud copy, you set up two things in your own Google account:

- A **Google Sheet** that stays up to date with your records.
- **Daily encrypted backups** in Google Drive.

Both work through one small Apps Script that you paste into your sheet. There is no PocketLedger server and no PocketLedger account. Your data goes only to your own Google account.

## How your devices are authorized

This is built for one person's devices, with no sign-in and no server.

### The secret

- **One secret for all your devices.** The app generates it: 52 random characters (260 bits), shown in groups of four.
- **Where it lives:**
  - in your **password manager**, which is how you carry it to a new device;
  - in your script's **Script properties** as `PL_SECRET`.
- **Where it never is:**
  - in `Code.gs` or anywhere in this public repository;
  - in the app's code, backups, the sheet or any log;
  - sent anywhere, including Google.
- **On each device:** you type or paste it once. The app turns it into a **signing key that can't be read back out** (a non-extractable WebCrypto key, kept in the app's storage), then forgets the typed text.

### Every request is signed

1. **What is signed:** a timestamp, a random one-time value (nonce), and a SHA-256 hash of the request.
2. **How:** the device signs them with HMAC-SHA-256 using its key. The signature travels with the request over HTTPS.
3. **What the script checks before it reads or changes anything:**
   - **The signature**, recomputed from `PL_SECRET`. A wrong one is refused and slowed down.
   - **The time:** requests more than 5 minutes old or ahead are refused.
   - **The nonce:** one already seen in the last 15 minutes is refused as a replay.
   - **The data itself:** every field is validated (IDs, revisions, tab names, sizes, numbers).
4. **Unsigned requests get no data.** The only unsigned answer is a plain `GET` saying *this is PocketLedger's script, version 3, set up or not*.

### Adding a device, or reinstalling

Paste the web app URL and the secret from your password manager. That's all.

- **The app checks both** with a signed request before saving anything.
- **It shows you what's in the sheet** (counts of transactions, accounts, cards, loans, budgets, goals) and **downloads nothing until you confirm.**

Nothing needs to be shared through the repository, a link or a QR code.

### Losing a device, or a leaked secret

On any device that still works, open **Backup & Sync › Change secret**:

1. **The app generates a new secret.** Save it in your password manager first; the app asks you to confirm that.
2. **The script switches immediately.** The new secret never travels in readable form: it is sent masked with a one-time key stream derived from the old secret, together with a check value. The script installs it only if the check value proves it decoded the same secret.
3. **Every other device then shows *Needs your secret*.** Their data stays safe; enter the new secret on each one you still use.

The lost device can no longer read or change anything, even with the URL.

### What this does not protect against

**This is not OAuth.** With Google sign-in, each device would get its own short-lived token from Google, and you could revoke one device alone. Here, one shared secret authorizes all your devices, and revoking means changing it for all of them. This design was chosen because:

- iPhone home-screen apps can't reliably keep a Google sign-in;
- you asked for no server.

**The app's storage is not a vault:**

- **Someone using your unlocked phone or computer** can open PocketLedger, which is already authorized. Your device passcode protects it.
- **The key can't be copied out**, but code running inside the PocketLedger page could use it to sign requests while the page is open. The app loads no third-party scripts, and its code is public.
- **iOS can clear a web app's storage** (for example when the phone is low on space). The app then simply asks for the secret again.

**The script's replay memory** is kept in Script Properties (small `nonce.xx` entries that the script prunes after 11 minutes), not in Apps Script's cache, which Google may clear early. Every request runs inside the script lock, so two devices or two retries can never both get the same request accepted. Used identifiers are only remembered as long as the 5-minute timestamp window needs, so storage stays tiny. If a burst ever filled one of the 256 small buckets, the script refuses the request ("busy") rather than forget one that is still valid. Repeating a sync request changes nothing anyway (record revisions make every write idempotent).

**Your Google account is the real lock** on the sheet and the backups. Keep 2-Step Verification on.

## What you need

- A Google account.
- About 10 minutes.
- A computer is easiest for the first setup. The Apps Script editor is hard to use on a phone.

## 1. Create the sheet and paste the script

1. Create a new Google Sheet, for example "PocketLedger". **Don't share it.**
2. Open **Extensions › Apps Script**.
3. Delete everything in `Code.gs` and paste in [`Code.gs`](./Code.gs). In the app, **How backup and sync work** at the end of Backup & sync has **Copy** buttons for both files and these steps. There is nothing to edit in it.
4. Open **Project Settings** (the gear icon) and tick **Show "appsscript.json" manifest file in editor**.
5. Back in the editor, open `appsscript.json` and replace it with [`appsscript.json`](./appsscript.json), or use **Copy appsscript.json** in the app. This gives the script only the narrow permissions listed below.
6. Save the project (the disk icon).

## 2. Generate the secret and add it to the script

1. In PocketLedger, open **You › Backup & sync** and tap **Generate a secret (first time only)**.
2. Tap **Copy secret** and **save it in your password manager** (on iPhone, the Passwords app works).
3. In Apps Script, open **Project Settings**. Under **Script Properties**, choose **Add script property**:
   - **Property:** `PL_SECRET`
   - **Value:** paste the secret (dashes are fine).
4. Click **Save script properties**.

Script properties are visible only to editors of this script. Because the script belongs to your unshared sheet, that's only you.

## 3. Deploy it as a web app

1. Click **Deploy › New deployment**.
2. Under the gear next to "Select type", choose **Web app**.
3. Set **Execute as** to **Me** and **Who has access** to **Anyone**.
4. Click **Deploy**. Google shows its permission screen; review the permissions and allow them. Because this is your own unpublished script, Google may say "Google hasn't verified this app". Choose **Advanced › Go to (your project)** to continue.
5. Copy the **Web app URL**. It ends in `/exec`.

### Why "Anyone"

- **The app doesn't sign you in to Google**, so the script must accept requests without a Google sign-in.
- **The signatures are what protect it.** Without your secret, nobody can produce a valid request, even with the URL. Unsigned or wrongly signed requests get no data.
- **The script runs as you,** so it can open your sheet and its own backup folder, and nothing else (see Permissions).

To check: open the web app URL in a browser. You should see only `{"ok":true,"app":"PocketLedger","version":3,"setup":"ready"}`. If it says `"setup":"needed"`, `PL_SECRET` is missing or too short.

## 4. Connect PocketLedger

1. In **Backup & Sync**, paste the web app URL. The secret field already holds the generated secret.
2. Give the device a name and tap **Connect**.
3. What happens next depends on what's already there:
   - **The sheet is empty:** your records are uploaded.
   - **The sheet has records and this device has none:** you see what's in the sheet, and the data downloads only when you confirm.
   - **Both have records:** you choose which to keep. Nothing is merged. You can download a backup of this device first.
4. To turn on **daily encrypted backups**, choose a backup password (at least 10 characters). Save it in your password manager too.

On each other device: paste the same URL and the secret from your password manager.

## Permissions the script asks for

| Permission | Why |
|---|---|
| See and edit **this spreadsheet only** (`spreadsheets.currentonly`) | Writing the sync tabs. It can't open your other sheets. |
| See and edit **only the Drive files this script creates** (`drive.file`) | The "PocketLedger backups" folder and its files. It can't see your other Drive files. |
| Connect to an external service (`script.external_request`) | Downloading one of its own backup files when you restore. The only address it calls is Google's own Drive API. |
| See your email address (`userinfo.email`) | Showing in the app which Google account the sheet belongs to. |

The script writes nothing to logs, and its error replies contain no data.

## How sync works

- **The device is the master copy.** Every change is saved on your device first, even offline.
- **Only changes are sent.** About 12 seconds after your last change, while the app is open, the changed records go to the sheet in batches. What still needs sending is worked out from the data itself, so nothing is lost if the app closes mid-way.
- **Each record is one row,** with a stable ID and a revision in hidden columns. A transaction and all of its debit and credit lines share one row, so the sheet never holds half a transaction.
- **Retries never duplicate.** Sending the same change again is recognised by its revision.
- **Deleting a record keeps its row.** The row is marked **Removed = Yes**.
- **Changes from your other devices are checked first.** They're applied all together only if your books still balance. Otherwise nothing is applied and you're told why.
- **Two devices changing the same record is a conflict.** Neither version is overwritten. Both are kept until you choose in **Backup & Sync**. The version you don't choose is kept as a **recovery copy** on that device, with **Bring it back**.
- **Removing many records at once pauses sync** until you confirm. So does restoring a backup.
- **Every sheet belongs to one data set.** Your data has a data set ID, and the sheet remembers it. A device with a different data set is never merged into the sheet; it asks you to choose.

### Status and controls

**Status shows:**

- Synced, Syncing…, Changes pending, Waiting for connection, Sync failed, Conflict detected
- Paused, Needs your secret, Needs your decision
- The last sync time and the sheet's **cloud revision**

**Controls:**

- **Sync now**, and an automatic retry with growing gaps after a failure.
- **Pause sync / Resume sync:** pausing stops sending and receiving; saving on the device never pauses.
- **Check the sheet:** compares a checksum of every record's ID and revision in the sheet with what this device last synced, and tells you whether they match.
- **Sync history:** the last 7 days of syncs (the latest two shown first) with counts of records sent and received, conflicts and failures. It's kept on the device only and never includes what your transactions say.

### The sheet's tabs

- **Transactions**
- **Accounts**
- **Categories**
- **Card Statements**
- **Budgets**
- **Savings Goals**
- **Goal Contributions**
- **Saved Filters**
- **Settings**: your name, main currency, week and month start. Theme and other look-and-feel options stay per device.
- **Sync Metadata**: data set ID, sheet ID, schema version, cloud revision, last change and device, record counts, last check and its checksum, script version. No financial data.

Credit cards and loans are accounts, so they're in **Accounts**. Columns starting with `_` are hidden; the app restores only from those.

Please don't edit records in the sheet. A row changed by hand must pass the same checks as any other change. If it's damaged, it's shown as a conflict, and you can overwrite it with your device's version.

## Daily Drive backups

- **When they run:** when you open the app (or come back to it) and the last backup is more than 24 hours old. You can also tap **Back up now** at any time.
- **File names:** `PocketLedger_latest.json` and `PocketLedger_YYYY-MM-DD.json`, in a **PocketLedger backups** folder in your Drive. Each date has one file. Backing up again on the same day replaces that day's file.
- **Checked before anything is replaced:**
  - Each backup is validated on your device before upload.
  - After upload, Drive's own SHA-256 checksum must match what was sent.
  - Only then are older copies replaced.
- **How many are kept:** the latest 30 daily backups, plus the newest of each of the last 12 weeks and the last 12 months. Older ones go to **Drive's trash**, where Google keeps them for 30 days.

### Encryption and your backup password

- **The encryption:** backups are encrypted on your device with AES-256-GCM. The key comes from your backup password using PBKDF2-SHA-256 with 600,000 rounds and a random salt.
- **What's stored:** never the password. Your device keeps only the derived key, as a key the browser refuses to export. That's how daily backups run without asking you every time.
- **The backup password is separate from the sync secret.** Changing one doesn't affect the other.
- **On a new device:** open **Backups in Google Drive**, pick one, and type the password.
- **If you lose the password, those backups can't be opened by anyone, including you.** The app warns you about this when you set it. Your **Google Sheet is a separate, readable copy** that can still restore your data.
- **Changing the password** applies to new backups only. Older backups still need the password they were made with.

**The Google Sheet is not encrypted.** It's readable by anyone with access to your Google account. Keep the sheet and the "PocketLedger backups" folder unshared.

## Restoring

Open **Backup & Sync** and choose one of:

- **Backups in Google Drive:** pick a date and tap **Restore**.
- **Restore from a file:** use a downloaded backup.
- **Use the sheet's data here:** shown when sync asks you to choose.

Before anything is replaced:

1. **Every check runs:** JSON structure, schema version, checksum, links between records, and the double-entry books.
2. **You confirm** by typing REPLACE.
3. **A fresh Drive backup is made,** if daily backups are on.
4. **A safety copy of the current data** is saved on the device. **Undo the last restore** brings it back.

The restore itself is all or nothing, and it brings back the backup's data set ID. After a restore, sync pauses until you decide whether the sheet should be updated to match.

## Testing it

**Security**
1. Open the web app URL in a browser: only the four fields above appear.
2. In the app, change one character of the secret and connect: you're told the script didn't accept it.

**Sync**
1. Add a transaction.
2. Within about 15 seconds the row appears in **Transactions**.
3. Edit the transaction: the same row updates.
4. Delete it and empty **Deleted items**: the row shows **Removed = Yes**.
5. Tap **Check the sheet**: it matches.

**Offline**
1. Turn on airplane mode and add a transaction. The status shows **Waiting for connection**.
2. Turn airplane mode off and reopen the app. It syncs.

**Two devices**
1. Connect a second device with the URL and the secret, review the sheet's data and download it.
2. Add something there and sync. Open the first device: it gets the change.
3. Edit the same transaction on both while one is offline: you're asked to choose, and the other version appears under **Recovery copies**.

**Changing the secret**
1. On one device, **Change secret** and save the new one.
2. On the other, tap **Sync now**: it asks for the secret. Enter the new one: sync continues.

**Backups**
1. Tap **Back up now**. The file appears in Drive's **PocketLedger backups** folder.
2. **Backups in Google Drive** lists it.

**Restore**
1. Restore that backup.
2. Then tap **Undo the last restore**.

## Updating the script

When a new PocketLedger version needs a newer script, the app says so.

1. Paste the new `Code.gs` (and `appsscript.json` if it changed). Your `PL_SECRET` stays in Script properties.
2. Choose **Deploy › Manage deployments › ✏️ Edit › Version: New version › Deploy**.

The URL stays the same.

### Coming from the previous script (with a `SECRET` line in Code.gs)

Version 3 signs requests, so the old secret line is gone. After the app updates, **Backup & Sync** shows **One-time update: signed requests**:

1. **On your first device,** tap **Generate a secret** there and save it in your password manager.
2. **In Apps Script,** paste the new `Code.gs` and `appsscript.json` (the card has Copy buttons), add the secret as `PL_SECRET` (step 2 above), and deploy a new version.
3. **Enter the secret** in that card, then on each other device. Your data and the sheet stay as they are.

The old secret stops working as soon as the new version is deployed, because the script then checks only `PL_SECRET`.

## Turning it off

- **In the app:** **Disconnect** makes this device forget the URL, its signing key and the backup key. Nothing is deleted from Google or from the device.
- **To lock out every device at once:** delete `PL_SECRET` in Script properties. Every request is then refused.
- **To revoke the script's access completely:** go to your Google Account › Security › Third-party apps with account access, then remove the script. You can also delete the deployment.

## Limits to know

- **iPhone runs web apps only while they're open.** Sync and backups happen while PocketLedger is open or just reopened, never on a fixed schedule. An interrupted run is safe and continues next time; changes waiting to be sent survive closing the app.
- **Your device's clock must be right** (within 5 minutes). On iPhone, keep **Settings › General › Date & Time › Set Automatically** on.
- **Google Apps Script has daily quotas.** Personal use is far below them.
- **Renaming an account or category resends the rows that show its name.** For a heavily used account that can be hundreds of rows. They go in batches.

## Receipt photos and recovery

Replace Code.gs with this version and update the existing web app deployment to a new version. Keep the same URL, Script Properties and connected Sheet. Enable the Drive service and encrypted Drive backups. Keep your password somewhere safe. Changing it does not re-encrypt older files.

With Sheets and encrypted Drive backups configured, Save compresses the reviewed photos to JPEG (up to 24 KB per page), encrypts them together and verifies the upload. The separate **PocketLedger receipts** folder is outside daily backup rotation. The ledger, Sheet and backups store a reference. Keep that folder and the original script. Unlinking, replacing or deleting a transaction does not remove remote files. An interrupted save can also leave a file in Drive.

Save commits the transaction and compressed encrypted pages together on this device before uploading. If local storage is full, the save rolls back and the form offers compressed export. If the upload and one retry fail, open the transaction to export the pending photos. It retries while open and online with sync and Drive enabled. Check **Backup & sync** before clearing browser data. Other devices can receive a link before the photos arrive. Pending photos are only on the original device and can be lost if its browser storage is cleared. Use the share button and choose Save Images where available, or download the compressed JPEGs separately. These personal copies are outside the app and remain after sync.

Without cloud setup the default is scan only. Attaching the first photo to the ledger is optional and includes that JPEG in local data, sync and backups. Existing attachments stay as they are.

After device loss, reconnect to the same Sheet and download the ledger or restore a backup. Open a transaction and use the original backup password to unlock its Drive receipt.


Under Backup & sync, open the Google section and choose **Check receipt links** to compare this device with the connected Drive folder. The check counts extra copies of the same encrypted file. Separate scans are independent. Unlinked local pages stay on this device for review. Unlinked files may belong to other devices or backups. You can open and export them without deleting anything. Use **Retry uploads** after freeing Drive space. Update Code.gs and redeploy the existing web app to enable inventory checks.

### Replacing a phone or restoring browser data

1. Before changing devices, check pending uploads and sync the ledger. For any pending receipt, open the transaction and choose **Save encrypted recovery file**. Copy the .enc.json file off the phone. Keep the original backup password separately. JPEG exports are for viewing and cannot repair a link.
2. On the new device, connect the original Sheet and confirm the download, or restore a verified encrypted backup and reconnect the Sheet. Finish any sync decisions. Open **Backup & sync**, then the Google section and **Check receipt links**.
3. For a missing receipt, match the displayed identifier with the start of the identifier in the filename. Choose the encrypted file, enter the original password and select **Restore receipt**. Enable sync and encrypted Drive backups, then check links again. An encrypted file alone cannot recover a missing transaction. If the only copy was pending on a device that was erased, the link cannot recreate the photos.
4. For conflicting transactions, expand the receipt under each version before choosing. The discarded version is available in the resolving device’s sync history while its recovery copy is retained. Export pending photos before clearing that device.
