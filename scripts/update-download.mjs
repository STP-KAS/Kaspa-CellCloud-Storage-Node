import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkForUpdate, downloadUpdate} from './update-check.mjs';

const flag = (args, name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

export async function downloadRelease({build, directory, fetchImpl = fetch}) {
  if (!Number.isSafeInteger(build) || build < 1) throw Error('INVALID_BUILD');
  const manifestUrl = 'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.' + build + '/update.json';
  const {body} = await checkForUpdate({manifestUrl, currentBuild: 0, fetchImpl});
  if (body.build !== build) throw Error('UPDATE_BUILD_MISMATCH');
  const downloaded = await downloadUpdate({body, directory, fetchImpl});
  const knownGood = path.join(directory, 'known-good-' + build + '.exe');
  await fs.copyFile(downloaded.file, knownGood);
  return {file: knownGood, bytes: downloaded.bytes, sha256: downloaded.sha256, build};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg.startsWith('--') && !['--build', '--dir'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_DOWNLOAD_FLAG: ' + unknown.join(','));
  const build = Number(flag(args, '--build'));
  if (!Number.isSafeInteger(build) || build < 1) throw Error('Usage: node scripts/update-download.mjs --build N [--dir DIRECTORY]');
  const result = await downloadRelease({build, directory: flag(args, '--dir') || path.resolve('.local/updates')});
  console.log(JSON.stringify({ok: true, ...result}, null, 2));
}
