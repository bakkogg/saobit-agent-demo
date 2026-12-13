import {execFileSync,spawnSync} from 'node:child_process';
import {appendFileSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {limit} from '../skills/saobit-release-check/scripts/engine.mjs';

const env=process.env;
const root=mkdtempSync(join(env.RUNNER_TEMP,'saobit-apple-'));
const output=join(root,'artifact');
mkdirSync(output);

function git(...args) {
  try {
    return execFileSync('git',['--no-replace-objects','--literal-pathspecs',...args],{
      cwd:env.GITHUB_WORKSPACE,timeout:15000,maxBuffer:limit+4096,stdio:['ignore','pipe','pipe']
    });
  } catch { throw Error('The PR commit or blob is unavailable. Fetch both event revisions.'); }
}

function repoPath(value,suffix) {
  if (!value?.endsWith(suffix) || value.length>512 ||
      !value.split('/').every(part=>/^[\p{L}\p{N}_-][\p{L}\p{N}._ -]*$/u.test(part)))
    throw Error('Supply a repository-relative path to a '+suffix+' file.');
  return value;
}

function blob(commit,path,maximum) {
  const row=git('ls-tree','-z',commit,'--',path).toString('utf8');
  const [header,name]=row.split('\t');
  const match=/^100(?:644|755) blob ([a-f0-9]{40})$/.exec(header);
  if (!match || name!==path+'\0') throw Error('A configured input is missing or is not a regular file.');
  if (Number(git('cat-file','-s',match[1]))>maximum) throw Error('Combined input exceeds 512 KiB.');
  return git('cat-file','blob',match[1]);
}

let revision=null,receipt;
try {
  if(env.GITHUB_EVENT_NAME!=='pull_request') throw Error('Expected a pull_request event.');
  const {pull_request:pr,number}=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,'utf8'));
  const base=pr?.base?.sha,head=pr?.head?.sha;
  if(!Number.isSafeInteger(number)||number<1||![base,head].every(sha=>typeof sha==='string'&&/^[a-f0-9]{40}$/.test(sha)))
    throw Error('Missing PR number or exact event revisions.');
  revision={number,base,head};
  const catalog=repoPath(env.INPUT_CATALOG,'.xcstrings'), glossary=repoPath(env.INPUT_GLOSSARY,'.json');
  const inputs=[[base,catalog,'base.xcstrings'],[head,catalog,'head.xcstrings'],[base,glossary,'glossary.json']];
  let remaining=limit;
  const paths=inputs.map(([commit,path,name])=>{
    const data=blob(commit,path,remaining);
    remaining-=data.length;
    const dest=join(root,name);
    writeFileSync(dest,data);
    return dest;
  });
  const cli=fileURLToPath(new URL('../skills/saobit-release-check/scripts/check.mjs',import.meta.url));
  const child=spawnSync(process.execPath,[cli,'xcstrings-review',...paths],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:16*1024*1024});
  if(child.error || child.status===null)throw Error('Checker did not finish.');
  receipt=JSON.parse(child.stdout);
  if(!Object.hasOwn({PASS:0,REVIEW:1,INVALID_INPUT:2},receipt.status) ||
      child.status!=={PASS:0,REVIEW:1,INVALID_INPUT:2}[receipt.status])throw Error('Unexpected checker result.');
} catch(error) {
  receipt={version:1,service:'xcstrings-review',status:'INVALID_INPUT',error:error.message};
}

let markdown=receipt.markdown ?? '## Apple String Catalog review\n\n**INVALID_INPUT**\n\n    '+JSON.stringify(receipt.error);
if(revision)markdown+='\n\nPR #'+revision.number+' · Base `'+revision.base+'` · Head `'+revision.head+'` · Glossary from base.';
writeFileSync(join(output,'review.md'),markdown+'\n');
writeFileSync(join(output,'receipt.json'),JSON.stringify({...receipt,revision,markdown},null,2)+'\n');
// Keep catalog text inside indented code blocks. Never interpret it as Markdown.
function preview(value) {
  const characters=Array.from(String(value));
  return JSON.stringify(characters.length>180 ? characters.slice(0,179).join('')+'…' : String(value));
}
const lines=['## Apple String Catalog review','','**'+receipt.status+'**'];
if(receipt.status==='INVALID_INPUT') {
  lines.push('','The comparison could not be completed. Check the configured files and PR revisions.','',
    '    Detail: '+preview(receipt.error));
} else {
  lines.push('','Keys requiring review: '+receipt.findingCount+' of '+receipt.keysCompared+'.');
  for(const f of receipt.findings.slice(0,5)) {
    lines.push('','    Label: '+preview(f.key),'    Reasons: '+f.reasons.map(r=>r.toLowerCase().replaceAll('_',' ')).join(', '));
    if(f.after?.translation!=null)lines.push('    Current wording: '+preview(f.after.translation));
    if(f.preferred!=null)lines.push('    Client-approved wording: '+preview(f.preferred));
    lines.push('    Next: '+f.nextAction);
  }
  if(receipt.findingCount>5)lines.push('','Showing the first 5 findings. Open the artifact for the detailed review.');
}
const summary=join(root,'summary.md');
writeFileSync(summary,lines.join('\n')+'\n');
appendFileSync(env.GITHUB_OUTPUT,'status='+receipt.status+'\nartifact-directory='+output+'\nsummary-file='+summary+'\n');
console.log('Apple String Catalog review: '+receipt.status);
