import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {PeerStore} from '../peer/store.mjs';
import {analyseFiles} from '../protocol/manifest.js';
import {operatorTemplate} from '../protocol/operator-template.js';
import {sdk as k} from '../lab/kaspa/payment.mjs';

const exec = promisify(execFile), cwd = path.resolve(import.meta.dirname, '..');

test('the CLI removes a publication, keeps a tombstone and refuses the same manifest again', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cellcloud-cli-remove-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const data = path.join(directory, 'data'), configFile = path.join(directory, 'node.json');
  const key = new k.PrivateKey('03'.repeat(32));
  const address = key.toPublicKey().toAddress('testnet').toString();
  const author = key.toPublicKey().toString().slice(-64);
  const file = new File(['remove through the CLI'], 'note.txt');
  const analysis = await analyseFiles([file], { author });
  const store = await new PeerStore({ directory: data, quotaBytes: 16 * 1024 ** 2, rpc: {} }).init();
  await store.open({ manifestText: JSON.stringify(analysis.manifest), id: analysis.id, address, name: 'CLI removal' });
  store.close();
  await fs.writeFile(configFile, JSON.stringify({
    ...operatorTemplate(), data: 'data', quotaBytes: 16 * 1024 ** 2,
    publicUrl: 'ws://127.0.0.1:8099/peer',
  }));
  const { stdout } = await exec(process.execPath, ['bin/cellcloud-node.mjs', 'remove', '--config', configFile, '--manifest', analysis.id], { cwd, timeout: 20000 });
  const result = JSON.parse(stdout);
  assert.equal(result.removed, true);
  assert.equal(result.root, analysis.id);
  const fresh = await new PeerStore({ directory: data, quotaBytes: 16 * 1024 ** 2, rpc: {} }).init();
  try {
    assert.equal(fresh.isRemoved(analysis.id), true);
    assert.equal(fresh.jobs.size, 0);
    await assert.rejects(() => fresh.open({ manifestText: JSON.stringify(analysis.manifest), id: analysis.id, address, name: 'CLI removal' }), /PUBLICATION_REMOVED/);
  } finally { fresh.close(); }
});
