/**
 * Writes a backup file of five years of realistic activity (about 10,000 transactions) for the browser
 * rendering benchmark (e2e/render-perf.spec.ts), which restores it through the app's own Restore screen.
 * Runs only when PERF_FIXTURE names the file to write; the file is checked with the app's own reader first.
 */
import { expect, it } from 'vitest';
import { generateLedger } from './generate';
import { backupFileFor, readBackup } from '@/data/backup';
import { defaultSettings } from '@/data/db';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
it.runIf(env.PERF_FIXTURE)('writes the large-ledger backup', { timeout: 120_000 }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const from = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;
  const g = generateLedger({ from, to: today, perDay: 5 });
  const settings = { ...defaultSettings(), onboarded: true, baseCurrency: 'USD' };
  const data = { ...g.state, budgets: [], goals: [], goalContributions: [], savedFilters: [], recurring: [], holdings: [], settings };
  const file = await backupFileFor(data as never, 'perf');
  const text = JSON.stringify(file);
  expect((await readBackup(text)).ok).toBe(true);
  const fsModule: string = 'node:fs';
  const { writeFileSync } = await import(/* @vite-ignore */ fsModule) as { writeFileSync: (path: string, data: string) => void };
  writeFileSync(env.PERF_FIXTURE!, text);
});
