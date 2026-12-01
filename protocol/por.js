import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {sha256} from '@noble/hashes/sha2.js';
import {canonicalJson,hash,isDigest,merkleProof,utf8,verifyMerkleProof} from './integrity.js';
import {N} from './codec.js';

export const POR_SAMPLES = 4;
export const POR_RECEIPT_AGE = 120000;
const fields = 'protocol,version,networkId,nodeId,publicKey,manifestId,transactionId,merkleRoot,checkedAt,issuedAt,nonce,cells,samples'.split(',');
const message = body => utf8('CellCloud proof of retrievability v1\n' + canonicalJson(body));

export function porIndices(nonce, manifestId, cells, size = POR_SAMPLES) {
  if (!isDigest(nonce) || !isDigest(manifestId) || !Number.isSafeInteger(cells) || cells < 1 || cells > 1000000) throw Error('INVALID_POR_CHALLENGE');
  const take = Math.min(size, cells), chosen = new Set();
  for (let counter = 0; chosen.size < take; counter++) {
    if (counter > take * 4096 + 4096) throw Error('POR_CHALLENGE_FAILED');
    const digest = sha256(utf8('cellcloud-por-v1\n' + nonce + '\n' + manifestId + '\n' + counter));
    chosen.add((((digest[0] << 24) | (digest[1] << 16) | (digest[2] << 8) | digest[3]) >>> 0) % cells);
  }
  return [...chosen].sort((a, b) => a - b);
}

export function porCellCount(metadata) {
  if (!Array.isArray(metadata?.entries)) throw Error('INVALID_POR_MANIFEST');
  return metadata.entries.reduce((sum, entry) => sum + entry.stripes.reduce((count, stripe) => count + stripe.digests.length, 0), 0);
}

export function porPositions(metadata, manifestId, nonce, size = POR_SAMPLES) {
  if (!Array.isArray(metadata?.entries)) throw Error('INVALID_POR_MANIFEST');
  const digests = [], roots = [], stripes = [];
  for (const entry of metadata.entries) for (const stripe of entry.stripes) {
    if (!Array.isArray(stripe.digests) || stripe.digests.length !== N) throw Error('INVALID_POR_MANIFEST');
    stripes.push(stripe);
    roots.push(stripe.root);
    for (const digest of stripe.digests) digests.push(digest);
  }
  const cells = digests.length;
  return porIndices(nonce, manifestId, cells, size).map(index => {
    const stripe = Math.floor(index / N), shard = index % N, item = stripes[stripe];
    if (item.digests[shard] !== digests[index]) throw Error('INVALID_POR_MANIFEST');
    return {
      index, stripe, shard, digest: digests[index], root: item.root,
      proof: merkleProof(item.digests, shard), stripeProof: merkleProof(roots, stripe),
    };
  });
}

export function signPorReceipt(store, {manifestId, transactionId, merkleRoot, checkedAt, nonce, cells, samples}) {
  const body = {
    protocol: 'cellcloud-por-receipt', version: 1, networkId: store.network,
    nodeId: store.nodeId, publicKey: store.publicKey, manifestId, transactionId,
    merkleRoot, checkedAt, issuedAt: store.now(), nonce, cells, samples,
  };
  return {body, signature: bytesToHex(ed25519.sign(message(body), store.secret))};
}

export function verifyPorReceipt(receipt, expected, {now = Date.now(), bytes, maxAge = POR_RECEIPT_AGE} = {}) {
  const b = receipt?.body, fail = () => { throw Error('INVALID_POR_RECEIPT'); };
  if (!b || Object.keys(b).length !== fields.length || !fields.every(key => Object.hasOwn(b, key)) ||
      b.protocol !== 'cellcloud-por-receipt' || b.version !== 1 || b.networkId !== expected.networkId) fail();
  for (const key of ['nodeId', 'publicKey', 'manifestId', 'transactionId', 'merkleRoot', 'nonce']) if (!isDigest(b[key])) fail();
  for (const key of ['nodeId', 'manifestId', 'transactionId', 'merkleRoot']) if (b[key] !== expected[key]) fail();
  if (expected.nonce && b.nonce !== expected.nonce) fail();
  if (hash(hexToBytes(b.publicKey)) !== b.nodeId) fail();
  if (!Number.isSafeInteger(b.cells) || b.cells < 1 || b.cells > 1000000) fail();
  const count = Math.min(POR_SAMPLES, b.cells);
  if (!Array.isArray(b.samples) || b.samples.length !== count) fail();
  const indices = porIndices(b.nonce, b.manifestId, b.cells, count), stripes = Math.ceil(b.cells / N);
  for (let position = 0; position < count; position++) {
    const sample = b.samples[position], proof = sample?.proof, stripeProof = sample?.stripeProof;
    if (!sample || Object.keys(sample).length !== 5 || !isDigest(sample.digest) || !isDigest(sample.root) ||
        sample.index !== indices[position] || !Number.isSafeInteger(sample.index) ||
        !proof || Object.keys(proof).length !== 3 || !stripeProof || Object.keys(stripeProof).length !== 3) fail();
    const stripe = Math.floor(sample.index / N), shard = sample.index % N;
    if (proof.index !== shard || proof.count !== N || stripeProof.index !== stripe || stripeProof.count !== stripes) fail();
    if (!verifyMerkleProof(sample.digest, proof, sample.root) || !verifyMerkleProof(sample.root, stripeProof, b.merkleRoot)) fail();
    if (bytes) {
      const value = bytes instanceof Map ? bytes.get(sample.index) : bytes[sample.index];
      if (!(value instanceof Uint8Array) || hash(value) !== sample.digest) fail();
    }
  }
  if (!Number.isSafeInteger(b.checkedAt) || !Number.isSafeInteger(b.issuedAt) || b.checkedAt <= 0 || b.checkedAt > b.issuedAt || b.issuedAt > now + 1000 || now - b.checkedAt > maxAge) throw Error('POR_RECEIPT_EXPIRED');
  if (typeof receipt.signature !== 'string' || !/^[a-f0-9]{128}$/.test(receipt.signature) || !ed25519.verify(hexToBytes(receipt.signature), message(b), hexToBytes(b.publicKey))) fail();
  return b;
}
