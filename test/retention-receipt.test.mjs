import test from 'node:test';
import assert from 'node:assert/strict';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {hash} from '../protocol/integrity.js';
import {verifyRetentionReceipt} from '../protocol/retention-receipt.js';
import {ReplicaData} from '../peer/replica-data.mjs';

const secret = hexToBytes('11'.repeat(32));
const publicKey = bytesToHex(ed25519.getPublicKey(secret));
const nodeId = hash(hexToBytes(publicKey));
const manifestId = 'ab'.repeat(32);
const transactionId = 'cd'.repeat(32);
const merkleRoot = 'ef'.repeat(32);
const nonce = '12'.repeat(32);
const now = 1_800_000_000_000;

function fixture(placement) {
  let completeCalls = 0;
  const store = {
    network: 'testnet-10', nodeId, publicKey, secret, now: () => now,
    job: () => ({ id: manifestId, transactionId, placement }),
    publication: () => ({}),
    complete: async () => { completeCalls += 1; },
    cellDigests: () => new Set(['01'.repeat(32), '02'.repeat(32)]),
    metadata: () => ({ merkleRoot }),
  };
  return { data: new ReplicaData(store), calls: () => completeCalls };
}

test('a node signs a retention proof after reading its cells', async () => {
  const { data, calls } = fixture(undefined);
  const receipt = await data.retention({ manifestId, nonce });
  const body = verifyRetentionReceipt(receipt, { networkId: 'testnet-10', nodeId, manifestId, transactionId, merkleRoot }, { now, nonce });
  assert.equal(body.complete, true);
  assert.equal(body.cells, 2);
  assert.equal(calls(), 1);
});

test('a placement node signs a partial retention proof for its assigned cells', async () => {
  const { data } = fixture([nodeId, '34'.repeat(32)]);
  const receipt = await data.retention({ manifestId, nonce });
  const body = verifyRetentionReceipt(receipt, { networkId: 'testnet-10', nodeId, manifestId, transactionId, merkleRoot }, { now, nonce });
  assert.equal(body.complete, false);
  assert.equal(body.cells, 2);
});

test('a retention proof is bound to its nonce and expires', async () => {
  const { data } = fixture(undefined);
  const receipt = await data.retention({ manifestId, nonce });
  assert.throws(() => verifyRetentionReceipt(receipt, { networkId: 'testnet-10', nodeId, manifestId, transactionId, merkleRoot }, { now, nonce: '56'.repeat(32) }), /INVALID_RETENTION_RECEIPT/);
  assert.throws(() => verifyRetentionReceipt(receipt, { networkId: 'testnet-10', nodeId, manifestId, transactionId, merkleRoot }, { now: now + 120001, nonce }), /RETENTION_RECEIPT_EXPIRED/);
});
