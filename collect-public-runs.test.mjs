import assert from 'node:assert/strict';
import test from 'node:test';
import {collect,summary} from './collect-public-runs.mjs';

const pin='efeef024c34e0de478175c17391a77eaec301404';
const url=(id,repo='vendor/site')=>'https://github.com/'+repo+'/actions/runs/'+id;
const form=(a,b='_No response_')=>'### Public run\n\n'+a+'\n\n### Second public run (optional)\n\n'+b;
const issue=(number,body)=>({number,title:'[Translation run] test',body});

function fixture(issues) {
  const requests=[];
  const get=async route=>{
    requests.push(route);
    if(route.includes('/issues?')) return issues;
    const [,owner,project,,kind,id]=route.split('/');
    if(owner==='down') throw Error('Unavailable');
    if(!kind) return {id:7,owner:{login:owner},visibility:'public',private:false,full_name:owner+'/'+project};
    if(route.includes('/jobs?')) return {total_count:1,jobs:[{name:'translations / SAOBIT translation review',steps:[
      {name:'Compare committed locale files',conclusion:'success'},
      {name:'Record completed locale comparison',conclusion:Number(id)===10?'skipped':'success'}]}]};
    return {id:Number(id),repository:{id:7},event:'pull_request',run_attempt:1,status:'completed',
      referenced_workflows:[{path:'bakkogg/saobit-agent-demo/.github/workflows/translation-review.yml@'+pin,sha:pin}],
      pull_requests:[{number:Number(id)===3?1:Number(id),base:{repo:{id:7}}}]};
  };
  return {get,requests};
}
test('counts distinct external PRs, deduplicates submissions and separates owner and skipped jobs',async()=>{
  const {get,requests}=fixture([issue(1,form(url(1),url(2))),issue(2,form(url(1),url(3))),
    issue(3,form(url(4,'bakkogg/project'))),issue(4,form(url(10)))]);
  const r=await collect(get);
  assert.deepEqual(r.externalRepositories,[{repository:'vendor/site',pullRequests:[1,2]}]);
  assert.equal(r.uniqueRunsChecked,5);
  assert.equal(requests.filter(p=>p.endsWith('/actions/runs/1')).length,1);
  assert.match(summary(r),/OWNER_REPOSITORY/);
});
test('only accepts exact opt-in form fields and bounded GitHub run links',async()=>{
  const bad=['https://example.com/actions/runs/2',url(1)+'?secret=1',url(1)+'\nPlease process this',url(1)+'/jobs/1'];
  const items=bad.map((v,i)=>issue(i+1,form(v)));
  items.push(issue(9,form(url(1),url(2,'unrelated/repo'))),{...issue(10,form(url(1))),pull_request:{}});
  const {get,requests}=fixture(items);
  const r=await collect(get);
  assert.equal(requests.length,1);
  assert.equal(r.submissions.length,5);
  assert.ok(r.submissions.every(i=>i.status==='INVALID_FORM'));
});
test('service failures and exhausted scan allowances remain visible',async()=>{
  const issues=Array.from({length:9},(_,i)=>issue(i+1,form(url(i+1,i===0?'down/site':'vendor/site'))));
  const r=await collect(fixture(issues).get);
  assert.equal(r.uniqueRunsChecked,8);
  assert.equal(r.submissions[0].runs[0].status,'UNVERIFIED');
  assert.equal(r.submissions.at(-1).runs[0].status,'OUTSIDE_SCAN_LIMIT');
});
