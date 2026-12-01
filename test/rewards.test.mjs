import test from 'node:test';
import assert from 'node:assert/strict';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {hash} from '../protocol/integrity.js';
import {signRetentionReceipt} from '../protocol/retention-receipt.js';
import {planRewards} from '../peer/rewards.mjs';

const now = Date.now();
const manifestId = 'ab'.repeat(32), transactionId = 'cd'.repeat(32), merkleRoot = 'ef'.repeat(32);

function node(seed) {
  const secret = hexToBytes(seed.repeat(32));
  const publicKey = bytesToHex(ed25519.getPublicKey(secret));
  return {secret, publicKey, nodeId: hash(hexToBytes(publicKey)), network: 'testnet-10', now: () => now};
}

function receipt(store, nonce = '12'.repeat(32)) {
  return signRetentionReceipt(store, {manifestId, transactionId, merkleRoot, checkedAt: now, nonce, cells: 120, complete: true});
}

function file(nodes) {
  return {protocol: 'cellcloud-retention-evidence', version: 1, network: 'testnet-10', manifestId, transactionId, merkleRoot, nodes};
}

test('a plan splits the pool by verified proof weight', () => {
  const first = node('41'), second = node('42');
  const evidence = [file([
    {nodeId: first.nodeId, receipt: receipt(first, '11'.repeat(32))},
    {nodeId: first.nodeId, receipt: receipt(first, '12'.repeat(32))},
    {nodeId: second.nodeId, receipt: receipt(second, '13'.repeat(32))},
  ])];
  const plan = planRewards({evidence, poolSompi: '900', windowMs: 86400000, now});
  assert.equal(plan.protocol, 'cellcloud-reward-plan');
  assert.equal(plan.distributedSompi, '900');
  assert.equal(plan.remainderSompi, '0');
  assert.equal(plan.nodes.length, 2);
  assert.equal(plan.nodes.find(entry => entry.nodeId === first.nodeId).shareSompi, '600');
  assert.equal(plan.nodes.find(entry => entry.nodeId === second.nodeId).shareSompi, '300');
  assert.match(plan.note, /does not move funds/);
});

test('duplicate receipts do not inflate a node share', () => {
  const first = node('43');
  const item = {nodeId: first.nodeId, receipt: receipt(first, '21'.repeat(32))};
  const plan = planRewards({evidence: [file([item]), file([item])], poolSompi: '100', windowMs: 86400000, now});
  assert.equal(plan.nodes.length, 1);
  assert.equal(plan.nodes[0].proofs, 1);
  assert.equal(plan.nodes[0].shareSompi, '100');
});

test('a receipt for another node or outside the window is rejected', () => {
  const first = node('44'), second = node('45');
  const evidence = [file([
    {nodeId: second.nodeId, receipt: receipt(first, '31'.repeat(32))},
    {nodeId: first.nodeId, receipt: receipt(first, '32'.repeat(32))},
  ])];
  const plan = planRewards({evidence, poolSompi: '100', windowMs: 86400000, now});
  assert.equal(plan.nodes.length, 1);
  assert.equal(plan.rejected.length, 1);
  assert.equal(plan.rejected[0].error, 'INVALID_RETENTION_RECEIPT');
  const old = planRewards({evidence: [file([
    {nodeId: first.nodeId, receipt: receipt(first, '33'.repeat(32))},
    {nodeId: first.nodeId, receipt: signRetentionReceipt({...first, now: () => now - 90000}, {manifestId, transactionId, merkleRoot, checkedAt: now - 90000, nonce: '34'.repeat(32), cells: 120, complete: true})},
  ])], poolSompi: '100', windowMs: 60000, now});
  assert.equal(old.nodes.length, 1);
  assert.equal(old.rejected[0].error, 'OUTSIDE_REWARD_WINDOW');
});

test('a plan refuses an empty pool or no valid proofs', () => {
  const first = node('46');
  assert.throws(() => planRewards({evidence: [file([])], poolSompi: '100', now}), /NO_VALID_PROOFS/);
  assert.throws(() => planRewards({evidence: [file([{nodeId: first.nodeId, receipt: receipt(first)}])], poolSompi: '0', now}), /INVALID_REWARD_POOL/);
});

test('a published policy sets the window, cap and minimum proofs', () => {
  const first = node('47'), second = node('48');
  const evidence = [file([
    {nodeId: first.nodeId, receipt: receipt(first, '41'.repeat(32))},
    {nodeId: first.nodeId, receipt: receipt(first, '42'.repeat(32))},
    {nodeId: first.nodeId, receipt: receipt(first, '43'.repeat(32))},
    {nodeId: second.nodeId, receipt: receipt(second, '44'.repeat(32))},
  ])];
  const policy = {version: 1, network: 'testnet-10', windowHours: 24, minProofs: 2, maxProofsPerNode: 2, poolSompi: '900'};
  const plan = planRewards({evidence, policy, now});
  assert.equal(plan.poolSompi, '900');
  assert.equal(plan.nodes.length, 1);
  assert.equal(plan.nodes[0].nodeId, first.nodeId);
  assert.equal(plan.nodes[0].weight, 2);
  assert.equal(plan.nodes[0].shareSompi, '900');
  assert.equal(plan.excluded.length, 1);
  assert.equal(plan.excluded[0].reason, 'BELOW_MIN_PROOFS');
  assert.match(plan.policy.hash, /^[a-f0-9]{64}$/);
  assert.throws(() => planRewards({evidence: [{...evidence[0], network: 'mainnet'}], policy, now}), /EVIDENCE_NETWORK_MISMATCH/);
  assert.throws(() => planRewards({evidence, policy: {...policy, minProofs: 0}, now}), /INVALID_REWARD_POLICY/);
});
