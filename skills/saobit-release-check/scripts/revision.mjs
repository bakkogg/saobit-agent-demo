import {check,limit,placeholderPattern} from './engine.mjs';

// Record object/leaf type as well as value so empty dictionaries remain visible.
function indexedValues(document) {
  const values = new Map();
  function visit(object,parent) {
    for (const [key,value] of Object.entries(object)) {
      const path = parent + '/' + key.replaceAll('~','~0').replaceAll('/','~1');
      const dictionary = typeof value === 'object';
      values.set(path,dictionary ? null : value);
      if (dictionary) visit(value,path);
    }
  }
  visit(document,'');
  return values;
}

export async function reviewRevision(args,readDocument) {
  const [source,original,revised,option,pin] = args;
  if (args.length !== 5 || option !== '--reference-sha256' || !/^[a-f0-9]{64}$/i.test(pin)) {
    throw Error('Use locale-revision SOURCE.json ORIGINAL.json REVISED.json --reference-sha256 APPROVED_HASH.');
  }
  const reference = await readDocument(source,'Reference',limit);
  if (reference.hash !== pin.toLowerCase()) throw Error('Reference bytes differ from the approved SHA-256.');
  const beforeFile = await readDocument(original,'Original candidate',limit-reference.size);
  const afterFile = await readDocument(revised,'Revised candidate',limit-reference.size);
  const identities = [reference,beforeFile,afterFile].map(file => file.dev + ':' + file.ino);
  if (new Set(identities).size !== 3) throw Error('Choose three distinct input files.');
  async function compare(file,label) {
    const result = await check('locale-parity',JSON.stringify({reference:reference.data,candidate:file.data}));
    if (result.status === 'INVALID_INPUT') throw Error(label + ': ' + result.error);
    return {...result,referenceSha256:reference.hash,candidateSha256:file.hash};
  }
  const before = await compare(beforeFile,'Original comparison');
  const after = await compare(afterFile,'Revised comparison');
  const changes = revisionChanges(beforeFile.data,afterFile.data,before,after);
  return {version:1,service:'locale-revision',status:changes.status,
    scope:'JSON structure and simple interpolation placeholders; wording and application rendering require separate review.',
    before,after,changedPaths:changes.changedPaths,otherChangedPaths:changes.otherChangedPaths,wordingChangedPaths:changes.wordingChangedPaths};
}

export function revisionChanges(original,revised,before,after) {
  const first = indexedValues(original), last = indexedValues(revised);
  const changedPaths = [...new Set([...first.keys(),...last.keys()])].filter(path => first.get(path) !== last.get(path)).sort();
  const flagged = new Set(before.findings.map(item => item.candidatePointer ?? item.referencePointer));
  const otherChangedPaths = changedPaths.filter(path => !flagged.has(path));
  const wordingChangedPaths = before.findings
    .filter(item => item.issue === 'PLACEHOLDER_MISMATCH')
    .map(item => item.candidatePointer)
    .filter(path => typeof last.get(path) === 'string' &&
      first.get(path).replace(placeholderPattern,'') !== last.get(path).replace(placeholderPattern,''));
  const needsReview = before.truncated || after.status === 'REVIEW' || otherChangedPaths.length > 0 || wordingChangedPaths.length > 0;
  return {status:needsReview ? 'REVIEW' : 'PASS',changedPaths,otherChangedPaths,wordingChangedPaths};
}
