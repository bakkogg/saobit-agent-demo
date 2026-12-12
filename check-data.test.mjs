import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {check} from './docs/checks/engine.mjs';

const compare = (service, reference, candidate) => check(service,JSON.stringify({reference,candidate}));
const product = {sku:'A',price:'1.00',currency:'USD',availability:'in_stock'};
for (const [service,file,count] of [['catalog-diff','catalog',1],['locale-parity','locale',2]]) {
  test(service + ' CLI emits the expected receipt', () => {
    const input = readFileSync(new URL('./docs/checks/' + file + '-example.json',import.meta.url));
    const result = spawnSync(process.execPath,[fileURLToPath(new URL('./check-data.mjs',import.meta.url)),service],{input});
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.inputSha256,createHash('sha256').update(input).digest('hex'));
    assert.equal(result.status,1);
    assert.equal(receipt.findingCount,count);
  });
}
test('catalog compares decimal values and rejects ambiguous SKUs',async () => {
  assert.equal((await compare('catalog-diff',[product],[{...product,price:'1'}])).status,'PASS');
  assert.equal((await compare('catalog-diff',[product,product],[])).status,'INVALID_INPUT');
  const result = await compare('catalog-diff',[product],[{...product,price:'1.000001',currency:'EUR',availability:'preorder'}]);
  assert.deepEqual(result.findings.map(f=>f.field),['price','currency','availability']);
});
test('translation preserves placeholder counts and checks blank strings',async () => {
  const result = await compare('locale-parity',{a:'{{name}} {{name}}',b:'word'},{a:'{{name}}',b:' '});
  assert.deepEqual(result.findings.map(f=>f.issue),['PLACEHOLDER_MISMATCH','EMPTY_TRANSLATION']);
  assert.equal((await compare('locale-parity',{a:'{{name, currency}}'},{a:'foo'})).status,'INVALID_INPUT');
  assert.equal((await compare('locale-parity',{a:'{{a}} {{b}}'},{a:'{{b}} et {{a}}'})).status,'PASS');
});
test('caps detail, counts all differences, accepts data keys literally',async () => {
  const reference = Object.fromEntries(Array.from({length:125},(_,i)=>[String(i),'ok']));
  const result = await compare('locale-parity',reference,{});
  assert.equal(result.findingCount,125);
  assert.equal(result.findings.length,100);
  assert.equal(result.truncated,true);
  const special = JSON.parse('{"__proto__":"word"}');
  assert.equal((await compare('locale-parity',special,special)).status,'PASS');
});
test('CLI distinguishes pass and invalid inputs',() => {
  const path = fileURLToPath(new URL('./check-data.mjs',import.meta.url));
  for (const [input,expected] of [['{"reference":{"x":"Hi"},"candidate":{"x":"Salut"}}',0],['{}',2],['x'.repeat(524289),2],[Buffer.from([255]),2]]) {
    const run = spawnSync(process.execPath,[path,'locale-parity'],{input});
    assert.equal(run.status,expected);
    assert.equal(JSON.parse(run.stdout).status,expected === 0 ? 'PASS':'INVALID_INPUT');
  }
});

test('nested message paths remain distinct from literal punctuation',async () => {
  const ref = {'a.b':'top','a/b':'slash',a:{b:'Hi {{name}}','~/':'nested'},section:'old'};
  const next = {'a.b':'haut','a/b':'barre',a:{b:'Bonjour'},section:{title:'new'}};
  const r = await compare('locale-parity',ref,next);
  assert.equal(r.referenceCount,5);
  assert.deepEqual(r.findings.map(f=>[f.issue,f.referencePointer,f.candidatePointer]),[
    ['PLACEHOLDER_MISMATCH','/a/b','/a/b'],['MISSING','/a/~0~1',null],
    ['MISSING','/section',null],['ADDED',null,'/section/title']]);
  next.a.b = 'Bonjour {{name}}'; next.a['~/'] = 'imbriqué'; next.section = 'ancien';
  assert.equal((await compare('locale-parity',ref,next)).status,'PASS');
});
test('nested dictionaries enforce total size and depth and reject non-string leaves',async () => {
  const deep = n => Array.from({length:n}).reduce(item=>({group:item}),'ok');
  assert.equal((await compare('locale-parity',deep(32),deep(32))).status,'PASS');
  for (const value of [deep(33),{g:{arr:['x']}},{g:{count:1}},{g:{x:null}},{g:{' ':'x'}},
    {g:Object.fromEntries(Array.from({length:2000},(_,i)=>[i,'x']))}]) {
    assert.equal((await compare('locale-parity',value,value)).status,'INVALID_INPUT');
  }
});

test('rejects repeated object keys before values can be overwritten',async()=>{
  for (const raw of [
    '{"reference":{"x":"a"},"candidate":{"x":"first","x":"last"}}',
    '{"reference":{"x":"a"},"candidate":{"x":"first","\\u0078":"last"}}',
    '{"reference":{"x":"a"},"candidate":{},"candidate":{"x":"ok"}}',
    '{"reference":[{"sku":"A","price":"0","price":"1"}],"candidate":[]}'
  ]) {
    const result=await check(raw.includes('"sku"')?'catalog-diff':'locale-parity',raw);
    assert.equal(result.status,'INVALID_INPUT');
    assert.match(result.error,/repeats JSON key/);
  }
  const tricky={'a"b':'text containing { "key": [ ] } and a slash \\',group:{'a"b':'other scope'}};
  assert.equal((await compare('locale-parity',tricky,tricky)).status,'PASS');
});
