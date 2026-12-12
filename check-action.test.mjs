import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
const action = fileURLToPath(new URL('./check-action.mjs',import.meta.url));

test('caller project catches differences, approves a correction and retains each receipt',() => {
  const temp = mkdtempSync(join(tmpdir(),'saobit-consumer-'));
  const project = join(temp,'project');
  mkdirSync(project);
  function run(service,input) {
    const output = join(temp,'outputs');
    writeFileSync(output,'');
    const result = spawnSync(process.execPath,[action],{cwd:project,encoding:'utf8',env:{...process.env,
      INPUT_SERVICE:service,INPUT_INPUT:input,GITHUB_WORKSPACE:project,RUNNER_TEMP:temp,GITHUB_OUTPUT:output}});
    const lines = readFileSync(output,'utf8').trim().split('\n');
    const file = lines[1].slice('receipt='.length);
    const receipt = JSON.parse(readFileSync(file,'utf8'));
    assert.equal(lines[0],'status=' + receipt.status);
    assert.ok(!result.stdout.includes('SENSITIVE'));
    return {code:result.status,receipt,file};
  }
  for (const [service,example] of [['catalog-diff','catalog'],['locale-parity','locale']]) {
    const data = JSON.parse(readFileSync(join(dirname(action),'docs','checks',example+'-example.json'),'utf8'));
    const path = join(project,'release.json');
    if (service === 'catalog-diff') data.reference[0].sku = data.candidate[0].sku = 'SENSITIVE';
    writeFileSync(path,JSON.stringify(data));
    const first = run(service,'release.json');
    assert.equal(first.code,1);
    assert.equal(first.receipt.status,'REVIEW');
    data.candidate = data.reference;
    writeFileSync(path,JSON.stringify(data));
    const second = run(service,'release.json');
    assert.equal(second.code,0);
    assert.equal(second.receipt.status,'PASS');
    assert.notEqual(first.file,second.file);
    assert.equal(JSON.parse(readFileSync(first.file)).status,'REVIEW');
  }
  writeFileSync(join(temp,'outside.json'),'{"reference":{"a":"ok"},"candidate":{"a":"ok"}}');
  for (const file of ['../outside.json','missing.json']) assert.equal(run('locale-parity',file).code,2);
  writeFileSync(join(project,'release.json'),Buffer.alloc(524289));
  assert.equal(run('locale-parity','release.json').code,2);
  assert.equal(run('unknown','release.json').code,2);
});
