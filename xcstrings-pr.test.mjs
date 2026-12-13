import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

test('uses event revisions and base glossary, then packages only the decision and review',()=>{
  const root=mkdtempSync(join(tmpdir(),'apple-pr-test-'));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  git('init','-q');
  git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
  git('config','core.autocrlf','false');
  const fixture=name=>readFileSync(new URL('./fixtures/french-shop/'+name,import.meta.url));
  const catalog='French Shop.xcstrings',glossary='glossary.json';
  const save=(path,data)=>writeFileSync(join(root,path),data);
  save(catalog,fixture('base.xcstrings'));save(glossary,fixture(glossary));
  git('add','.');git('commit','-qm','base');
  const base=git('rev-parse','HEAD');
  save(catalog,fixture('release.xcstrings'));
  save(glossary,fixture(glossary).toString().replace('Ouvert','Ouvrir'));
  git('add','.');git('commit','-qm','head');
  const head=git('rev-parse','HEAD');
  save(catalog,'uncommitted text');
  function review(headSha,configured=catalog) {
    save('event.json',JSON.stringify({number:7,pull_request:{base:{sha:base},head:{sha:headSha}}}));
    save('outputs','');
    execFileSync(process.execPath,[fileURLToPath(new URL('./xcstrings-pr/run.mjs',import.meta.url))],{env:{
      ...process.env,GITHUB_EVENT_NAME:'pull_request',GITHUB_EVENT_PATH:join(root,'event.json'),
      GITHUB_OUTPUT:join(root,'outputs'),RUNNER_TEMP:root,GITHUB_WORKSPACE:root,INPUT_CATALOG:configured,INPUT_GLOSSARY:glossary}});
    const [status,dir,summaryFile]=readFileSync(join(root,'outputs'),'utf8').trim().split('\n');
    const artifact=dir.slice('artifact-directory='.length);
    assert.deepEqual(readdirSync(artifact).sort(),['receipt.json','review.md']);
    const receipt=JSON.parse(readFileSync(join(artifact,'receipt.json'),'utf8'));
    assert.equal(status,'status='+receipt.status);
    assert.equal(readFileSync(join(artifact,'review.md'),'utf8'),receipt.markdown+'\n');
    const summary=readFileSync(summaryFile.slice('summary-file='.length),'utf8');
    assert.ok(summary.includes('**'+receipt.status+'**'));
    if(receipt.status==='REVIEW') {
      assert.ok(summary.includes('Label: "store.open"'));
      assert.ok(summary.includes('Current wording: "Ouvrir"'));
      assert.ok(summary.includes('Client-approved wording: "Ouvert"'));
      assert.doesNotMatch(summary,/Paiement|checkout/);
    }
    return receipt;
  }
  const result=review(head);
  assert.equal(result.status,'REVIEW');
  assert.deepEqual(result.revision,{number:7,base,head});
  assert.deepEqual(result.findings.map(f=>[f.key,f.preferred]),[['store.open','Ouvert']]);
  assert.equal(review(base).status,'PASS');
  assert.equal(review(head,'missing.xcstrings').status,'INVALID_INPUT');
  assert.equal(review(head,'../French Shop.xcstrings').status,'INVALID_INPUT');
});
