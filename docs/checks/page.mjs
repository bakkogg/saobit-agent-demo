import {check} from './engine.mjs';
const byId = id => document.getElementById(id);
const service = byId('service'), input = byId('input'), download = byId('download');
const info = {
  'catalog-diff':['catalog-example.json','Supply two arrays of products with sku, price, currency and availability.'],
  'locale-parity':['locale-example.json','Supply two flat dictionaries of translated strings. This checks keys, blank values and {{name}} placeholders.']
};
const selected = new URLSearchParams(location.search).get('service');
if (Object.hasOwn(info,selected)) service.value = selected;
let revision = 0;
function clearResult() {
  revision++;
  byId('details').replaceChildren();
  byId('result').textContent = '';
  if (download.hasAttribute('href')) URL.revokeObjectURL(download.href);
  download.removeAttribute('href');
  download.hidden = true;
  byId('help').textContent = info[service.value][1];
}
clearResult();
service.onchange = input.oninput = clearResult;
byId('example').onclick = async () => {
  clearResult();
  const current = revision;
  try {
    const response = await fetch(info[service.value][0]);
    if (!response.ok) throw Error();
    const sample = await response.text();
    if (current === revision) input.value = sample;
  } catch {
    if (current === revision) byId('result').textContent = 'Example unavailable. You can still paste your own JSON.';
  }
};
byId('run').onclick = async () => {
  clearResult();
  const current = revision;
  const receipt = await check(service.value,input.value);
  if (current !== revision) return;
  byId('result').textContent = receipt.error || (receipt.findingCount
    ? receipt.findingCount + ' differences to review' + (receipt.truncated ? ' (showing the first 100)' : '')
    : 'Passed · No differences in the checked fields');
  for (const finding of receipt.findings || []) {
    const item = document.createElement('li');
    let message;
    switch (finding.issue) {
      case 'CHANGED': message = finding.field + ' is ' + finding.actual + '. Approved value: ' + finding.expected + '.'; break;
      case 'MISSING': message = 'Missing from the proposed release.'; break;
      case 'ADDED': message = 'New in the proposed release.'; break;
      case 'EMPTY_TRANSLATION': message = 'Translation is blank.'; break;
      case 'PLACEHOLDER_MISMATCH': {
        const names = list => list.map(name => '{{' + name + '}}').join(', ') || 'none';
        message = 'Expected placeholders: ' + names(finding.expected) + '. Found: ' + names(finding.actual) + '.';
        break;
      }
      default: message = finding.issue;
    }
    item.textContent = finding.key + ' · ' + message;
    byId('details').append(item);
  }
  download.href = URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}));
  download.hidden = false;
};

