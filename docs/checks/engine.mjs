// Shared by the static page and the stdin client. All input stays with the caller.
export const limit = 512 * 1024;
const rowLimit = 2000;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function requireInput(ok, message) {
  if (!ok) throw new Error(message);
}

export class DuplicateKeyError extends Error {}

// Let the native parser validate the grammar. Walk the original text because
// parsing has already collapsed any repeated object members in the result.
export function parseReleaseJson(raw, label = 'Input') {
  const parsed = JSON.parse(raw);
  const objects = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '{') { objects.push(new Set()); continue; }
    if (ch === '}') { objects.pop(); continue; }
    if (ch !== '"') continue;
    const start = i;
    for (i++; i < raw.length && raw[i] !== '"'; i++) {
      if (raw[i] === '\\') i++;
    }
    let after = i + 1;
    while (after < raw.length && ' \t\n\r'.includes(raw[after])) after++;
    if (raw[after] !== ':') continue;
    const key = JSON.parse(raw.slice(start,i+1));
    const keys = objects.at(-1);
    if (keys.has(key)) throw new DuplicateKeyError(label+' repeats JSON key '+JSON.stringify(key.slice(0,100))+'.');
    keys.add(key);
  }
  return parsed;
}

function catalog(rows, side) {
  requireInput(Array.isArray(rows) && rows.length <= rowLimit, side + ' must be an array of up to 2,000 products.');
  const products = new Map();
  for (const [index, row] of rows.entries()) {
    const label = side + '[' + index + ']';
    requireInput(object(row) && typeof row.sku === 'string' && row.sku.trim() && row.sku.length <= 128,
      label + ' requires a nonempty SKU of up to 128 characters.');
    requireInput(!products.has(row.sku), label + ' repeats a SKU.');
    requireInput(typeof row.price === 'string' && /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(row.price),
      label + ' price must be a nonnegative decimal string (up to six fractional digits).');
    requireInput(typeof row.currency === 'string' && /^[A-Z]{3}$/.test(row.currency),
      label + ' requires a three-letter uppercase currency.');
    requireInput(['in_stock','out_of_stock','preorder'].includes(row.availability), label + ' has unsupported availability.');
    products.set(row.sku, row);
  }
  return products;
}

export const placeholderPattern = /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g;

function translations(input, side) {
  requireInput(object(input), side + ' must be a translation dictionary.');
  const rows = new Map();
  let entries = 0;
  function visit(dictionary, parent, depth) {
    for (const [key, value] of Object.entries(dictionary)) {
      entries++;
      requireInput(entries <= rowLimit && depth <= 32, side + ' exceeds 2,000 entries or 32 path segments.');
      requireInput(key.trim(), side + ' contains an empty translation key.');
      const path = parent + '/' + key.replaceAll('~','~0').replaceAll('/','~1');
      if (object(value)) {
        visit(value,path,depth + 1);
        continue;
      }
      requireInput(typeof value === 'string', side + ' requires a string or dictionary at ' + path);
      const tokens = [];
      const rest = value.replace(placeholderPattern, (_, name) => { tokens.push(name); return ''; });
      requireInput(!rest.includes('{{') && !rest.includes('}}'), side + ' contains unsupported interpolation at ' + path);
      rows.set(path,{label:parent ? path : key,tokens:tokens.sort(),blank:!value.trim()});
    }
  }
  visit(input,'',1);
  return rows;
}

function decimal(value) {
  const [whole, fraction = ''] = value.split('.');
  return whole + '.' + fraction.replace(/0+$/, '');
}

export async function check(service, raw) {
  const receipt = {version:1, service, status:'INVALID_INPUT'};
  try {
    requireInput(typeof raw === 'string' && new TextEncoder().encode(raw).length <= limit, 'Maximum input is 512 KiB.');
    const bytes = new TextEncoder().encode(raw);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    receipt.inputSha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
    requireInput(['catalog-diff','locale-parity'].includes(service), 'Unknown check.');
    const data = parseReleaseJson(raw);
    requireInput(object(data) && own(data,'reference') && own(data,'candidate'), 'Supply reference and candidate.');
    const parse = service === 'catalog-diff' ? catalog : translations;
    const ref = parse(data.reference,'reference'), next = parse(data.candidate,'candidate');
    requireInput(ref.size > 0, 'Reference is empty.');
    const findings = [];
    let count = 0;
    // Catalog arrays may be independently reordered. Index each side by its own SKU.
    const index = rows => new Map(rows.map((row, position) => [row.sku, position]));
    const refIndex = service === 'catalog-diff' ? index(data.reference) : null;
    const nextIndex = service === 'catalog-diff' ? index(data.candidate) : null;
    function pointer(key, field, positions) {
      if (!positions) return key;
      const segment = positions.get(key);
      return '/' + segment + (field ? '/' + field : '');
    }
    function flag(key, issue, detail = {}) {
      count++;
      if (findings.length >= 100) return;
      const label = service === 'locale-parity' ? (ref.get(key) ?? next.get(key)).label : key;
      findings.push({key:label, issue, ...detail,
        referencePointer: ref.has(key) ? pointer(key,detail.field,refIndex) : null,
        candidatePointer: next.has(key) ? pointer(key,detail.field,nextIndex) : null});
    }
    for (const key of [...new Set([...ref.keys(), ...next.keys()])].sort()) {
      if (!next.has(key)) { flag(key,'MISSING'); continue; }
      if (!ref.has(key)) { flag(key,'ADDED'); continue; }
      const expected = ref.get(key), actual = next.get(key);
      if (service === 'catalog-diff') {
        for (const field of ['price','currency','availability']) {
          const equal = field === 'price' ? decimal(expected.price) === decimal(actual.price) : expected[field] === actual[field];
          if (!equal) flag(key,'CHANGED',{field, expected:expected[field], actual:actual[field]});
        }
      } else {
        if (!expected.blank && actual.blank) flag(key,'EMPTY_TRANSLATION');
        if (JSON.stringify(expected.tokens) !== JSON.stringify(actual.tokens))
          flag(key,'PLACEHOLDER_MISMATCH',{expected:expected.tokens, actual:actual.tokens});
      }
    }
    return {...receipt,status:count ? 'REVIEW' : 'PASS',referenceCount:ref.size,candidateCount:next.size,
      findingCount:count,findings,truncated:count > findings.length};
  } catch (error) {
    return {...receipt,error:error instanceof SyntaxError ? 'Invalid JSON.' : error.message};
  }
}
