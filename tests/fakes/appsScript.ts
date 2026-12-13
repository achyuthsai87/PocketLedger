import codeGs from '../../apps-script/Code.gs?raw';
import { loadAppsScriptFrom, type FakeDrive, type FakeScript, type FakeSpreadsheet } from './appsScriptCore';

export * from './appsScriptCore';

/** The real apps-script/Code.gs, run against an in-memory sheet and Drive. */
export function loadAppsScript(secret: string, opts: { ss?: FakeSpreadsheet; drive?: FakeDrive | null; props?: Map<string, string> } = {}): FakeScript {
  return loadAppsScriptFrom(codeGs, secret, opts);
}
