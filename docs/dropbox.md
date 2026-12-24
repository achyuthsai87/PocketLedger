# Dropbox backup setup

Configure once for PocketLedger. Individual users only authorize the app and choose a recovery password.

1. In the [Dropbox App Console](https://www.dropbox.com/developers/apps), create a scoped app with **App folder** access. The app console controls the storage boundary. Do not choose Full Dropbox.
2. Enable only `account_info.read`, `files.metadata.read`, `files.content.read` and `files.content.write`. Add the exact redirect URI `https://achyuthsai87.github.io/PocketLedger/` including the trailing slash. For a local preview add `http://localhost:4173/`.
3. Use the **public app key** in `VITE_DROPBOX_APP_KEY` for local builds. Run `npm run build` then `npm run preview`. Never put an app secret or access token in GitHub. The client uses the OAuth authorization code flow with PKCE and short-lived access tokens. The temporary sign-in verifier stays in session storage. The token is only held in memory.
4. Test with sample data in Safari and the installed iPhone app. Check cancellation, account identity, backup verification and recovery on another device. If the browser opens a different session on return, sign-in fails safely. Repeat in the original browser. Complete Dropbox production access requirements before rollout. Set `appKey` in `src/app/dropbox-config.json` for GitHub Pages. Without a key the option is hidden.

## Recovery

Open Backup & sync, connect to the correct Dropbox account and enter the recovery password used for the chosen version. Tap Review and check the date and counts before confirming replacement. The app keeps a local safety copy. Every upload uses a new filename, and the app does not delete old copies. Manage space from Dropbox and keep a separate encrypted export. Dropbox cannot reset a backup password. Ending a session clears local access. Revoke app permissions from Dropbox settings.

This option provides manual backup and restore. It does not merge, sync or prune records in the background.
