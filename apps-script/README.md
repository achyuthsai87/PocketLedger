# PocketLedger: Google Sheets sync and Drive backups

PocketLedger keeps your records on your device. If you want a cloud copy, you set up two things in your own Google account:

- A **Google Sheet** that stays up to date with your records.
- **Daily encrypted backups** in Google Drive.

Both work through one small Apps Script that you paste into your sheet. There is no PocketLedger server. Your data goes only to your own Google account.

## What you need

- A Google account.
- About 10 minutes.
- A computer is easiest for the first setup. The Apps Script editor is hard to use on a phone.

## 1. Create the sheet and paste the script

1. Create a new Google Sheet, for example "PocketLedger".
2. Open **Extensions › Apps Script**.
3. Delete everything in `Code.gs` and paste in [`Code.gs`](./Code.gs). In the app you can tap **Copy Code.gs** instead.
4. Near the top, change the secret line. Pick something long and random, at least 16 characters:
   ```js
   const SECRET = "CHANGE-ME-TO-SOMETHING-LONG";
   ```
   Keep this secret private. It works like a password.
5. Open **Project Settings** (the gear icon) and tick **Show "appsscript.json" manifest file in editor**.
6. Back in the editor, open `appsscript.json` and replace it with [`appsscript.json`](./appsscript.json), or use **Copy appsscript.json** in the app. This file gives the script only the narrow permissions listed below, and it turns on the Drive service that the backups use.
7. Save the project (the disk icon).

## 2. Deploy it as a web app

1. Click **Deploy › New deployment**.
2. Under the gear next to "Select type", choose **Web app**.
3. Set **Execute as** to **Me** and **Who has access** to **Anyone**.
4. Click **Deploy**. Google shows its permission screen; review the permissions and allow them. Because this is your own unpublished script, Google may say "Google hasn't verified this app". Choose **Advanced › Go to (your project)** to continue.
5. Copy the **Web app URL**. It ends in `/exec`.

### Why "Anyone"

- **The app has no server and doesn't sign you in to Google.** An iPhone home-screen app can't reliably show Google's sign-in, and browser tokens expire after an hour. So the script has to accept requests without a Google sign-in.
- **The secret is what protects it.** Every request must carry your secret, which travels inside the request body over HTTPS, never in the URL. Wrong secrets are rejected and slowed down.
- **Treat the URL and the secret together like a password.** Anyone who has both can read and change your sheet.

## 3. Connect PocketLedger

1. In PocketLedger, open **Settings › Backup & Sync**.
2. Paste the web app URL and the same secret, give the device a name, and tap **Connect**.
3. What happens next depends on what's already there:
   - **The sheet is empty:** your records are uploaded.
   - **The sheet has records and this device has none:** the device loads them from the sheet.
   - **Both have records:** you choose which to keep. Nothing is merged without you.
4. To turn on **daily encrypted backups**, choose a backup password (at least 10 characters). Save it in a password manager.

Repeat step 3 on each device (iPhone, laptop). Use the same URL and secret.

## Permissions the script asks for

| Permission | Why |
|---|---|
| See and edit **this spreadsheet only** (`spreadsheets.currentonly`) | Writing the sync tabs. It can't open your other sheets. |
| See and edit **only the Drive files this script creates** (`drive.file`) | The "PocketLedger backups" folder and its files. It can't see your other Drive files. |
| Connect to an external service (`script.external_request`) | Downloading one of its own backup files when you restore. The only address it calls is Google's own Drive API. |

The script writes nothing to logs.

## How sync works

- **The device is the master copy.** Every change is saved on your device first, even offline.
- **Only changes are sent.** About 12 seconds after your last change, while the app is open, the changed records go to the sheet in one batch. Unchanged records are not uploaded.
- **Each record is one row,** with a stable ID and a revision in hidden columns. A transaction and all of its debit and credit lines share one row, so the sheet never holds half a transaction.
- **Retries never duplicate.** Sending the same change again is recognised by its revision and ignored.
- **Deleting a record keeps its row.** The row is marked **Removed = Yes**.
- **Changes from your other devices are checked first.** They're applied all together only if your books still balance. Otherwise nothing is applied and you're told why.
- **Two devices changing the same record is a conflict.** Neither version is overwritten. Both are kept, and **Backup & Sync** asks you which to keep.
- **Removing many records at once pauses sync** until you confirm. So does restoring a backup.

The sheet has these tabs:

- **Transactions**
- **Accounts**
- **Categories**
- **Card Statements**
- **Budgets**
- **Savings Goals**
- **Goal Contributions**
- **Saved Filters**
- **Settings**: your name, main currency, week and month start. Theme and other look-and-feel options stay per device.
- **Sync Metadata**

A Recurring Transactions tab will come when PocketLedger has recurring transactions. Columns starting with `_` are hidden; the app restores only from those.

Please don't edit records in the sheet. If a row is changed by hand, the app treats it as untrusted:

- **It must pass the same checks as any other change** before it's applied.
- **If it's damaged, it's shown as a conflict.** You can then overwrite it with your device's version.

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
- **On a new device:** open **Backups in Google Drive**, pick one, and type the password.
- **If you lose the password, those backups can't be opened by anyone, including you.** The app warns you about this when you set it. Your **Google Sheet is a separate, readable copy** that can still restore your data.
- **Changing the password** applies to new backups only. Older backups still need the password they were made with.

**The Google Sheet is not encrypted.** It's readable by anyone with access to your Google account. Keep 2-Step Verification on for that account.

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

The restore itself is all or nothing. After a restore, sync pauses until you decide whether the sheet should be updated to match.

## Testing it

**Sync**
1. Add a transaction.
2. Within about 15 seconds the row appears in **Transactions**.
3. Edit the transaction: the same row updates.
4. Delete it and empty **Deleted items**: the row shows **Removed = Yes**.

**Offline**
1. Turn on airplane mode and add a transaction. The status shows **Waiting for connection**.
2. Turn airplane mode off and reopen the app. It syncs.

**Two devices**
1. Connect a second device, add something there, and sync.
2. Open the first device: it gets the change.
3. Edit the same transaction on both while one is offline: you're asked to choose.

**Backups**
1. Tap **Back up now**. The file appears in Drive's **PocketLedger backups** folder.
2. **Backups in Google Drive** lists it.

**Restore**
1. Restore that backup.
2. Then tap **Undo the last restore**.

## Updating the script

When a new PocketLedger version needs a newer script, the app says so.

1. Paste the new `Code.gs`, keeping your SECRET line.
2. Choose **Deploy › Manage deployments › Edit › Version: New version › Deploy**.

The URL stays the same.

## Turning it off

- **In the app:** **Disconnect Google** makes this device forget the URL, the secret and the backup key. Nothing is deleted from Google or from the device.
- **To revoke the script's access completely:** go to your Google Account › Security › Third-party apps with account access, then remove the script. You can also delete the deployment.

## Limits to know

- **iPhone runs web apps only while they're open.** Sync and backups happen while PocketLedger is open or just reopened, never on a fixed schedule. An interrupted run is safe and continues next time.
- **Google Apps Script has daily quotas.** Personal use is far below them.
- **Renaming an account or category resends the rows that show its name.** For a heavily used account that can be hundreds of rows. They go in one batch.
