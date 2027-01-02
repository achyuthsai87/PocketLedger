import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { plan, styles } from './plan.mjs';
import { candidate } from './promote.mjs';

test('mixed, unknown, financial and scheduled changes run full coverage', () => {
  for (const paths of [[], ['package-lock.json'], ['README.md','src/money.ts'], ['new.css']]) {
    const {matrix,specs} = plan(paths);
    assert.deepEqual(specs, []);
    assert.equal(matrix.include.length, 8);
  }
});

test('focused coverage keeps both engines and real smoke and feature specs', () => {
  for (const [file, names] of Object.entries(styles)) {
    assert.ok(existsSync(file), file);
    const {matrix,specs} = plan([file]);
    assert.deepEqual(matrix.include.map(x => x.engine), ['webkit','chromium']);
    for (const name of ['sync','foundations',...names]) assert.ok(specs.includes('e2e/'+name+'.spec.ts'));
    for (const spec of specs) assert.ok(existsSync(spec), spec);
  }
});

const repo = {full_name:'owner/app'};
const pr = {merged_at:'today', merge_commit_sha:'merge', base:{repo,ref:'main'}, head:{repo,sha:'head'}};
const run = {id:42, head_sha:'head', head_repository:repo, event:'pull_request',
  path:'.github/workflows/ci.yml', conclusion:'success'};
const site = {id:7, name:'site-tree', expired:false, size_in_bytes:123};

function lookup({pull=pr, tree='tree', workflow=run, artifact=site}={}) {
  const responses = {
    '/commits/merge/pulls':[pull],
    '/git/commits/head':{tree:{sha:tree}},
    '/actions/workflows/ci.yml/runs?event=pull_request&head_sha=head&per_page=1':{workflow_runs:[workflow]},
    '/actions/runs/42/artifacts':{artifacts:[artifact]},
  };
  return candidate(async path => responses[path],repo.full_name,'merge','tree');
}

test('promote only an exact, successful same-repo build', async () => {
  assert.deepEqual(await lookup(),{run:42,artifact:7});
  for (const input of [
    {pull:{...pr,head:{...pr.head,repo:null}}}, {pull:{...pr,merge_commit_sha:'other'}},
    {tree:'other'}, {workflow:{...run,head_sha:'old'}}, {workflow:{...run,conclusion:'failure'}},
    {workflow:{...run,head_repository:{full_name:'fork/app'}}},
    {artifact:{...site,expired:true}}, {artifact:{...site,name:'site-old'}},
  ]) assert.equal(await lookup(input),undefined);
});
