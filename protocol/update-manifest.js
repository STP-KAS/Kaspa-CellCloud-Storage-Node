import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {canonicalJson,isDigest,utf8} from './integrity.js';

// Update signing key. The private key stays offline; only this public key ships.
export const UPDATE_PUBLIC_KEY = '9bd6d782e837a5054f920030fd3f1d923a0b943c9c34d3ef5a8fb33e4d6b6883';
export const UPDATE_PROTOCOL = 'cellcloud-update';
export const UPDATE_CHANNEL = 'windows-testnet';
export const UPDATE_MAX_BYTES = 200 * 1024 * 1024;
const required = 'protocol,version,network,channel,build,release,appVersion,publishedAt,minimumBuild,installer'.split(',');
const optional = 'notes'.split(',');
const installerFields = 'url,bytes,sha256'.split(',');
const message = body => utf8('CellCloud update manifest v1\n' + canonicalJson(body));

export function updateManifestMessage(body) {
  return message(body);
}

export function signUpdateManifest(body, secret) {
  const key = typeof secret === 'string' ? hexToBytes(secret) : secret;
  if (!(key instanceof Uint8Array) || key.length !== 32) throw Error('INVALID_UPDATE_KEY');
  if (!body || typeof body !== 'object') throw Error('INVALID_UPDATE_MANIFEST');
  return {body, signature: bytesToHex(ed25519.sign(message(body), key))};
}

export function verifyUpdateManifest(manifest, {publicKey = UPDATE_PUBLIC_KEY, network = 'testnet-10', channel = UPDATE_CHANNEL, currentBuild = 0, now = Date.now()} = {}) {
  const b = manifest?.body, fail = () => { throw Error('INVALID_UPDATE_MANIFEST'); };
  if (!b || typeof b !== 'object' || Array.isArray(b) || !required.every(key => Object.hasOwn(b, key))) fail();
  const keys = Object.keys(b);
  if (keys.some(key => !required.includes(key) && !optional.includes(key))) fail();
  if (b.protocol !== UPDATE_PROTOCOL || b.version !== 1 || b.network !== network || b.channel !== channel) fail();
  if (!Number.isSafeInteger(b.build) || b.build < 1 || b.build > 1000000) fail();
  if (b.release !== 'windows-testnet.' + b.build) fail();
  if (typeof b.appVersion !== 'string' || !/^0\.2\.0-testnet\.\d{1,7}$/.test(b.appVersion)) fail();
  if (!Number.isSafeInteger(b.publishedAt) || b.publishedAt <= 0 || b.publishedAt > now + 300000) throw Error('UPDATE_MANIFEST_TIME_INVALID');
  if (!Number.isSafeInteger(b.minimumBuild) || b.minimumBuild < 0 || b.minimumBuild > b.build) fail();
  if (b.notes !== undefined && (typeof b.notes !== 'string' || b.notes.length > 4000)) fail();
  const i = b.installer;
  if (!i || typeof i !== 'object' || Array.isArray(i) || Object.keys(i).length !== installerFields.length || !installerFields.every(key => Object.hasOwn(i, key))) fail();
  if (!Number.isSafeInteger(i.bytes) || i.bytes < 1 || i.bytes > UPDATE_MAX_BYTES || !isDigest(i.sha256)) fail();
  let url;
  try { url = new URL(i.url); } catch { fail(); }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash ||
      !url.pathname.startsWith('/bananaishere/Kaspa-CellCloud-Storage-Node/releases/download/windows-testnet.' + b.build + '/') ||
      !url.pathname.endsWith('.exe')) fail();
  if (typeof manifest.signature !== 'string' || !/^[a-f0-9]{128}$/.test(manifest.signature) ||
      !ed25519.verify(hexToBytes(manifest.signature), message(b), hexToBytes(publicKey))) throw Error('UPDATE_SIGNATURE_INVALID');
  if (currentBuild && b.build <= currentBuild) throw Error('UPDATE_NOT_NEWER');
  if (currentBuild && currentBuild < b.minimumBuild) throw Error('UPDATE_REQUIRES_MANUAL_INSTALL');
  return b;
}
