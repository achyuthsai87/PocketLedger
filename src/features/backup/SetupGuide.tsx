import type { ReactNode } from 'react';
import { BookOpen, Copy, ExternalLink } from 'lucide-react';
import { useUI } from '@/app/ui';
import { Card } from '@/components/ui';
import { copy } from './GoogleSetup';
import codeGs from '../../../apps-script/Code.gs?raw';
import manifestJson from '../../../apps-script/appsscript.json?raw';

const REPO = 'https://github.com/achyuthsai87/PocketLedger/blob/main/apps-script';
export const CODE_GS_URL = `${REPO}/Code.gs`;
export const MANIFEST_URL = `${REPO}/appsscript.json`;
export const README_URL = `${REPO}/README.md`;

function Step({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="group border-t border-line py-1 first:border-t-0" open={open}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        {title}<span aria-hidden className="text-ink2 transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="flex flex-col gap-2 pb-3 text-sm">{children}</div>
    </details>
  );
}

const ol = 'flex list-decimal flex-col gap-1.5 pl-5';

/** Everything about backup and Google setup in one place, with the script one tap away. */
export function SetupGuideCard() {
  const { toast } = useUI();
  const copyFile = async (text: string, name: string) => {
    if (await copy(text)) toast(`${name} copied. Paste it in Apps Script.`);
    else toast('Couldn’t copy here. Use “Open on GitHub” instead.', { tone: 'error' });
  };
  return (
    <Card title="How backup and sync work">
      <div className="flex items-start gap-3 rounded-2xl bg-accent-t p-3">
        <BookOpen className="mt-0.5 size-5 flex-none text-accent" aria-hidden />
        <p className="text-sm">PocketLedger has no server and no account. Your records live on this device. For a cloud copy, you add a small script to a Google Sheet in <strong>your own</strong> Google account. It takes about 10 minutes, and a computer makes the first setup easier.</p>
      </div>

      <p className="mt-4 text-sm font-semibold">Get the script</p>
      <p className="muted text-[13px]">Two files go into Apps Script. Copy them here, or open them on GitHub.</p>
      <ul className="mt-2 flex flex-col divide-y divide-line">
        {([['Code.gs', 'The script', codeGs, CODE_GS_URL], ['appsscript.json', 'Its permissions', manifestJson, MANIFEST_URL]] as const).map(([name, what, text, url]) => (
          <li key={name} className="flex items-center gap-2 py-2">
            <span className="min-w-0 flex-1"><span className="block font-semibold">{name}</span><span className="muted block text-[13px]">{what}</span></span>
            <button type="button" className="btn btn-primary px-3" onClick={() => void copyFile(text, name)} aria-label={`Copy ${name}`}><Copy className="size-4" aria-hidden />Copy</button>
            <a className="btn px-3" href={url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${name} on GitHub`}><ExternalLink className="size-4" aria-hidden />GitHub</a>
          </li>
        ))}
      </ul>
      <p className="muted mt-2 text-[13px]">On GitHub, tap the <strong>copy icon</strong> (“Copy raw file”) at the top right of the code. On a phone, if you don’t see it, tap <strong>Raw</strong>, then select all and copy.</p>

      <div className="mt-4">
        <Step title="1. What is saved where">
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            <li><strong>This device</strong> holds the master copy. Every change is saved here first, even offline.</li>
            <li><strong>Google Sheet</strong> (optional): a readable copy kept up to date about 12 seconds after each change while the app is open. Your other devices sync through it.</li>
            <li><strong>Google Drive</strong> (optional): a daily backup, encrypted on this device with your backup password before upload.</li>
            <li><strong>Files</strong>: an export from the Export card above, which you keep wherever you like.</li>
          </ul>
          <p className="muted text-[13px]">Browsers can clear a website’s storage, so keep at least one of these on.</p>
        </Step>
        <Step title="2. Create the sheet and paste the script">
          <ol className={ol}>
            <li>Create a new Google Sheet, for example “PocketLedger”. Don’t share it.</li>
            <li>Open <strong>Extensions › Apps Script</strong>.</li>
            <li>Delete everything in <strong>Code.gs</strong> and paste the copied Code.gs. There is nothing to edit in it.</li>
            <li>Open <strong>Project Settings</strong> (the gear) and tick <strong>Show “appsscript.json” manifest file in editor</strong>.</li>
            <li>Back in the editor, open <strong>appsscript.json</strong>, delete everything and paste the copied appsscript.json.</li>
            <li>Save the project (the disk icon).</li>
          </ol>
        </Step>
        <Step title="3. Add your secret to the script">
          <ol className={ol}>
            <li>In the <strong>Connect Google Sheets & Drive</strong> card above, tap <strong>Generate a secret (first time only)</strong>.</li>
            <li>Copy it and save it in your password manager (on iPhone, the Passwords app works). You’ll need it for every device.</li>
            <li>In Apps Script: <strong>Project Settings › Script Properties › Add script property</strong>. Property: <code>PL_SECRET</code>. Value: the secret. Then <strong>Save script properties</strong>.</li>
          </ol>
          <p className="muted text-[13px]">The secret never leaves your devices and your script. It isn’t in the code, on GitHub or in backups.</p>
        </Step>
        <Step title="4. Deploy it as a web app">
          <ol className={ol}>
            <li>Click <strong>Deploy › New deployment</strong>, then the gear next to “Select type” › <strong>Web app</strong>.</li>
            <li>Execute as: <strong>Me</strong>. Who has access: <strong>Anyone</strong>.</li>
            <li>Click <strong>Deploy</strong> and allow the permissions. If Google says “Google hasn’t verified this app”, that’s because it’s your own script: choose <strong>Advanced › Go to (your project)</strong>.</li>
            <li>Copy the <strong>Web app URL</strong>. It ends in <code>/exec</code>.</li>
          </ol>
          <p className="muted text-[13px]">“Anyone” is needed because the app doesn’t sign in to Google. Every request is signed with your secret, so without it nobody can read or change anything, even with the URL. The script can only open this sheet and the files it creates.</p>
        </Step>
        <Step title="5. Connect this device">
          <ol className={ol}>
            <li>Paste the URL in <strong>Connect Google Sheets & Drive</strong>, name this device and tap <strong>Connect</strong>.</li>
            <li>An empty sheet gets your records. If the sheet already has records, you see what’s in it and nothing downloads until you confirm.</li>
            <li>To turn on <strong>daily Drive backups</strong>, choose a backup password (at least 10 characters) and save it in your password manager too.</li>
          </ol>
          <p className="muted text-[13px]"><strong>Another device or a reinstall:</strong> paste the same URL and the secret. Nothing else is needed.</p>
        </Step>
        <Step title="6. Daily backups and restoring">
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            <li>A Drive backup runs when you open the app and the last one is over 24 hours old, or when you tap <strong>Back up now</strong>.</li>
            <li>Drive keeps the last 30 daily backups, plus one a week for 12 weeks and one a month for 12 months.</li>
            <li>To restore, open <strong>Backups in Google Drive</strong>, pick one and type its password. A file goes through <strong>Restore from a file</strong>. A safety copy of this device is kept first.</li>
            <li><strong>If you lose the backup password, those backups can’t be opened by anyone.</strong> The Google Sheet is a separate, readable copy that can still restore your data.</li>
          </ul>
        </Step>
        <Step title="7. Updating the script">
          <p>When the app says your sheet runs an older script:</p>
          <ol className={ol}>
            <li>Copy the latest Code.gs and appsscript.json above and paste them over the old ones. Save.</li>
            <li><strong>Deploy › Manage deployments</strong>, then the pencil (Edit) › Version: <strong>New version</strong> › <strong>Deploy</strong>. The URL stays the same.</li>
          </ol>
        </Step>
        <Step title="8. If something goes wrong">
          <ul className="flex list-disc flex-col gap-1.5 pl-5">
            <li>Open the web app URL in a browser. You should see <code>"setup":"ready"</code>. <code>"needed"</code> means <code>PL_SECRET</code> is missing or too short.</li>
            <li><strong>Needs your secret</strong>: paste it again from your password manager.</li>
            <li>A lost device or leaked secret: use <strong>Change secret</strong> on a device that still works. The lost one is locked out.</li>
            <li>Don’t edit records in the sheet by hand. A damaged row shows up as a conflict that you can overwrite.</li>
          </ul>
          <a className="btn mt-1 self-start" href={README_URL} target="_blank" rel="noreferrer noopener"><ExternalLink className="size-4" aria-hidden />Full guide on GitHub</a>
        </Step>
      </div>
    </Card>
  );
}
