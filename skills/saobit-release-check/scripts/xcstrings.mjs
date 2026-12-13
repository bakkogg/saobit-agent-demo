import {limit} from './engine.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim() !== '';
const localeName = value => typeof value === 'string' && /^[a-zA-Z]{2,8}(?:[-_][a-zA-Z0-9]{1,8})*$/.test(value);
const member = (obj,key) => Object.hasOwn(obj,key) ? obj[key] : undefined;

function inspectCatalog(doc,locale) {
  if (!object(doc) || doc.version !== '1.0' || !localeName(doc.sourceLanguage) ||
      doc.sourceLanguage === locale || !object(doc.strings))
    throw Error('Expected a version 1.0 String Catalog with a distinct source and target language.');
  const rows = new Map();
  for (const [key,entry] of Object.entries(doc.strings)) {
    if (!object(entry) || (entry.comment !== undefined && typeof entry.comment !== 'string') ||
        (entry.shouldTranslate !== undefined && typeof entry.shouldTranslate !== 'boolean'))
      throw Error('Invalid String Catalog entry.');
    const langs = entry.localizations === undefined ? {} : entry.localizations;
    if (!object(langs)) throw Error('Invalid localizations dictionary.');
    const source = member(langs,doc.sourceLanguage), target = member(langs,locale);
    for (const unit of [source,target]) {
      if (unit === undefined) continue;
      if (!object(unit) || (unit.stringUnit !== undefined &&
          (!object(unit.stringUnit) || typeof unit.stringUnit.value !== 'string')))
        throw Error('Invalid localization or stringUnit.');
    }
    rows.set(key,{source:source?.stringUnit?.value ?? key,comment:entry.comment ?? '',
      translation:target?.stringUnit?.value ?? null,state:target?.stringUnit?.state ?? null,
      complex:[source,target].some(unit => unit && Object.keys(unit).some(field => field !== 'stringUnit')),
      stale:entry.extractionState === 'stale',translatable:entry.shouldTranslate !== false});
  }
  return rows;
}

function glossaryRules(doc) {
  if (!object(doc) || !localeName(doc.locale) || !object(doc.terms))
    throw Error('Glossary requires a target locale and a terms dictionary.');
  const rules = new Map(Object.entries(doc.terms));
  for (const rule of rules.values()) {
    if (!object(rule) || ![rule.source,rule.comment,rule.preferred].every(nonempty))
      throw Error('Each glossary rule requires source, comment and preferred strings.');
  }
  return rules;
}

function markdown(result) {
  const lines = ['## Apple String Catalog review','',
    '**'+result.status+'** · '+result.locale+' · Keys requiring review: '+result.findingCount+' of '+result.keysCompared+'.'];
  for (const item of result.findings) {
    // Indent untrusted single-line JSON values as literal Markdown code.
    lines.push('', '    Key: '+JSON.stringify(item.key),'    Review reasons: '+item.reasons.map(reason=>reason.toLowerCase().replaceAll('_',' ')).join(', '));
    if (item.before && item.after && item.before.comment !== item.after.comment)
      lines.push('    Previous context: '+JSON.stringify(item.before.comment),'    Current context: '+JSON.stringify(item.after.comment));
    if (item.before && (!item.after || item.before.translation !== item.after.translation))
      lines.push('    Previous translation: '+JSON.stringify(item.before.translation));
    if (item.after) lines.push('    Source: '+JSON.stringify(item.after.source),'    Current translation: '+JSON.stringify(item.after.translation));
    if (item.preferred !== null) lines.push('    Client glossary: '+JSON.stringify(item.preferred));
    lines.push('    Action: '+item.nextAction);
  }
  if (result.truncated) lines.push('','Showing the first 100 affected keys.');
  lines.push('','Input SHA-256 hashes','');
  for (const [name,hash] of Object.entries(result.sha256)) lines.push('    '+name+': '+hash);
  return lines.join('\n');
}

export async function reviewStringCatalog(args,readDocument) {
  if (args.length !== 3) throw Error('Use xcstrings-review BASE.xcstrings RELEASE.xcstrings GLOSSARY.json [--markdown].');
  const base = await readDocument(args[0],'Base catalog',limit);
  const release = await readDocument(args[1],'Release catalog',limit-base.size);
  const glossary = await readDocument(args[2],'Client glossary',limit-base.size-release.size);
  if (new Set([base,release,glossary].map(f=>f.dev+':'+f.ino)).size !== 3) throw Error('Supply three distinct files.');
  const rules = glossaryRules(glossary.data), locale = glossary.data.locale;
  const before = inspectCatalog(base.data,locale), after = inspectCatalog(release.data,locale);
  if (base.data.sourceLanguage !== release.data.sourceLanguage) throw Error('Source languages differ.');
  const keys = [...new Set([...before.keys(),...after.keys()])].sort();
  if (!keys.length) throw Error('Both catalogs are empty.');
  const findings = [];
  let findingCount = 0;
  for (const key of keys) {
    const old = before.get(key), current = after.get(key), rule = rules.get(key);
    const reasons = [];
    if (!old) reasons.push('KEY_ADDED');
    if (!current) reasons.push('KEY_REMOVED');
    if (old && current && old.translatable !== current.translatable) reasons.push('TRANSLATABILITY_CHANGED');
    let preferred = null;
    if (current?.translatable) {
      if (old && old.comment !== current.comment) reasons.push('CONTEXT_CHANGED');
      if (old && old.source !== current.source) reasons.push('SOURCE_CHANGED');
      if (old && old.translation !== current.translation) reasons.push('TRANSLATION_CHANGED');
      if (old?.complex || current.complex) reasons.push('VARIANT_REVIEW_REQUIRED');
      if (!current.complex && !nonempty(current.translation)) reasons.push('MISSING_TRANSLATION');
      else if (!current.complex && current.state !== 'translated') reasons.push('TRANSLATION_STATE_REQUIRES_REVIEW');
      if (current.stale) reasons.push('STALE_ENTRY');
      if (rule && rule.source === current.source && rule.comment === current.comment) {
        preferred = rule.preferred;
        if (current.translation !== preferred) reasons.push('GLOSSARY_MISMATCH');
      }
    }
    if (!reasons.length) continue;
    findingCount++;
    if (findings.length < 100) findings.push({key,reasons,before:old ?? null,after:current ?? null,preferred,
      nextAction:reasons.includes('GLOSSARY_MISMATCH') ? 'Apply the client term and review the label in its new use.' :
        !current ? 'Confirm the removal before merging.' : 'Review the affected entry before merging.'});
  }
  const result = {version:1,service:'xcstrings-review',status:findingCount ? 'REVIEW' : 'PASS',locale,
    keysCompared:keys.length,findingCount,findings,truncated:findingCount>findings.length,
    sha256:{base:base.hash,release:release.hash,glossary:glossary.hash}};
  return {...result,markdown:markdown(result)};
}
