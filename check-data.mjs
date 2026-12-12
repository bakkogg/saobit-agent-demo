import {check,limit} from './docs/checks/engine.mjs';

const [service,...extra] = process.argv.slice(2);
let result;
try {
  if (extra.length || !['catalog-diff','locale-parity'].includes(service)) throw Error('Use catalog-diff or locale-parity and supply JSON on stdin.');
  let size = 0;
  const buffers = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > limit) throw Error('Maximum input is 512 KiB.');
    buffers.push(chunk);
  }
  result = await check(service, new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(buffers)));
} catch (error) {
  result = {version:1,service,status:'INVALID_INPUT',error:error.message};
}
console.log(JSON.stringify(result));
process.exitCode = {PASS:0,REVIEW:1,INVALID_INPUT:2}[result.status];
