import test from 'node:test';
import assert from 'node:assert/strict';
import {auditDeployment} from '../peer/audit.mjs';

const repo = 'owner/repo';
const release = 'windows-testnet.99';
const exeName = 'CellCloud-Node-Testnet-0.2.0-testnet.99-Windows-x64.exe';
const exeUrl = 'https://example.test/' + exeName;
const shaUrl = exeUrl + '.sha256';
const api = 'https://api.github.com/repos/' + repo + '/releases/tags/' + release;
const app = 'https://app.test/';
const bundle = 'https://app.test/main.js';
const disabled = 'https://disabled.test/';
const mail = 'https://mail.test/';
const digest = 'a'.repeat(64);

function response(status, text = '', headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {get: name => headers[name.toLowerCase()] ?? null},
    async text() { return text; },
    async json() { return JSON.parse(text); },
    async arrayBuffer() { return new TextEncoder().encode(text).buffer; },
  };
}

function fetchFor(overrides = {}) {
  const routes = {
    [api]: () => response(200, JSON.stringify({tag_name: release, assets: [
      {name: exeName, size: 4, digest: 'sha256:' + digest, browser_download_url: exeUrl},
      {name: exeName + '.sha256', size: 123, browser_download_url: shaUrl},
    ]})),
    [shaUrl]: () => response(200, digest + '  ' + exeName + '\n'),
    [exeUrl]: () => response(200, 'exe!', {'content-length': '4'}),
    [app]: () => response(200, '<html>app</html>'),
    [bundle]: () => response(200, 'var release="' + release + '";'),
    [disabled]: () => response(404, 'not found'),
    [mail]: () => response(200, 'mail'),
    ...overrides,
  };
  return (url, options) => {
    const handler = routes[url];
    if (!handler) throw Error('UNEXPECTED_URL ' + url);
    return Promise.resolve(handler(url, options));
  };
}

test('a healthy release passes every remote and local check', async () => {
  const report = await auditDeployment({release, repo, appUrl: app, disabledWorker: disabled, mailWorker: mail, fetchImpl: fetchFor()});
  assert.equal(report.ok, true);
  assert.equal(report.release, release);
  assert.equal(report.checks.find(check => check.id === 'app-points-to-release').ok, true);
  assert.equal(report.checks.find(check => check.id === 'disabled-worker-off').ok, true);
  assert.equal(report.checks.find(check => check.id === 'source-manifest').ok, true);
});

test('a mismatched checksum file fails the audit', async () => {
  const report = await auditDeployment({release, repo, appUrl: app, disabledWorker: disabled, mailWorker: mail,
    fetchImpl: fetchFor({[shaUrl]: () => response(200, 'b'.repeat(64) + '  ' + exeName + '\n')})});
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(check => check.id === 'release-sha256-file').ok, false);
});

test('an enabled disabled-worker URL fails the audit', async () => {
  const report = await auditDeployment({release, repo, appUrl: app, disabledWorker: disabled, mailWorker: mail,
    fetchImpl: fetchFor({[disabled]: () => response(200, 'still here')})});
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(check => check.id === 'disabled-worker-off').ok, false);
});

test('an app that points to another release fails the audit', async () => {
  const report = await auditDeployment({release, repo, appUrl: app, disabledWorker: disabled, mailWorker: mail,
    fetchImpl: fetchFor({[bundle]: () => response(200, 'var release="windows-testnet.98";')})});
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(check => check.id === 'app-points-to-release').ok, false);
});

test('a full download verifies the installer bytes', async () => {
  const report = await auditDeployment({release, repo, appUrl: app, disabledWorker: disabled, mailWorker: mail, fullDownload: true,
    fetchImpl: fetchFor({[exeUrl]: () => response(200, 'nope', {'content-length': '4'})})});
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(check => check.id === 'release-download-hash').ok, false);
});
