import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync,execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const catalog=JSON.parse(readFileSync(new URL('./docs/services.json',import.meta.url)));
const skill=catalog.agentSkill;
const archive=fileURLToPath(new URL('./docs/'+skill.archive,import.meta.url));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
test('caller discovers the archive, verifies it and checks real files from an isolated directory',()=>{
  assert.equal(digest(readFileSync(archive)),skill.sha256);
  const dir=mkdtempSync(join(tmpdir(),'saobit-skill-'));
  const cwd=join(dir,'caller project');
  mkdirSync(cwd);
  execFileSync(process.env.SKILL_TEST_PYTHON || 'python3',['-m','zipfile','-e',archive,dir]);
  const entry=join(dir,skill.name,'scripts','check.mjs');
  const ref='approved file.json',next='release file.json';
  const save=(file,data)=>writeFileSync(join(cwd,file),JSON.stringify(data));
  const read=file=>readFileSync(join(cwd,file));
  function run(service,reference,candidate,code,...extra){
    const proc=spawnSync(process.execPath,[entry,service,reference,candidate,...extra],{cwd,encoding:'utf8'});
    assert.equal(proc.status,code,proc.stderr+proc.stdout);
    return JSON.parse(proc.stdout);
  }
  const product={sku:'CUP-1',price:'15.00',currency:'USD',availability:'in_stock'};
  save(ref,[product]);save(next,[{...product,price:'14.00'}]);
  const first=run('catalog-diff',ref,next,1);
  assert.equal(first.findings[0].candidatePointer,'/0/price');
  assert.equal(first.referenceSha256,digest(read(ref)));
  save(next,[{...product,price:'15'}]);
  assert.equal(run('catalog-diff',ref,next,0,'--reference-sha256',first.referenceSha256).status,'PASS');
  save(ref,{menu:{pickup:'Collect at {{time}}'}});save(next,{menu:{pickup:'Retrait'}});
  assert.equal(run('locale-parity',ref,next,1).findings[0].issue,'PLACEHOLDER_MISMATCH');
  save(next,{menu:{pickup:'Retrait à {{time}}'}});
  assert.equal(run('locale-parity',ref,next,0).candidateSha256,digest(read(next)));
  assert.equal(run('locale-parity',ref,next,2,'--reference-sha256',first.referenceSha256).status,'INVALID_INPUT');
  writeFileSync(join(cwd,next),'{"menu":{"pickup":"Retrait","pickup":"Retrait à {{time}}"}}');
  assert.match(run('locale-parity',ref,next,2).error,/Candidate repeats JSON key "pickup"/);
  run('locale-parity',ref,ref,2);
  run('locale-parity',ref,'missing.json',2);
  writeFileSync(join(cwd,next),Buffer.from([0xff]));run('locale-parity',ref,next,2);
  writeFileSync(join(cwd,next),Buffer.alloc(524289));run('locale-parity',ref,next,2);
});
