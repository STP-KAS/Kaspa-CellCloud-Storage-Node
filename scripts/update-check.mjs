import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {verifyUpdateManifest} from '../protocol/update-manifest.js';

const DEFAULT_MANIFEST = 'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/latest/download/update.json';
const flag = (args, name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

export async function checkForUpdate({manifestUrl = DEFAULT_MANIFEST, currentBuild = 0, fetchImpl = fetch, now = Date.now()} = {}) {
  const response = await fetchImpl(manifestUrl, {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('UPDATE_MANIFEST_UNAVAILABLE');
  const text = await response.text();
  if (text.length > 65536) throw Error('UPDATE_MANIFEST_TOO_LARGE');
  const manifest = JSON.parse(text);
  const body = verifyUpdateManifest(manifest, {currentBuild, now});
  return {manifest, body};
}

export async function downloadUpdate({body, directory, fetchImpl = fetch}) {
  const response = await fetchImpl(body.installer.url, {signal: AbortSignal.timeout(120000)});
  if (!response.ok) throw Error('UPDATE_DOWNLOAD_FAILED');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== body.installer.bytes) throw Error('UPDATE_SIZE_MISMATCH');
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== body.installer.sha256) throw Error('UPDATE_HASH_MISMATCH');
  await fs.mkdir(directory, {recursive: true});
  const file = path.join(directory, 'CellCloud-Node-Testnet-' + body.build + '.exe');
  await fs.writeFile(file, bytes);
  return {file, bytes: bytes.length, sha256: digest};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg.startsWith('--') && !['--manifest', '--current-build', '--download', '--dir'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_UPDATE_FLAG: ' + unknown.join(','));
  const currentBuild = Number(flag(args, '--current-build') || 0);
  if (!Number.isSafeInteger(currentBuild) || currentBuild < 0) throw Error('INVALID_CURRENT_BUILD');
  let body;
  try {
    ({body} = await checkForUpdate({manifestUrl: flag(args, '--manifest') || DEFAULT_MANIFEST, currentBuild}));
  } catch (error) {
    if (error.message === 'UPDATE_NOT_NEWER') {
      console.log(JSON.stringify({ok: true, update: false, currentBuild}, null, 2));
      process.exit(0);
    }
    throw error;
  }
  const report = {ok: true, update: true, build: body.build, release: body.release, appVersion: body.appVersion, sha256: body.installer.sha256, bytes: body.installer.bytes};
  if (args.includes('--download')) {
    report.downloaded = await downloadUpdate({body, directory: flag(args, '--dir') || path.resolve('.local/updates')});
  }
  console.log(JSON.stringify(report, null, 2));
}
