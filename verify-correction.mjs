import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';

const [stage,service] = process.argv.slice(2);
const read = name => JSON.parse(readFileSync(name,'utf8'));
const write = (name,data) => writeFileSync(name,JSON.stringify(data));
const digest = name => createHash('sha256').update(readFileSync(name)).digest('hex');
const catalog = service === 'catalog-diff';
assert.ok(catalog || service === 'locale-parity');
const reference = 'approved.json', candidate = 'proposed.json';
switch (stage) {
  case 'prepare': {
    const sample = read(new URL('./docs/checks/' + (catalog ? 'catalog':'locale') + '-example.json',import.meta.url));
    if (catalog) {
      sample.candidate[0].displayName = 'Lampe tempête';
      const other = {...sample.reference[0],sku:'TENT-02'};
      sample.reference.push(other);
      sample.candidate.unshift(other);
    } else {
      sample.reference['pickup/address~short'] = 'Address';
      sample.candidate['pickup/address~short'] = 'Adresse';
    }
    write(reference,sample.reference);
    write(candidate,sample.candidate);
    console.log(digest(reference));
    break;
  }
  case 'correct': {
    const receipt = read(process.env.ORIGINAL);
    assert.equal(receipt.status,'REVIEW');
    assert.equal(receipt.referenceSha256,digest(reference));
    assert.equal(receipt.candidateSha256,digest(candidate));
    const proposed = read(candidate);
    if (catalog) {
      assert.equal(receipt.findingCount,1);
      const [change] = receipt.findings;
      assert.equal(change.referencePointer,'/0/price');
      assert.equal(change.candidatePointer,'/1/price');
      assert.equal(proposed[1].price,change.actual);
      proposed[1].price = change.expected;
    } else {
      assert.equal(receipt.findingCount,2);
      const missing = receipt.findings.find(item => item.issue === 'MISSING');
      const mismatch = receipt.findings.find(item => item.issue === 'PLACEHOLDER_MISMATCH');
      assert.equal(missing.candidatePointer,null);
      assert.equal(mismatch.candidatePointer,'/booking.confirmed');
      proposed[missing.key] = 'Annuler la réservation';
      proposed[mismatch.key] += ' Retrait à {{time}}.';
    }
    write(candidate,proposed);
    break;
  }
  case 'verify': {
    const first = read(process.env.ORIGINAL), fixed = read(process.env.FIXED);
    assert.equal(first.status,'REVIEW');
    assert.equal(fixed.status,'PASS');
    assert.equal(first.referenceSha256,fixed.referenceSha256);
    assert.equal(fixed.referenceSha256,digest(reference));
    assert.equal(fixed.candidateSha256,digest(candidate));
    assert.notEqual(first.candidateSha256,fixed.candidateSha256);
    const output = read(candidate);
    if (catalog) assert.equal(output[1].displayName,'Lampe tempête');
    else {
      assert.equal(output['pickup/address~short'],'Adresse');
      assert.match(output['booking.confirmed'],/^Merci,/);
    }
    break;
  }
  default: throw Error('Unknown fixture stage.');
}
