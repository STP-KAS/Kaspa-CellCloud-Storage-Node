import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {canonicalJson,hash,isDigest,utf8} from './integrity.js';

export const PAYOUT_ATTESTATION_DAYS = 90;
const fields = 'protocol,version,networkId,nodeId,publicKey,address,issuedAt,expiresAt'.split(',');
const message = body => utf8('CellCloud payout address v1\n' + canonicalJson(body));

export function payoutPrefix(network) {
  return network === 'mainnet' ? 'kaspa' : network === 'testnet-10' ? 'kaspatest' : null;
}

export function validPayoutAddress(address, network) {
  const prefix = payoutPrefix(network);
  return typeof address === 'string' && Boolean(prefix) && new RegExp('^' + prefix + ':[a-z0-9]{61,63}$').test(address);
}

export function signPayoutAddress(store, {address, issuedAt = store.now(), expiresAt = issuedAt + PAYOUT_ATTESTATION_DAYS * 86400000}) {
  if (!validPayoutAddress(address, store.network)) throw Error('INVALID_PAYOUT_ADDRESS');
  const body = {
    protocol: 'cellcloud-payout-address', version: 1, networkId: store.network,
    nodeId: store.nodeId, publicKey: store.publicKey, address, issuedAt, expiresAt,
  };
  return {body, signature: bytesToHex(ed25519.sign(message(body), store.secret))};
}

export function verifyPayoutAddress(attestation, expected, {now = Date.now()} = {}) {
  const b = attestation?.body, fail = () => { throw Error('INVALID_PAYOUT_ATTESTATION'); };
  if (!b || Object.keys(b).length !== fields.length || !fields.every(key => Object.hasOwn(b, key)) ||
      b.protocol !== 'cellcloud-payout-address' || b.version !== 1 || b.networkId !== expected.networkId) fail();
  for (const key of ['nodeId', 'publicKey']) if (!isDigest(b[key])) fail();
  if (b.nodeId !== expected.nodeId || hash(hexToBytes(b.publicKey)) !== b.nodeId) fail();
  if (expected.address && b.address !== expected.address) fail();
  if (!validPayoutAddress(b.address, b.networkId)) fail();
  if (!Number.isSafeInteger(b.issuedAt) || !Number.isSafeInteger(b.expiresAt) ||
      b.issuedAt <= 0 || b.expiresAt <= b.issuedAt || b.issuedAt > now + 1000 || b.expiresAt <= now) throw Error('PAYOUT_ATTESTATION_EXPIRED');
  if (typeof attestation.signature !== 'string' || !/^[a-f0-9]{128}$/.test(attestation.signature) ||
      !ed25519.verify(hexToBytes(attestation.signature), message(b), hexToBytes(b.publicKey))) fail();
  return b;
}
