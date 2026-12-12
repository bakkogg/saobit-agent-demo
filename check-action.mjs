import {open, realpath, mkdtemp, writeFile, appendFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve, relative, isAbsolute, sep, join} from 'node:path';
import {check, limit} from './docs/checks/engine.mjs';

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
    return new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used));
  } finally {
    await file.close();
  }
}

const env = process.env;
const service = env.INPUT_SERVICE;
let receipt;
try {
  if (!['catalog-diff','locale-parity'].includes(service)) throw Error('Unknown service.');
  receipt = await check(service,await readInput(env.GITHUB_WORKSPACE,env.INPUT_INPUT));
} catch {
  receipt = {version:1,status:'INVALID_INPUT',error:'Check the service and supply a readable UTF-8 JSON file inside the workspace (maximum 512 KiB).'};
}
const directory = await mkdtemp(join(env.RUNNER_TEMP,'saobit-release-'));
const path = join(directory,'receipt.json');
await writeFile(path,JSON.stringify(receipt) + '\n',{flag:'wx',mode:0o600});
await appendFile(env.GITHUB_OUTPUT,'status=' + receipt.status + '\nreceipt=' + path + '\n');
console.log('SAOBIT ' + receipt.status + (receipt.findingCount === undefined ? '' : ' · ' + receipt.findingCount + ' differences'));
process.exitCode = {PASS:0, REVIEW:1, INVALID_INPUT:2}[receipt.status];
