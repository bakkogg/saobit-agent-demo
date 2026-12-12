import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {check} from './docs/checks/engine.mjs';

for (const service of ['locale-parity','catalog-diff']) {
  test(service + ' keeps the approved reference and corrects a distinct candidate',() => {
    const cwd = mkdtempSync(join(tmpdir(),'saobit-pinned-'));
    const env = {...process.env,GITHUB_WORKSPACE:cwd,RUNNER_TEMP:cwd,GITHUB_OUTPUT:join(cwd,'outputs'),
      INPUT_SERVICE:service,INPUT_INPUT:'',INPUT_REFERENCE:'approved.json',INPUT_CANDIDATE:'proposed.json'};
    function run(file,args = [],expected = 0) {
      const script = fileURLToPath(new URL(file,import.meta.url));
      const p = spawnSync(process.execPath,[script,...args],{cwd,env,encoding:'utf8'});
      assert.equal(p.status,expected,p.stderr + p.stdout);
      return p.stdout.trim();
    }
    function perform(code) {
      writeFileSync(env.GITHUB_OUTPUT,'');
      run('./check-action.mjs',[],code);
      return readFileSync(env.GITHUB_OUTPUT,'utf8').trim().split('\n')[1].slice(8);
    }
    env.INPUT_REFERENCE_SHA256 = run('./verify-correction.mjs',['prepare',service]);
    env.ORIGINAL = perform(1);
    run('./verify-correction.mjs',['correct',service]);
    env.FIXED = perform(0);
    run('./verify-correction.mjs',['verify',service]);
    writeFileSync(join(cwd,'proposed.json'),'{"a":1,"a":2}');
    assert.match(JSON.parse(readFileSync(perform(2))).error,/Candidate repeats JSON key/);
    env.INPUT_INPUT = 'ignored.json';
    perform(2);
    env.INPUT_INPUT = '';
    env.INPUT_CANDIDATE = 'approved.json';
    perform(2);
    env.INPUT_CANDIDATE = 'proposed.json';
    writeFileSync(join(cwd,'approved.json'),'{}');
    assert.match(JSON.parse(readFileSync(perform(2))).error,/approved SHA/);
    env.INPUT_REFERENCE_SHA256 = createHash('sha256').update('{}').digest('hex');
    writeFileSync(join(cwd,'proposed.json'),'bad');
    perform(2);
  });
}
test('receipt pointers escape dictionary keys and distinguish missing sides',async () => {
  const receipt = await check('locale-parity',JSON.stringify({reference:{'a/b~c':'{{name}}',removed:'ok'},candidate:{'a/b~c':'ok',extra:'ok'}}));
  assert.deepEqual(receipt.findings.map(f=>[f.referencePointer,f.candidatePointer]),[['/a~1b~0c','/a~1b~0c'],[null,'/extra'],['/removed',null]]);
});
