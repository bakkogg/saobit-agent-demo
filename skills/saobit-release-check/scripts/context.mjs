import {limit} from './engine.mjs';

const dictionary = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;

function entries(document, approved) {
  if (!dictionary(document) || !text(document.locale) || !dictionary(document.entries))
    throw Error('Supply a locale and a dictionary of entries.');
  const rows = Object.entries(document.entries);
  if (rows.length > 2000 || (approved && !rows.length)) throw Error('Use 1 to 2000 approved entries and up to 2000 candidate entries.');
  for (const [key, row] of rows) {
    if (!text(key) || !dictionary(row) || ![row.source,row.context,row.translation].every(text))
      throw Error('Each entry needs a key, source, context and translation.');
    if (approved) {
      if (!dictionary(row.terms) || !Object.values(row.terms).every(text) ||
          !Object.hasOwn(row.terms,row.context) || row.terms[row.context] !== row.translation)
        throw Error('The approved context must map to its approved translation in terms.');
    } else if (Object.hasOwn(row,'terms')) throw Error('Only the pinned approval file may supply terms.');
  }
  return new Map(rows);
}

export async function reviewContext(args,readDocument) {
  const [reference,candidate,option,pin] = args;
  if (args.length !== 4 || option !== '--reference-sha256' || !/^[a-f0-9]{64}$/i.test(pin))
    throw Error('Use locale-context APPROVED.json CANDIDATE.json --reference-sha256 APPROVED_HASH.');
  const approved = await readDocument(reference,'Approval',limit);
  if (approved.hash !== pin.toLowerCase()) throw Error('Approval bytes differ from the supplied SHA-256.');
  const proposed = await readDocument(candidate,'Candidate',limit-approved.size);
  if (approved.dev === proposed.dev && approved.ino === proposed.ino) throw Error('Choose two distinct files.');
  const before = entries(approved.data,true), after = entries(proposed.data,false);
  if (approved.data.locale !== proposed.data.locale) throw Error('Approval and candidate locales must match.');
  const findings = [];
  let findingCount = 0;
  for (const key of [...new Set([...before.keys(),...after.keys()])].sort()) {
    const old = before.get(key), next = after.get(key);
    const reasons = [];
    if (!old) reasons.push('NEW_ENTRY');
    else if (!next) reasons.push('REMOVED_ENTRY');
    else {
      if (old.source !== next.source) reasons.push('SOURCE_CHANGED');
      if (old.context !== next.context) reasons.push('CONTEXT_CHANGED');
      if (old.translation !== next.translation) reasons.push('TRANSLATION_CHANGED');
    }
    if (!reasons.length) continue;
    findingCount++;
    if (findings.length >= 100) continue;
    const term = old && next && old.source === next.source && Object.hasOwn(old.terms,next.context)
      ? old.terms[next.context] : null;
    findings.push({key,reasons,previousContext:old?.context ?? null,currentContext:next?.context ?? null,
      candidateTranslation:next?.translation ?? null,approvedTermForContext:term,
      nextAction:!next ? 'Confirm that removing this entry is intended.' :
        term === null ? 'Review wording for this use and obtain approval.' :
        'Review the candidate against the cited client term and confirm this use.'});
  }
  return {version:1,service:'locale-context',status:findingCount ? 'REVIEW' : 'PASS',locale:approved.data.locale,
    referenceSha256:approved.hash,candidateSha256:proposed.hash,findingCount,findings,truncated:findingCount>findings.length};
}
