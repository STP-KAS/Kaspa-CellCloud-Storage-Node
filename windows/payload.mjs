import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const MANIFEST = 'PAYLOAD_MANIFEST.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function walk(root, current = '', files = []) {
  const entries = await fs.readdir(path.join(root, ...current.split('/').filter(Boolean)), {withFileTypes: true});
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const relative = current ? current + '/' + entry.name : entry.name;
    if (relative === MANIFEST) continue;
    if (entry.isSymbolicLink()) throw Error('PAYLOAD_SYMLINK_REJECTED');
    if (entry.isDirectory()) await walk(root, relative, files);
    else if (entry.isFile()) {
      const bytes = await fs.readFile(path.join(root, ...relative.split('/')));
      files.push({path: relative, bytes: bytes.length, sha256: sha256(bytes)});
    } else throw Error('PAYLOAD_ENTRY_REJECTED');
  }
  return files;
}

export async function createPayloadManifest({root, sourceCommit = null, out} = {}) {
  const directory = path.resolve(root);
  if (sourceCommit !== null && !/^[a-f0-9]{40}$/.test(sourceCommit)) throw Error('INVALID_PAYLOAD_SOURCE_COMMIT');
  const files = await walk(directory);
  const manifest = {
    protocol: 'cellcloud-windows-payload', version: 1,
    sourceCommit, files, totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    payloadSha256: sha256(Buffer.from(JSON.stringify(files))),
  };
  await fs.writeFile(path.resolve(out || path.join(directory, MANIFEST)), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

export async function verifyPayload({root, manifest} = {}) {
  const directory = path.resolve(root);
  const value = manifest || JSON.parse(await fs.readFile(path.join(directory, MANIFEST), 'utf8'));
  if (!value || value.protocol !== 'cellcloud-windows-payload' || value.version !== 1 ||
      !Array.isArray(value.files) || value.files.length > 20000 ||
      !Number.isSafeInteger(value.totalBytes) || value.totalBytes < 0 ||
      !/^[a-f0-9]{64}$/.test(value.payloadSha256)) throw Error('INVALID_PAYLOAD_MANIFEST');
  const files = await walk(directory);
  if (files.length !== value.files.length) throw Error('PAYLOAD_FILE_COUNT_MISMATCH');
  for (let index = 0; index < files.length; index++) {
    const actual = files[index], expected = value.files[index];
    if (!expected || actual.path !== expected.path || actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) throw Error('PAYLOAD_FILE_MISMATCH: ' + actual.path);
  }
  if (sha256(Buffer.from(JSON.stringify(files))) !== value.payloadSha256) throw Error('PAYLOAD_HASH_MISMATCH');
  return {verified: true, files: files.length, totalBytes: value.totalBytes, payloadSha256: value.payloadSha256};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const values = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const unknown = args.filter(arg => arg.startsWith('--') && !['--root', '--out', '--manifest', '--source-commit'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_PAYLOAD_FLAG: ' + unknown.join(','));
  const root = values('--root');
  if (!root) throw Error('Usage: node windows/payload.mjs <create|verify> --root DIR ...');
  if (command === 'create') {
    const result = await createPayloadManifest({root, out: values('--out'), sourceCommit: values('--source-commit') || null});
    console.log(JSON.stringify({event: 'payload-manifest-created', files: result.files.length, totalBytes: result.totalBytes, payloadSha256: result.payloadSha256}));
  } else if (command === 'verify') {
    const manifest = values('--manifest') ? JSON.parse(await fs.readFile(values('--manifest'), 'utf8')) : undefined;
    console.log(JSON.stringify({event: 'payload-verified', ...(await verifyPayload({root, manifest}))}));
  } else {
    throw Error('Usage: node windows/payload.mjs <create|verify> --root DIR ...');
  }
}
