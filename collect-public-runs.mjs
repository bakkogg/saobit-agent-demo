import {appendFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {inspect} from './public-run-evidence.mjs';

const demo = 'bakkogg/saobit-agent-demo';
const inventoryRoute = 'repos/'+demo+'/issues?state=all&sort=updated&direction=desc&per_page=100';
const prefix = '[Translation run]';
const maxRuns = 8;
const canonicalRun = /^https:\/\/github\.com\/([a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100})\/actions\/runs\/([1-9]\d{0,15})\/?$/i;

function fields(body) {
  if (typeof body !== 'string' || body.length > 1500) return null;
  const sections = body.trim().replaceAll('\r\n','\n').split(/^### /m);
  if (sections.shift() !== '') return null;
  const labels = ['Public run','Second public run (optional)'];
  if (!sections.length || sections.length > labels.length) return null;
  const runs = [];
  for (const [i,section] of sections.entries()) {
    const [label,...lines] = section.split('\n');
    if (label.trim() !== labels[i]) return null;
    const value = lines.join('\n').trim();
    if (i && (!value || value === '_No response_')) continue;
    const match = canonicalRun.exec(value);
    if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
    const repository = match[1].toLowerCase();
    if (['.','..'].includes(repository.split('/')[1]) || (i && runs[0].repository !== repository)) return null;
    runs.push({repository,runId:Number(match[2])});
  }
  return runs;
}

export async function collect(get) {
  const issues = await get(inventoryRoute);
  const report = {window:'100 most recently updated issues and pull requests',entriesScanned:issues.length,
    maxRuns,uniqueRunsChecked:0,submissions:[],externalRepositories:[]};
  const seen = new Map(), prs = new Map();
  for (const issue of issues) {
    if (issue.pull_request || !issue.title?.startsWith(prefix) || !Number.isSafeInteger(issue.number)) continue;
    const refs = fields(issue.body);
    const row = {issue:issue.number,runs:[]};
    report.submissions.push(row);
    if (!refs) { row.status='INVALID_FORM'; continue; }
    for (const {repository,runId} of refs) {
      const key=repository+'#'+runId;
      if (!seen.has(key)) {
        if (seen.size >= maxRuns) { row.runs.push({repository,runId,status:'OUTSIDE_SCAN_LIMIT'}); continue; }
        let evidence;
        try {
          const result=await inspect(repository,get,{runId});
          evidence={repository:result.repository,runId,scope:result.scope,status:result.status,comparison:result.runs[0]?.comparison,
            pullRequest:result.pullRequests[0]};
          if (result.scope==='OTHER_PUBLIC_REPOSITORY' && evidence.pullRequest) {
            const repoKey=result.repository.toLowerCase();
            if (!prs.has(repoKey)) prs.set(repoKey,new Set());
            prs.get(repoKey).add(evidence.pullRequest);
          }
        } catch { evidence={repository,runId,status:'UNVERIFIED'}; }
        seen.set(key,evidence);
      }
      row.runs.push(seen.get(key));
    }
  }
  report.uniqueRunsChecked=seen.size;
  report.externalRepositories=[...prs].map(([repository,ids])=>({repository,pullRequests:[...ids].sort((a,b)=>a-b)}));
  return report;
}

export function summary(report) {
  const repeated=report.externalRepositories.filter(repo=>repo.pullRequests.length>=2).length;
  const lines=['### Public translation run reports','',report.submissions.length+' submissions in the latest '+report.entriesScanned+
    ' issue and pull request entries. '+report.uniqueRunsChecked+' distinct runs checked.',
    'External repositories with comparisons on two distinct pull requests: '+repeated+'.',''];
  for (const row of report.submissions) {
    const states=row.runs.map(run=>run.scope==='OWNER_REPOSITORY'?'OWNER_REPOSITORY':run.status);
    lines.push('- [Submission '+row.issue+'](https://github.com/'+demo+'/issues/'+row.issue+') · '+(row.status || states.join(', ')));
  }
  return lines.join('\n')+'\n';
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    const get=async route=>{
      const headers={accept:'application/vnd.github+json','user-agent':'saobit-public-run-check'};
      if (route===inventoryRoute && process.env.SAOBIT_INBOX_READ_TOKEN) {
        headers.authorization='Bearer '+process.env.SAOBIT_INBOX_READ_TOKEN;
      }
      const response=await fetch('https://api.github.com/'+route,{redirect:'error',signal:AbortSignal.timeout(12000),headers});
      if (!response.ok && route===inventoryRoute) console.error('Issue inventory returned HTTP '+response.status+'.');
      if (!response.ok) throw Error('GitHub metadata unavailable.');
      return response.json();
    };
    const result=await collect(get);
    console.log(JSON.stringify(result,null,2));
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY,summary(result));
      const incomplete = result.submissions.filter(row=>row.status==='INVALID_FORM' || row.runs.some(r=>
        ['UNVERIFIED','OUTSIDE_SCAN_LIMIT'].includes(r.status) || ['PARTIAL_JOB_LIST','UNCONFIRMED'].includes(r.comparison))).length;
      const counts = [result.submissions.length,result.uniqueRunsChecked,result.externalRepositories.length,
        result.externalRepositories.filter(repo=>repo.pullRequests.length>=2).length,incomplete];
      console.log('::notice title=SAOBIT public inbox v1::'+counts.join('/'));
    }
  } catch {
    console.error('UNVERIFIED: GitHub issue inventory unavailable.');
    process.exitCode=2;
  }
}
