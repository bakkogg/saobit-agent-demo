import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {check,limit,parseReleaseJson,DuplicateKeyError} from './engine.mjs';

async function readDocument(path,label,maximum) {
  let file;
  try {
    file = await open(path,constants.O_RDONLY | (constants.O_NONBLOCK || 0));
    const info = await file.stat();
    if (!info.isFile()) throw Error();
    if (info.size > maximum) throw new RangeError();
    const buffer = Buffer.alloc(maximum+1);
    let used = 0;
    while (used < buffer.length) {
      const {bytesRead} = await file.read(buffer,used,buffer.length-used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maximum) throw new RangeError();
    const bytes = buffer.subarray(0,used);
    return {data:parseReleaseJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes),label),
      size:used,hash:createHash('sha256').update(bytes).digest('hex'),dev:info.dev,ino:info.ino};
  } catch (error) {
    if (error instanceof DuplicateKeyError) throw error;
    if (error instanceof RangeError) throw Error('The combined file size exceeds 512 KiB.');
    throw Error(label+' must be a readable UTF-8 JSON file.');
  } finally {
    await file?.close();
  }
}

const args = process.argv.slice(2);
const [service,referencePath,candidatePath,option,pin] = args;
let receipt;
try {
  if (service === 'xcstrings-review') {
    const {reviewStringCatalog} = await import('./xcstrings.mjs');
    receipt = await reviewStringCatalog(args.slice(1,args.at(-1)==='--markdown' ? -1 : undefined),readDocument);
  } else if (service === 'locale-context') {
    const {reviewContext} = await import('./context.mjs');
    receipt = await reviewContext(args.slice(1),readDocument);
  } else if (service === 'locale-revision') {
    const {reviewRevision} = await import('./revision.mjs');
    receipt = await reviewRevision(args.slice(1),readDocument);
  } else {
    if (!['catalog-diff','locale-parity'].includes(service) || ![3,5].includes(args.length) ||
      (args.length===5 && (option!=='--reference-sha256' || !/^[a-f0-9]{64}$/i.test(pin)))) {
      throw Error('Use SERVICE REFERENCE.json CANDIDATE.json [--reference-sha256 HASH].');
    }
    const reference = await readDocument(referencePath,'Reference',limit);
    if (pin && reference.hash!==pin.toLowerCase()) throw Error('Reference bytes differ from the approved SHA-256.');
    const candidate = await readDocument(candidatePath,'Candidate',limit-reference.size);
    if (reference.dev===candidate.dev && reference.ino===candidate.ino) throw Error('Choose two distinct input files.');
    receipt = {...await check(service,JSON.stringify({reference:reference.data,candidate:candidate.data})),
      referenceSha256:reference.hash,candidateSha256:candidate.hash};
  }
} catch (error) {
  receipt = {version:1,service,status:'INVALID_INPUT',error:error.message};
}
console.log(service === 'xcstrings-review' && args.at(-1)==='--markdown' && receipt.markdown
  ? receipt.markdown : JSON.stringify(receipt));
process.exitCode = {PASS:0,REVIEW:1,INVALID_INPUT:2}[receipt.status];
