import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const styles = {
  'src/features/analytics/analytics-period.css': ['analytics-filters', 'financial-views', 'session'],
  'src/features/analytics/dashboard.css': ['analytics-filters', 'financial-views', 'session'],
  'src/features/accounts/account-screen.css': ['account-actions', 'account-insights', 'financial-views'],
  'src/features/activity/activity.css': ['activity-actions', 'activity-chart', 'activity-review', 'transaction-detail'],
};

// Only allowlisted presentation changes qualify. Unknown or mixed changes run everything.
export function plan(paths) {
  const focused = paths.length > 0 && paths.every(p => Object.hasOwn(styles,p) ||
    /^(README\.md|docs\/.*\.md)$/.test(p));
  const specs = focused ? [...new Set(['foundations','mvp','sync','accessibility-keys',
    ...paths.flatMap(p => styles[p] ?? [])])].map(s => 'e2e/'+s+'.spec.ts') : [];
  const include = [];
  for (const [project,engine,workers,count] of [['iphone','webkit',2,5],['desktop','chromium',3,3]]) {
    const total = focused ? 1 : count;
    for (let shard=1; shard<=total; shard++) include.push({project,engine,workers,shard,total});
  }
  return {matrix:{include},specs};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync('git',args,{encoding:'utf8'});
  const paths = process.env.GITHUB_EVENT_NAME==='pull_request'
    ? git('diff','--name-only','--no-renames','-z','HEAD^1','HEAD').split('\0').filter(Boolean) : [];
  const {matrix,specs}=plan(paths);
  const tree=git('rev-parse','HEAD^{tree}').trim();
  appendFileSync(process.env.GITHUB_OUTPUT, 'tree='+tree+'\nmatrix='+JSON.stringify(matrix)+'\nspecs='+specs.join(' ')+'\n');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,'Browser coverage: '+(specs.join(', ')||'full suite')+'\n\nSource tree: '+tree+'\n');
}
