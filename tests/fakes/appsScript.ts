import codeGs from '../../apps-script/Code.gs?raw';
import { loadAppsScriptFrom, type FakeDrive, type FakeScript, type FakeSpreadsheet } from './appsScriptCore';

export * from './appsScriptCore';

/** The real apps-script/Code.gs, run against an in-memory sheet and Drive. */
export function loadAppsScript(secret: string | null, opts: { ss?: FakeSpreadsheet; drive?: FakeDrive | null; props?: Map<string, string>; now?: () => number } = {}): FakeScript {
  return loadAppsScriptFrom(codeGs, secret, opts);
}
