// Fails if a tracked file looks like a PocketLedger backup or export.
// Run in CI before every deploy; also runnable locally: node scripts/check-no-financial-data.mjs
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let files = [];
try {
  files = execSync('git ls-files', { encoding: 'utf8' }).split('\n').filter(Boolean);
} catch (error) {
  if (process.env.CI) throw error;
  console.log('Not a git checkout; nothing to check.');
  process.exit(0);
}
const suspicious = [];
for (const f of files) {
  if (!/\.(json|csv)$/i.test(f) || /^(package(-lock)?|tsconfig[\w.]*)\.json$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  const looksLikeExport = /^Date,Type,Status,Account,Category,Amount,Currency/m.test(text) || /^Date,Transaction ID,Type,Status,/m.test(text);
  if (/"format"\s*:\s*"pocketledger-backup/.test(text) || looksLikeExport) suspicious.push(f);
}
if (suspicious.length) {
  console.error('These files look like financial backups or exports and must not be committed:\n' + suspicious.map((f) => `  ${f}`).join('\n'));
  process.exit(1);
}
console.log(`Checked ${files.length} tracked files: no financial data found.`);
