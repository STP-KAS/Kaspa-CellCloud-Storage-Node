import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const INPUTS = ['windows/build.ps1', 'windows/installer.iss', 'windows/NodeWindow.cs', 'windows/app.manifest', 'windows/smoke.mjs', 'package.json', 'pnpm-lock.yaml', 'SOURCE_MANIFEST.json'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function source(root) {
  const raw = await fs.readFile(path.join(root, 'SOURCE_MANIFEST.json'));
  const manifest = JSON.parse(raw.toString('utf8'));
  if (manifest?.version !== 1 || manifest.mainnetPayments !== false || !/^[a-f0-9]{40}$/.test(manifest.sourceCommit)) throw Error('INVALID_SOURCE_MANIFEST');
  return {raw, manifest};
}

async function inputs(root) {
  const hashes = {};
  for (const file of INPUTS) hashes[file] = sha256(await fs.readFile(path.join(root, ...file.split('/'))));
  return hashes;
}

export async function createProvenance({root = ROOT, installer} = {}) {
  const {raw, manifest} = await source(root);
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const result = {
    protocol: 'cellcloud-provenance', version: 1,
    sourceCommit: manifest.sourceCommit, sourceManifestSha256: sha256(raw),
    releaseVersion: manifest.releaseVersion, packageVersion: pkg.version,
    nodeVersion: process.version, platform: process.platform, arch: process.arch,
    buildInputs: await inputs(root), installer: null,
  };
  if (installer) {
    const bytes = await fs.readFile(installer);
    result.installer = {name: path.basename(installer), bytes: bytes.length, sha256: sha256(bytes)};
  }
  return result;
}

export async function verifyProvenance({provenance, root = ROOT, installer} = {}) {
  if (!provenance || provenance.protocol !== 'cellcloud-provenance' || provenance.version !== 1 ||
      !/^[a-f0-9]{40}$/.test(provenance.sourceCommit) || !/^[a-f0-9]{64}$/.test(provenance.sourceManifestSha256) ||
      !provenance.buildInputs || typeof provenance.buildInputs !== 'object') throw Error('INVALID_PROVENANCE');
  const {raw, manifest} = await source(root);
  if (provenance.sourceCommit !== manifest.sourceCommit || provenance.sourceManifestSha256 !== sha256(raw)) throw Error('PROVENANCE_SOURCE_MISMATCH');
  const actual = await inputs(root);
  for (const [file, digest] of Object.entries(provenance.buildInputs)) {
    if (!(file in actual) || actual[file] !== digest) throw Error('PROVENANCE_INPUT_MISMATCH: ' + file);
  }
  if (Object.keys(actual).length !== Object.keys(provenance.buildInputs).length) throw Error('PROVENANCE_INPUT_SET_MISMATCH');
  if (installer) {
    const bytes = await fs.readFile(installer);
    if (!provenance.installer || provenance.installer.bytes !== bytes.length || provenance.installer.sha256 !== sha256(bytes)) throw Error('PROVENANCE_INSTALLER_MISMATCH');
  }
  return {verified: true, sourceCommit: provenance.sourceCommit, inputs: Object.keys(actual).length, installer: provenance.installer ? provenance.installer.sha256 : null};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const values = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const unknown = args.filter(arg => arg.startsWith('--') && !['--out', '--installer'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_PROVENANCE_FLAG: ' + unknown.join(','));
  if (command === 'create') {
    const result = await createProvenance({installer: values('--installer')});
    const out = path.resolve(values('--out') || '.local/provenance.json');
    await fs.mkdir(path.dirname(out), {recursive: true});
    await fs.writeFile(out, JSON.stringify(result, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({event: 'provenance-created', out, ...result}));
  } else if (command === 'verify') {
    const file = args.find(arg => !arg.startsWith('--') && arg !== values('--installer'));
    if (!file) throw Error('Usage: node scripts/provenance.mjs verify FILE [--installer FILE]');
    const provenance = JSON.parse(await fs.readFile(file, 'utf8'));
    console.log(JSON.stringify({event: 'provenance-verified', ...(await verifyProvenance({provenance, installer: values('--installer')}))}));
  } else {
    throw Error('Usage: node scripts/provenance.mjs <create|verify> ...');
  }
}
