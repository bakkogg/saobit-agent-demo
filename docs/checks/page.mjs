import {check,limit,parseReleaseJson,DuplicateKeyError} from './engine.mjs';
const byId = id => document.getElementById(id);
const service = byId('service'), input = byId('input'), download = byId('download');
const info = {
  'catalog-diff':['catalog-example.json','Supply two arrays of products with sku, price, currency and availability.'],
  'locale-parity':['locale-example.json','Supply two flat or nested dictionaries of translated strings. This checks keys, blank values and {{name}} placeholders.']
};
const params = new URLSearchParams(location.search);
const selected = params.get('service');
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
const source = byId('source');
source.onchange = () => {
  clearResult();
  byId('file-inputs').hidden = source.value !== 'files';
  byId('paste-input').hidden = source.value !== 'paste';
};
if (params.get('source') === 'files') {
  source.value = 'files';
  source.onchange();
}
byId('reference-file').onchange = byId('candidate-file').onchange = clearResult;
async function fileInput() {
  const ref = byId('reference-file').files[0], next = byId('candidate-file').files[0];
  if (!ref || !next) throw Error('Choose both the approved reference and the proposed release.');
  if (ref.size + next.size > limit) throw Error('The two files must fit within 512 KiB together.');
  async function parse(file) {
    try {
      return parseReleaseJson(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()),file.name);
    } catch (error) {
      if (error instanceof DuplicateKeyError) throw error;
      throw Error(file.name + ' must contain valid UTF-8 JSON.');
    }
  }
  const [reference,candidate] = await Promise.all([parse(ref),parse(next)]);
  return JSON.stringify({reference,candidate});
}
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
  const selectedService = service.value;
  let raw;
  try {
    raw = source.value === 'files' ? await fileInput() : input.value;
  } catch (error) {
    if (current === revision) byId('result').textContent = error.message;
    return;
  }
  const receipt = await check(selectedService,raw);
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

