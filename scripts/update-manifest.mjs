import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {signUpdateManifest, verifyUpdateManifest} from '../protocol/update-manifest.js';

const flag = (args, name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

export async function createUpdateManifest({installer, build, key, notes, minimumBuild = 20, publishedAt = Date.now()}) {
  if (!Number.isSafeInteger(build) || build < 1) throw Error('INVALID_BUILD');
  if (!Number.isSafeInteger(minimumBuild) || minimumBuild < 0 || minimumBuild > build) throw Error('INVALID_MINIMUM_BUILD');
  const bytes = await fs.readFile(installer);
  const secret = (await fs.readFile(key, 'utf8')).trim();
  const name = path.basename(installer);
  const body = {
    protocol: 'cellcloud-update', version: 1, network: 'testnet-10', channel: 'windows-testnet',
    build, release: 'windows-testnet.' + build, appVersion: '0.2.0-testnet.' + build,
    publishedAt, minimumBuild,
    installer: {
      url: 'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.' + build + '/' + encodeURIComponent(name),
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    ...(notes ? {notes: String(notes).slice(0, 4000)} : {}),
  };
  return signUpdateManifest(body, secret);
}

export async function verifyUpdateFile(file, options = {}) {
  const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  return verifyUpdateManifest(manifest, options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const unknown = args.filter(arg => arg.startsWith('--') && !['--installer', '--build', '--key', '--out', '--notes', '--minimum-build', '--current-build'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_UPDATE_FLAG: ' + unknown.join(','));
  if (command === 'create') {
    const installer = flag(args, '--installer'), build = Number(flag(args, '--build')), key = flag(args, '--key');
    if (!installer || !Number.isSafeInteger(build) || !key) throw Error('Usage: node scripts/update-manifest.mjs create --installer FILE --build N --key KEY [--notes TEXT] [--minimum-build N] [--out FILE]');
    const manifest = await createUpdateManifest({
      installer, build, key, notes: flag(args, '--notes'),
      minimumBuild: flag(args, '--minimum-build') === undefined ? 20 : Number(flag(args, '--minimum-build')),
    });
    const text = JSON.stringify(manifest, null, 2) + '\n';
    if (flag(args, '--out')) await fs.writeFile(flag(args, '--out'), text, 'utf8');
    else console.log(text.trimEnd());
  } else if (command === 'verify') {
    const file = args.find(arg => !arg.startsWith('--'));
    if (!file) throw Error('Usage: node scripts/update-manifest.mjs verify FILE [--current-build N]');
    const body = await verifyUpdateFile(file, {currentBuild: Number(flag(args, '--current-build') || 0)});
    console.log(JSON.stringify({verified: true, build: body.build, release: body.release, sha256: body.installer.sha256}, null, 2));
  } else {
    throw Error('Usage: node scripts/update-manifest.mjs <create|verify> ...');
  }
}
