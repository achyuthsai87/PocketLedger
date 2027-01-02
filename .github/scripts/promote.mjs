import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Only promote an immutable artifact from this repository's successful PR workflow.
// Forks, stale heads, changed merge results and unavailable metadata use fresh CI.
export async function candidate(get, repo, sha, tree) {
  const prs=await get('/commits/'+sha+'/pulls');
  const pr=prs.find(p=>p.merged_at && p.merge_commit_sha===sha && p.base.ref==='main' &&
    p.head.repo?.full_name===repo && p.base.repo.full_name===repo);
  if (!pr) return;
  const head=pr.head.sha;
  const commit=await get('/git/commits/'+head);
  if (commit.tree.sha!==tree) return;
  const runs=await get('/actions/workflows/ci.yml/runs?event=pull_request&head_sha='+head+'&per_page=1');
  const run=runs.workflow_runs[0];
  if (!run || run.head_sha!==head || run.head_repository?.full_name!==repo ||
      run.event!=='pull_request' || run.path!=='.github/workflows/ci.yml' || run.conclusion!=='success') return;
  const {artifacts}=await get('/actions/runs/'+run.id+'/artifacts');
  const site=artifacts.find(a=>a.name==='site-'+tree && !a.expired && a.size_in_bytes>0);
  if (site) return {run:run.id,artifact:site.id};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {GITHUB_API_URL, GITHUB_REPOSITORY:repo,GITHUB_SHA:sha,GH_TOKEN}=process.env;
  async function get(path) {
    const res=await fetch(GITHUB_API_URL+'/repos/'+repo+path,{
      headers:{Authorization:'Bearer '+GH_TOKEN},signal:AbortSignal.timeout(12000)
    });
    if(!res.ok) throw new Error('GitHub API returned '+res.status);
    return res.json();
  }
  try {
    const tree=execFileSync('git',['rev-parse','HEAD^{tree}'],{encoding:'utf8'}).trim();
    const match=await candidate(get,repo,sha,tree);
    if(match) appendFileSync(process.env.GITHUB_OUTPUT,'run='+match.run+'\nartifact='+match.artifact+'\n');
    console.log(match ? 'Reusing tested artifact '+match.artifact+' from run '+match.run : 'No exact match. Running full verification.');
  } catch(error) { console.warn('Full verification required:',error.message); }
}
