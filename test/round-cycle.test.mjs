import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {runRoundCycle} from '../scripts/round-cycle.mjs';

test('round cycle gives the PoR monitor a clock function and stops without proofs', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cellcloud-round-cycle-'));
  const policy = path.join(directory, 'policy.json');
  const ledger = path.join(directory, 'ledger.jsonl');
  const monitorConfig = path.join(directory, 'monitor.json');
  await fs.writeFile(policy, JSON.stringify({version: 1, network: 'testnet-10', windowHours: 24, minProofs: 1, maxProofsPerNode: 1, poolSompi: '1'}));
  await fs.writeFile(ledger, '');
  await fs.writeFile(monitorConfig, JSON.stringify({version: 1, network: 'testnet-10', targets: []}));
  const now = 1796240000000;
  let seen;
  await assert.rejects(runRoundCycle({
    config: {
      version: 1, network: 'testnet-10', monitorConfig, ledger, policy,
      payouts: path.join(directory, 'payouts'), poolAddress: 'kaspatest:qq33', rounds: path.join(directory, 'rounds'),
    },
    now,
    monitor: async options => {
      seen = options;
      return {checkedAt: options.now(), ok: 0, failed: 0, lines: []};
    },
  }), /NO_VALID_PROOFS/);
  assert.equal(typeof seen.now, 'function');
  assert.equal(seen.now(), now);
  await fs.rm(directory, {recursive: true, force: true});
});
