import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../protocol/integrity.js';
import {UPDATE_PUBLIC_KEY, signUpdateManifest, verifyUpdateManifest} from '../protocol/update-manifest.js';

const secret = '11'.repeat(32);
// The test signs with a separate key and verifies with its public key.
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
const testKey = bytesToHex(ed25519.getPublicKey(hexToBytes(secret)));
const build = 34;
const body = {
  protocol: 'cellcloud-update', version: 1, network: 'testnet-10', channel: 'windows-testnet',
  build, release: 'windows-testnet.' + build, appVersion: '0.2.0-testnet.' + build,
  publishedAt: Date.now() - 1000, minimumBuild: 20,
  installer: {
    url: 'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.' + build + '/CellCloud-Node-Testnet-0.2.0-testnet.' + build + '-Windows-x64.exe',
    bytes: 43676731, sha256: 'ab'.repeat(32),
  },
};
const signed = () => signUpdateManifest(structuredClone(body), secret);
const expect = (manifest, options = {}) => verifyUpdateManifest(manifest, {publicKey: testKey, ...options});

test('a signed update manifest verifies and rejects tampering, downgrade and unsafe URLs', () => {
  const ok = signed();
  assert.equal(expect(ok, {currentBuild: 33}).build, build);
  assert.throws(() => expect(ok, {currentBuild: 34}), /UPDATE_NOT_NEWER/);
  assert.throws(() => expect(ok, {currentBuild: 19}), /UPDATE_REQUIRES_MANUAL_INSTALL/);
  assert.throws(() => expect(ok, {network: 'mainnet'}), /INVALID_UPDATE_MANIFEST/);
  assert.throws(() => expect(ok, {channel: 'linux'}), /INVALID_UPDATE_MANIFEST/);
  assert.throws(() => expect({...ok, signature: '00'.repeat(64)}), /UPDATE_SIGNATURE_INVALID/);
  for (const mutate of [
    m => m.body.notes = 'changed',
    m => m.body.build = 35,
    m => m.body.installer.sha256 = 'cd'.repeat(32),
    m => m.body.installer.bytes = 1,
    m => m.body.publishedAt = Date.now() + 3600000,
    m => m.body.minimumBuild = 40,
  ]) {
    const copy = signed();
    mutate(copy);
    assert.throws(() => expect(copy, {currentBuild: 33}), /INVALID_UPDATE_MANIFEST|UPDATE_MANIFEST_TIME_INVALID|UPDATE_SIGNATURE_INVALID/);
  }
  for (const url of [
    'http://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.34/x.exe',
    'https://evil.example/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.34/x.exe',
    'https://github.com/bananaishere/other/releases/download/windows-testnet.34/x.exe',
    'https://github.com/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.34/x.zip',
  ]) {
    const copy = signed();
    copy.body.installer.url = url;
    assert.throws(() => expect(copy, {currentBuild: 33}), /INVALID_UPDATE_MANIFEST/);
  }
});

test('the production public key is a valid digest', () => {
  assert.match(UPDATE_PUBLIC_KEY, /^[a-f0-9]{64}$/);
  assert.notEqual(UPDATE_PUBLIC_KEY, testKey);
});
