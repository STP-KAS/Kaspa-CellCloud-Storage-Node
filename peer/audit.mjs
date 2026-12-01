import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

export const AUDIT_REPO = 'bananaishere/Kaspa-CellCloud-Storage-Node';
export const AUDIT_APP = 'https://kaspacell.cloud/';
export const AUDIT_DISABLED_WORKER = 'https://kaspacellcloud.ramalholab.workers.dev/';
export const AUDIT_MAIL_WORKER = 'https://kasmail.ramalholab.workers.dev/';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const assetName = tag => 'CellCloud-Node-Testnet-0.2.0-' + tag.replace(/^windows-testnet\./, 'testnet.') + '-Windows-x64.exe';

async function body(response) {
  if (!response.ok) throw Error('HTTP_' + response.status);
  return response;
}

export async function auditDeployment({
  release, repo = AUDIT_REPO, appUrl = AUDIT_APP,
  disabledWorker = AUDIT_DISABLED_WORKER, mailWorker = AUDIT_MAIL_WORKER,
  fetchImpl = fetch, fullDownload = false, root = path.resolve(import.meta.dirname, '..'), now = Date.now(),
} = {}) {
  const checks = [];
  const check = (id, ok, detail) => checks.push({id, ok, detail});
  const api = 'https://api.github.com/repos/' + repo + '/releases/tags/' + encodeURIComponent(release);

  let tag = release, assets = [], releaseJson;
  try {
    releaseJson = await (await body(await fetchImpl(api, {headers: {'accept': 'application/vnd.github+json'}}))).json();
    tag = releaseJson.tag_name;
    assets = Array.isArray(releaseJson.assets) ? releaseJson.assets : [];
    check('release-tag', tag === release, tag);
  } catch (error) {
    check('release-tag', false, error.message);
  }

  const exe = assets.find(asset => asset.name === assetName(tag));
  const sha = assets.find(asset => asset.name === assetName(tag) + '.sha256');
  check('release-assets', Boolean(exe && sha), exe && sha ? exe.name : 'missing exe or sha256');

  if (exe && sha) {
    try {
      const text = await (await body(await fetchImpl(sha.browser_download_url, {redirect: 'follow'}))).text();
      const match = /^([a-f0-9]{64})\s+(\S+)\s*$/i.exec(text.trim());
      const digest = typeof exe.digest === 'string' ? exe.digest.replace(/^sha256:/, '') : '';
      const consistent = Boolean(match && match[2] === exe.name && (!digest || match[1].toLowerCase() === digest));
      check('release-sha256-file', consistent, match ? match[1] : 'unreadable sha256 file');
      if (fullDownload) {
        const bytes = new Uint8Array(await (await body(await fetchImpl(exe.browser_download_url, {redirect: 'follow'}))).arrayBuffer());
        const actual = sha256(bytes);
        check('release-download-hash', bytes.length === exe.size && actual === (match ? match[1].toLowerCase() : ''), actual + ' · ' + bytes.length + ' bytes');
      } else {
        const head = await fetchImpl(exe.browser_download_url, {method: 'HEAD', redirect: 'follow'});
        check('release-download', head.ok && Number(head.headers.get('content-length')) === exe.size, String(head.status) + ' · ' + head.headers.get('content-length'));
      }
    } catch (error) {
      check('release-sha256-file', false, error.message);
    }
  }

  try {
    const html = await (await body(await fetchImpl(appUrl, {redirect: 'follow'}))).text();
    check('app-live', true, String(html.length) + ' bytes');
    const script = new URL('main.js', appUrl);
    const bundle = await (await body(await fetchImpl(script.href, {redirect: 'follow', cache: 'no-store'}))).text();
    check('app-points-to-release', bundle.includes(tag), tag);
    check('app-bundle-sha256', true, sha256(Buffer.from(bundle)));
  } catch (error) {
    check('app-live', false, error.message);
  }

  try {
    const disabled = await fetchImpl(disabledWorker, {redirect: 'follow'});
    check('disabled-worker-off', disabled.status === 404, String(disabled.status));
  } catch (error) {
    check('disabled-worker-off', false, error.message);
  }

  try {
    const mail = await fetchImpl(mailWorker, {redirect: 'follow'});
    check('mail-worker-on', mail.status === 200, String(mail.status));
  } catch (error) {
    check('mail-worker-on', false, error.message);
  }

  try {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'SOURCE_MANIFEST.json'), 'utf8'));
    check('source-manifest', manifest.version === 1 && manifest.mainnetPayments === false && /^[a-f0-9]{40}$/.test(manifest.sourceCommit), manifest.sourceCommit);
  } catch (error) {
    check('source-manifest', false, error.message);
  }

  return {protocol: 'cellcloud-release-audit', version: 1, checkedAt: now, release: tag, repo, appUrl, ok: checks.every(item => item.ok), checks};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = name => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const unknown = args.filter((arg, index) => arg.startsWith('--') && !['--release', '--app', '--full'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_AUDIT_FLAG: ' + unknown.join(','));
  let release = flag('--release');
  if (!release) {
    const latest = await (await body(await fetch('https://api.github.com/repos/' + AUDIT_REPO + '/releases/latest'))).json();
    release = latest.tag_name;
  }
  const report = await auditDeployment({release, appUrl: flag('--app') || AUDIT_APP, fullDownload: args.includes('--full')});
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
