# Google Drive pilot

This is an optional, session-based alternative to the existing Apps Script setup. The app stores encrypted whole-ledger versions in Google's private app data folder. It never updates or deletes Drive files. Google Sheets sync and the older daily Drive backups remain independent. Neither migrates automatically.

## Configure once for the app

1. In the PocketLedger Google Cloud project, enable the Google Drive API. Configure the OAuth consent screen, support contact, privacy policy and test users. Request only `https://www.googleapis.com/auth/drive.appdata`.
2. Create an OAuth client of type **Web application**. Add the authorized JavaScript origin `https://achyuthsai87.github.io` without the repository path. For local testing add `http://localhost:4173`. Google authorizes an entire origin. Use a dedicated origin before opening access to the public if other apps on the shared host are outside your control.
3. For a local trial set `VITE_GOOGLE_CLIENT_ID` in `.env.local`, then run `npm run build` and `npm run preview`. For GitHub Pages put the public web client ID in `src/app/drive-config.json` after testing. Never put a client secret or access token in the repository. An empty client ID keeps the option hidden.
4. Complete the Google publishing requirements for your audience. Keep the same project for future releases so users retain access to their app files.

## Release checks

Use synthetic data and a test Google account. Test Safari and the installed iPhone app separately. Check blocked popups, cancelling consent, expired access and offline recovery. Verify the displayed email before uploading. Connect on a second device, unlock the first version, check the account and transaction counts and confirm restore. Verify the local undo copy. Make a change on each device, then sync one at a time. A conflict must leave both copies intact. Check the existing Sheets connection after restoring.

The Google Identity script loads only when the user chooses Connect. The token stays in memory for the current screen and expires automatically. Ending a session discards it locally. To revoke the grant, use Google Account permissions. The recovery password is required again on the next operation and cannot be recovered by Google.

## Current limits

Sync now compares whole encrypted versions. A downloaded replacement requires confirmation and keeps a safety copy. This pilot has no background refresh, automatic record merging or pruning. Simultaneous uploads can create sibling versions. The app refuses further uploads in that case. Export an encrypted local file before reviewing the competing versions. The pilot limits encrypted uploads to 5 MB. Keep a separate encrypted file for recovery if Google access is lost.
