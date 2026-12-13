import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

for (const filename of ['', 'translation.json']) {
  test('commit comparison, corrections and scope: '+(filename || 'flat files'),() => {
    const temp = mkdtempSync(join(tmpdir(),'saobit-change-test-')), repo = join(temp,'repo');
    mkdirSync(repo);
    const git = (...args) => execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
    git('init','-q');
    const commit = () => {
      git('add','-A');
      git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','fixture');
      return git('rev-parse','HEAD');
    };
    const file = locale => join(repo,'locales',locale+(filename ? '/'+filename:'.json'));
    function write(locale,data) {
      mkdirSync(dirname(file(locale)),{recursive:true});
      writeFileSync(file(locale),JSON.stringify(data));
    }
    function run(base,head,expected,extra = {}) {
      const output = join(temp,'outputs');
      writeFileSync(output,'');
      writeFileSync(join(temp,'summary'),'');
      const action = fileURLToPath(new URL('./changed-locales/run.mjs',import.meta.url));
      const p = spawnSync(process.execPath,[action],{cwd:temp,encoding:'utf8',env:{...process.env,
        GITHUB_STEP_SUMMARY:join(temp,'summary'),GITHUB_WORKSPACE:repo,GITHUB_OUTPUT:output,RUNNER_TEMP:temp,INPUT_SOURCE:'en',INPUT_TARGETS:'de,fr',
        INPUT_DIRECTORY:'locales',INPUT_BASE:base,INPUT_HEAD:head,INPUT_FILENAME:filename,...extra}});
      assert.equal(p.status,({PASS:0,NO_CHANGES:0,REVIEW:1,INVALID_INPUT:2})[expected],p.stdout+p.stderr);
      const receiptPath = readFileSync(output,'utf8').trim().split('\n')[1].slice(8);
      const receipt = JSON.parse(readFileSync(receiptPath));
      assert.equal(receipt.status,expected);
      return receipt;
    }
    write('en',{a:'Hello {{name}}'}); write('de',{a:'Hallo {{name}}'}); write('fr',{a:'Salut {{name}}'});
    const base = commit();
    writeFileSync(join(repo,'about.txt'),'Hello');
    const unrelated = commit();
    assert.equal(run(base,unrelated,'NO_CHANGES').results.length,0);
    write('de',{a:'Hallo'});
    const changed = commit();
    write('de',{a:'uncommitted {{name}}'});
    const r = run(base,changed,'REVIEW');
    assert.equal(r.results.length,1);
    assert.equal(r.results[0].findings[0].candidatePointer,'/a');
    const corrected = commit();
    assert.deepEqual(run(changed,corrected,'REVIEW').results[0].wordingChangedPaths,['/a']);
    write('de',{a:'Hallo {{nom}}'});
    const typo=commit();
    write('de',{a:'Hallo {{name}}'});
    const fix=commit();
    assert.deepEqual(run(typo,fix,'PASS').results[0].fixedPlaceholders,['/a']);
    assert.match(readFileSync(join(temp,'summary'),'utf8'),/Placeholder fixed at <code>\/a<\/code>/);
    write('de',{a:'Hallo {{name}}',b:'Privater Text'});
    const additional=commit();
    const held=run(typo,additional,'REVIEW',{GITHUB_ACTIONS:'true'});
    assert.deepEqual(held.results[0].otherChangedPaths,['/b']);
    const rendered=readFileSync(join(temp,'summary'),'utf8');
    assert.match(rendered,/Also changed outside the original findings: <code>\/b<\/code>/);
    assert.doesNotMatch(rendered,/Privater Text/);
    write('en',{a:'Hello {{name}}',b:'New message'});
    const fanout = commit();
    assert.equal(run(corrected,fanout,'REVIEW').results.length,2);
    unlinkSync(file('fr'));
    const removed = commit();
    assert.equal(run(fanout,removed,'REVIEW').results[0].reason,'TARGET_REMOVED');
    assert.equal(run(base,base,'INVALID_INPUT',{INPUT_TARGETS:'it'}).results[0].reason,'TARGET_NOT_CONFIGURED_AT_PATH');
    run(base,base,'INVALID_INPUT',{INPUT_HEAD:'HEAD'}); run(base,base,'INVALID_INPUT',{INPUT_FILENAME:'../private.json'});
    writeFileSync(file('de'),'{"a":"Hallo","a":"Hallo {{name}}"}');
    assert.match(run(removed,commit(),'INVALID_INPUT').results[0].error,/repeats JSON key "a"/);
    writeFileSync(file('de'),'{');
    run(removed,commit(),'INVALID_INPUT');
    unlinkSync(file('en'));
    run(removed,commit(),'INVALID_INPUT');
  });
}
