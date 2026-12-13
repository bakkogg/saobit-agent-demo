const actionRepo = 'bakkogg/saobit-agent-demo';
const workflow = actionRepo + '/.github/workflows/translation-review.yml';
const verifiedPins = new Set(['12bf56aace6e2d95e93ffcfabc7bf838006d319c','efeef024c34e0de478175c17391a77eaec301404','e7182b32f0432475ba2330871506445852f10d56','c64ae54213b7af5968fdf3043165d7a887e7f19e']);
const scanLimit = 12;

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}
export function referencesReview(run) {
  return run.referenced_workflows?.some(ref => ref.path?.toLowerCase() === workflow+'@'+ref.sha && verifiedPins.has(ref.sha)) === true;
}
export function comparedFiles(jobs) {
  return jobs.some(job => job.name?.endsWith(' / SAOBIT translation review') &&
    job.steps?.some(step => step.name === 'Record completed locale comparison' && step.conclusion === 'success') &&
    job.steps.some(step => step.name === 'Compare committed locale files' && ['success','failure'].includes(step.conclusion)));
}
export async function inspect(repository,get,{runId} = {}) {
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(repository) || repository.endsWith('/..') || repository.endsWith('/.')) throw Error('Use owner/repository.');
  const prefix = 'repos/'+repository;
  const repo = await get(prefix);
  if (repo.private !== false || repo.visibility !== 'public' || !positiveId(repo.id)) throw Error('A public repository is required.');
  const owned = repo.owner.login.toLowerCase() === 'bakkogg';
  const report = {repository:repo.full_name,scope:owned ? 'OWNER_REPOSITORY':'OTHER_PUBLIC_REPOSITORY',
    checkedAt:new Date().toISOString(),reviewedRuns:0,runs:[],pullRequests:[],coverage:'REQUESTED_RUN',status:'NO_VERIFIED_RUN'};
  let ids;
  if (runId !== undefined) {
    if (!positiveId(runId)) throw Error('Use a numeric GitHub run ID.');
    ids = [runId];
  } else {
    const recent = await get(prefix+'/actions/runs?event=pull_request&status=completed&per_page='+scanLimit);
    ids = recent.workflow_runs.map(r=>r.id);
    report.coverage = recent.total_count > ids.length ? 'LATEST_12_COMPLETED_PR_RUNS':'LISTED_COMPLETED_PR_RUNS';
  }
  const pullRequests = new Set();
  for (const id of ids) {
    if (!positiveId(id)) throw Error('Invalid run metadata.');
    const run = await get(prefix+'/actions/runs/'+id);
    if (run.repository?.id !== repo.id || run.id !== id) throw Error('Repository or run mismatch.');
    report.reviewedRuns++;
    if (!referencesReview(run)) continue;
    const observation = {url:'https://github.com/'+repo.full_name+'/actions/runs/'+id,attempt:run.run_attempt,event:run.event,
      comparison:'UNCONFIRMED'};
    report.runs.push(observation);
    if (run.status !== 'completed' || !positiveId(run.run_attempt)) continue;
    const jobs = await get(prefix+'/actions/runs/'+id+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
    if (!comparedFiles(jobs.jobs)) {
      observation.comparison = jobs.total_count > jobs.jobs.length ? 'PARTIAL_JOB_LIST':'NO_COMPLETED_COMPARISON_OBSERVED';
      continue;
    }
    observation.comparison = 'COMPARISON_STEP_OBSERVED';
    const prs = run.pull_requests || [];
    if (run.event === 'pull_request' && prs.length === 1 && prs[0].base?.repo?.id === repo.id && positiveId(prs[0].number)) {
      observation.pullRequest = prs[0].number;
      pullRequests.add(observation.pullRequest);
    }
  }
  report.pullRequests = [...pullRequests].sort((a,b)=>a-b);
  if (pullRequests.size >= 2) report.status = 'COMPARISONS_ON_DISTINCT_PRS';
  else if (pullRequests.size) report.status = 'COMPARISON_ON_ONE_PR';
  else if (report.runs.length) report.status = 'WORKFLOW_REFERENCE_OBSERVED';
  return report;
}
