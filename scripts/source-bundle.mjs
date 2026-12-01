import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const safe = file => typeof file === 'string' && !path.isAbsolute(file) && !file.includes('\\') && file.split('/').every(part => part && part !== '.' && part !== '..');

async function manifest(root) {
  const raw = await fs.readFile(path.join(root, 'SOURCE_MANIFEST.json'));
  const value = JSON.parse(raw.toString('utf8'));
  if (value?.version !== 1 || value.mainnetPayments !== false || !/^[a-f0-9]{40}$/.test(value.sourceCommit) || !Array.isArray(value.files)) throw Error('INVALID_SOURCE_MANIFEST');
  return {raw, value};
}

export async function createBundle({root = ROOT} = {}) {
  const {raw, value} = await manifest(root);
  const files = [];
  for (const entry of value.files) {
    if (!safe(entry.path)) throw Error('UNSAFE_SOURCE_PATH');
    const bytes = await fs.readFile(path.join(root, ...entry.path.split('/')));
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) throw Error('SOURCE_CONTENT_MISMATCH: ' + entry.path);
    files.push({path: entry.path, bytes: entry.bytes, sha256: entry.sha256, content: bytes.toString('base64')});
  }
  return {
    protocol: 'cellcloud-source-bundle', version: 1,
    sourceCommit: value.sourceCommit, manifestSha256: sha256(raw), files,
  };
}

export async function verifyBundle({bundle, root = ROOT} = {}) {
  if (!bundle || bundle.protocol !== 'cellcloud-source-bundle' || bundle.version !== 1 ||
      !/^[a-f0-9]{40}$/.test(bundle.sourceCommit) || !/^[a-f0-9]{64}$/.test(bundle.manifestSha256) ||
      !Array.isArray(bundle.files) || bundle.files.length > 500) throw Error('INVALID_SOURCE_BUNDLE');
  const {raw, value} = await manifest(root);
  if (sha256(raw) !== bundle.manifestSha256) throw Error('MANIFEST_CHANGED');
  if (value.sourceCommit !== bundle.sourceCommit) throw Error('SOURCE_COMMIT_MISMATCH');
  if (bundle.files.length !== value.files.length) throw Error('SOURCE_FILE_COUNT_MISMATCH');
  const expected = new Map(value.files.map(entry => [entry.path, entry])), seen = new Set();
  for (const file of bundle.files) {
    const entry = expected.get(file.path);
    if (!entry || seen.has(file.path) || !safe(file.path)) throw Error('SOURCE_FILE_SET_MISMATCH');
    const bytes = Buffer.from(file.content, 'base64');
    if (bytes.length !== entry.bytes || bytes.length !== file.bytes || sha256(bytes) !== entry.sha256 || sha256(bytes) !== file.sha256) throw Error('SOURCE_FILE_HASH_MISMATCH: ' + file.path);
    seen.add(file.path);
  }
  if (seen.size !== expected.size) throw Error('SOURCE_FILE_SET_MISMATCH');
  return {verified: true, sourceCommit: bundle.sourceCommit, files: seen.size};
}

export async function extractBundle({bundle, root = ROOT, out}) {
  const result = await verifyBundle({bundle, root});
  const directory = path.resolve(out);
  for (const file of bundle.files) {
    if (!safe(file.path)) throw Error('UNSAFE_SOURCE_PATH');
    const target = path.join(directory, ...file.path.split('/'));
    const relative = path.relative(directory, target);
    if (!relative || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw Error('UNSAFE_SOURCE_PATH');
    await fs.mkdir(path.dirname(target), {recursive: true});
    await fs.writeFile(target, Buffer.from(file.content, 'base64'));
  }
  return {...result, extractedTo: directory};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const values = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const unknown = args.filter(arg => arg.startsWith('--') && !['--out', '--extract'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_BUNDLE_FLAG: ' + unknown.join(','));
  if (command === 'create') {
    const bundle = await createBundle();
    const out = path.resolve(values('--out') || '.local/source-bundle.json');
    await fs.mkdir(path.dirname(out), {recursive: true});
    await fs.writeFile(out, JSON.stringify(bundle), 'utf8');
    console.log(JSON.stringify({event: 'source-bundle-created', out, sourceCommit: bundle.sourceCommit, files: bundle.files.length, bytes: (await fs.stat(out)).size}));
  } else if (command === 'verify') {
    const file = args.find(arg => !arg.startsWith('--') && arg !== values('--extract'));
    if (!file) throw Error('Usage: node scripts/source-bundle.mjs verify FILE [--extract DIR]');
    const bundle = JSON.parse(await fs.readFile(file, 'utf8'));
    const extract = values('--extract');
    const result = extract ? await extractBundle({bundle, out: extract}) : await verifyBundle({bundle});
    console.log(JSON.stringify({event: 'source-bundle-verified', ...result}));
  } else {
    throw Error('Usage: node scripts/source-bundle.mjs <create|verify> ...');
  }
}
