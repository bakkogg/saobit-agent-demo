import {execFileSync} from 'node:child_process';
import {appendFile,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {check,limit,parseReleaseJson,DuplicateKeyError} from '../docs/checks/engine.mjs';
import {revisionChanges} from '../skills/saobit-release-check/scripts/revision.mjs';

const env = process.env;
const base = env.INPUT_BASE, head = env.INPUT_HEAD;
function requireValue(ok,message) {
  if (!ok) throw Error(message);
}
function git(...args) {
  // Read immutable objects directly, without checking out or executing caller files.
  try {
    return execFileSync('git',['--no-replace-objects','--literal-pathspecs',...args],{
      cwd:env.GITHUB_WORKSPACE,stdio:['ignore','pipe','pipe'],maxBuffer:limit+4096,timeout:10000
    });
  } catch {
    throw Error('Git object unavailable. Fetch both revisions and their history.');
  }
}
function tree(commit,paths) {
  requireValue(git('cat-file','-t',commit).toString().trim() === 'commit','Expected a Git commit.');
  const entries = new Map();
  const listing = git('ls-tree','-z',commit,'--',...paths).toString('utf8');
  for (const entry of listing.split('\0').filter(Boolean)) {
    const [meta,path] = entry.split('\t');
    const [mode,,oid] = meta.split(' ');
    entries.set(path,{mode,oid});
  }
  return entries;
}
const regular = file => file?.mode === '100644' || file?.mode === '100755';
function read(file,label) {
  requireValue(Number(git('cat-file','-s',file.oid).toString()) <= limit,'Locale file exceeds 512 KiB.');
  const raw = git('cat-file','blob',file.oid);
  try {
    return parseReleaseJson(new TextDecoder('utf-8',{fatal:true}).decode(raw),label);
  } catch (error) {
    if (error instanceof DuplicateKeyError) throw error;
    throw Error('Locale file contains invalid UTF-8 or JSON.');
  }
}

async function run() {
  const sha = /^[a-f0-9]{40}$/;
  requireValue(sha.test(base) && sha.test(head),'Supply two full Git commit IDs.');
  const directory = env.INPUT_DIRECTORY || '';
  requireValue(directory.length <= 256 && directory.split('/').every(s=>/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(s)),'Invalid locale directory.');
  const source = env.INPUT_SOURCE;
  const targets = (env.INPUT_TARGETS || '').split(',').map(x=>x.trim());
  const locales = [source,...targets];
  requireValue(targets.length <= 24 && locales.every(x=>typeof x === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,34}$/.test(x)) &&
    new Set(locales).size === locales.length,'Choose a source and 1–24 distinct target locales.');
  const filename = env.INPUT_FILENAME || '';
  requireValue(!filename || /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,90}\.json$/.test(filename),'Invalid namespace filename.');
  const files = locales.map(locale=>directory+'/'+locale+(filename ? '/'+filename : '.json'));
  const before = tree(base,files), after = tree(head,files);
  const sourcePath = files[0], reference = after.get(sourcePath);
  requireValue(regular(reference),'Proposed source locale is missing or is not a regular file.');
  const changed = path => before.get(path)?.oid !== after.get(path)?.oid || before.get(path)?.mode !== after.get(path)?.mode;
  const sourceChanged = changed(sourcePath);
  const results = [];
  let referenceData;
  for (const path of files.slice(1)) {
    const file = after.get(path);
    if (!file) {
      results.push({path,status:before.has(path) ? 'REVIEW':'INVALID_INPUT',reason:before.has(path) ? 'TARGET_REMOVED':'TARGET_NOT_CONFIGURED_AT_PATH'});
      continue;
    }
    if (!regular(file)) {
      results.push({path,status:'INVALID_INPUT',reason:'TARGET_NOT_REGULAR'});
      continue;
    }
    if (!sourceChanged && !changed(path)) continue;
    try {
      referenceData ??= read(reference,sourcePath);
      const candidate = read(file,path);
      const result = await check('locale-parity',JSON.stringify({reference:referenceData,candidate}));
      const row = {path,blob:file.oid,...result};
      const previous = before.get(path);
      if (!sourceChanged && regular(previous) && result.status !== 'INVALID_INPUT') {
        // A malformed old translation can still be replaced by a valid one.
        let original;
        try { original = read(previous,path); } catch { row.history = 'BASE_UNAVAILABLE'; }
        if (original !== undefined) {
          const prior = await check('locale-parity',JSON.stringify({reference:referenceData,candidate:original}));
          if (prior.status === 'INVALID_INPUT') row.history = 'BASE_UNAVAILABLE';
          else {
            const delta = revisionChanges(original,candidate,prior,result);
            row.changedPaths = delta.changedPaths;
            if (prior.status === 'REVIEW') {
              row.parityStatus = result.status;
              row.status = delta.status;
              row.otherChangedPaths = delta.otherChangedPaths;
              row.wordingChangedPaths = delta.wordingChangedPaths;
              row.baseFindingsTruncated = prior.truncated;
              const outstanding = new Set(result.findings.map(f => f.referencePointer ?? f.candidatePointer));
              row.fixedPlaceholders = result.truncated ? [] : prior.findings
                .filter(f => f.issue === 'PLACEHOLDER_MISMATCH' && !outstanding.has(f.referencePointer))
                .map(f => f.referencePointer);
            }
          }
        }
      }
      results.push(row);
    } catch (error) {
      results.push({path,status:'INVALID_INPUT',error:error.message});
    }
  }
  const statuses = results.map(r=>r.status);
  const status = statuses.includes('INVALID_INPUT') ? 'INVALID_INPUT' : statuses.includes('REVIEW') ? 'REVIEW' : results.length ? 'PASS':'NO_CHANGES';
  return {version:1,status,base,head,sourcePath,sourceBlob:reference.oid,sourceChanged,targetCount:targets.length,results};
}
let receipt;
try { receipt = await run(); } catch (error) { receipt = {version:1,status:'INVALID_INPUT',error:error.message}; }
const folder = await mkdtemp(join(env.RUNNER_TEMP,'saobit-pr-locales-'));
const path = join(folder,'receipt.json');
await writeFile(path,JSON.stringify(receipt)+'\n',{flag:'wx',mode:0o600});
await appendFile(env.GITHUB_OUTPUT,'status='+receipt.status+'\nreceipt='+path+'\n');
if (env.GITHUB_STEP_SUMMARY) {
  const lines = ['### Translation check · '+receipt.status,''];
  if (receipt.status === 'NO_CHANGES') lines.push('The configured locale files are unchanged.');
  if (receipt.sourceChanged) lines.push('The source changed. All configured targets were considered.','');
  for (const result of receipt.results || []) {
    const count = result.findingCount === undefined ? '' : ' · '+result.findingCount+' differences';
    lines.push('- '+result.path+' — '+result.status+(result.parityStatus ? '' : count));
    const field = pointer => '<code>'+pointer.slice(0,160).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,'�')
      .replace(/[^a-zA-Z0-9_./ -]/gu,ch=>'&#'+ch.codePointAt(0)+';')+(pointer.length>160?'…':'')+'</code>';
    function list(label,paths) {
      if (!paths?.length) return;
      lines.push('  - '+label+' '+paths.slice(0,5).map(field).join(', ')+(paths.length>5?' (+'+(paths.length-5)+' more)':''));
    }
    list('Placeholder fixed at',result.fixedPlaceholders);
    list('Also changed outside the original findings:',result.otherChangedPaths);
    list('Wording changed around a repaired or edited placeholder:',result.wordingChangedPaths);
    if (!result.parityStatus) list('Changed fields:',result.changedPaths);
    list('Outstanding findings:',result.findings?.map(f=>f.referencePointer ?? f.candidatePointer));
    if (result.baseFindingsTruncated || result.truncated) lines.push('  - Finding list incomplete. Review the full file diff.');
    if (result.history === 'BASE_UNAVAILABLE') lines.push('  - Prior target could not be compared. Review the file diff.');
  }
  await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
console.log('SAOBIT '+receipt.status+' · '+(receipt.results?.length ?? 0)+' target results');
if (env.GITHUB_ACTIONS === 'true') {
  for (const row of receipt.results || []) {
    if (row.status !== 'REVIEW' && row.status !== 'INVALID_INPUT') continue;
    const message = row.otherChangedPaths?.length ? 'Additional fields changed alongside a translation repair.'
      : row.wordingChangedPaths?.length ? 'Wording changed in a field with a placeholder repair.'
      : row.status === 'INVALID_INPUT' ? 'Locale input could not be compared.' : 'Translation differences need review.';
    const notes = [];
    function annotate(label,paths) {
      if (!paths?.length) return;
      const path = paths[0];
      const name = path.slice(0,100).replace(/[^a-zA-Z0-9_./ -]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));
      notes.push(label+' '+name+(path.length>100?'…':'')+(paths.length>1?' (+'+(paths.length-1)+' more)':'')+'.');
    }
    annotate('Placeholder fixed at',row.fixedPlaceholders);
    annotate('Also changed:',row.otherChangedPaths);
    annotate('Wording changed at',row.wordingChangedPaths);
    console.log('::warning file='+row.path+',title=Translation review::'+[message,...notes].join(' '));
  }
}
process.exitCode = {PASS:0,NO_CHANGES:0,REVIEW:1,INVALID_INPUT:2}[receipt.status];
