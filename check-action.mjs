import {createHash} from 'node:crypto';
import {open, realpath, mkdtemp, writeFile, appendFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve, relative, isAbsolute, sep, join} from 'node:path';
import {check,limit,parseReleaseJson,DuplicateKeyError} from './docs/checks/engine.mjs';

async function readInput(workspace, filename) {
  if (!filename || isAbsolute(filename) || !filename.endsWith('.json')) throw Error('Expected a workspace-relative JSON file.');
  const root = await realpath(workspace);
  const target = await realpath(resolve(root,filename));
  const path = relative(root,target);
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) throw Error('File outside workspace.');
  const file = await open(target, constants.O_RDONLY | (constants.O_NONBLOCK || 0));
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw Error('Invalid input file.');
    const buffer = Buffer.alloc(limit + 1);
    let used = 0;
    while (used < buffer.length) {
      const {bytesRead} = await file.read(buffer,used,buffer.length-used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > limit) throw Error('Input exceeds size limit.');
    return buffer.subarray(0,used);
  } finally {
    await file.close();
  }
}

const env = process.env;
const service = env.INPUT_SERVICE;
let receipt;
try {
  if (!['catalog-diff','locale-parity'].includes(service)) throw Error('Unknown service.');
  const decode = bytes => new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const split = env.INPUT_REFERENCE || env.INPUT_CANDIDATE || env.INPUT_REFERENCE_SHA256;
  if (!split) {
    receipt = await check(service,decode(await readInput(env.GITHUB_WORKSPACE,env.INPUT_INPUT)));
  } else if (env.INPUT_INPUT || !env.INPUT_REFERENCE || !env.INPUT_CANDIDATE || !/^[a-f0-9]{64}$/.test(env.INPUT_REFERENCE_SHA256 || '')) {
    receipt = {version:1,service,status:'INVALID_INPUT',error:'Supply either input, or reference, candidate and reference_sha256 together.'};
  } else {
    const reference = await readInput(env.GITHUB_WORKSPACE,env.INPUT_REFERENCE);
    const digest = bytes => createHash('sha256').update(bytes).digest('hex');
    const referenceSha256 = digest(reference);
    if (referenceSha256 !== env.INPUT_REFERENCE_SHA256) {
      receipt = {version:1,service,status:'INVALID_INPUT',referenceSha256,error:'Reference bytes differ from the approved SHA-256.'};
    } else if (await realpath(resolve(env.GITHUB_WORKSPACE,env.INPUT_REFERENCE)) === await realpath(resolve(env.GITHUB_WORKSPACE,env.INPUT_CANDIDATE))) {
      receipt = {version:1,service,status:'INVALID_INPUT',error:'Choose distinct reference and candidate files.'};
    } else {
      const candidate = await readInput(env.GITHUB_WORKSPACE,env.INPUT_CANDIDATE);
      if (reference.length + candidate.length > limit) throw Error('Input exceeds size limit.');
      const envelope = JSON.stringify({reference:parseReleaseJson(decode(reference),'Reference'),candidate:parseReleaseJson(decode(candidate),'Candidate')});
      receipt = {...await check(service,envelope),referenceSha256,candidateSha256:digest(candidate)};
    }
  }
} catch (error) {
  receipt = {version:1,status:'INVALID_INPUT',error:error instanceof DuplicateKeyError ? error.message : 'Check the service and supply a readable UTF-8 JSON file inside the workspace (maximum 512 KiB).'};
}
const directory = await mkdtemp(join(env.RUNNER_TEMP,'saobit-release-'));
const path = join(directory,'receipt.json');
await writeFile(path,JSON.stringify(receipt) + '\n',{flag:'wx',mode:0o600});
await appendFile(env.GITHUB_OUTPUT,'status=' + receipt.status + '\nreceipt=' + path + '\n');
console.log('SAOBIT ' + receipt.status + (receipt.findingCount === undefined ? '' : ' · ' + receipt.findingCount + ' differences'));
process.exitCode = {PASS:0, REVIEW:1, INVALID_INPUT:2}[receipt.status];
