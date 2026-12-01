import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {hash,isDigest} from '../protocol/integrity.js';
import {signPayoutAddress,validPayoutAddress} from '../protocol/payout-address.js';
import {readOperatorConfig} from './operator-config.mjs';

export async function attestPayoutAddress({config, address, days = 90, now = Date.now()}) {
  if (!validPayoutAddress(address, config.network)) throw Error('INVALID_PAYOUT_ADDRESS');
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) throw Error('INVALID_ATTESTATION_DAYS');
  const identityPath = path.join(config.data, config.network, 'identity.private.json');
  let identity;
  try { identity = JSON.parse(await fs.readFile(identityPath, 'utf8')); }
  catch (error) { throw Error(error.code === 'ENOENT' ? 'NODE_IDENTITY_NOT_FOUND' : 'NODE_IDENTITY_UNREADABLE'); }
  if (identity?.version !== 1 || !isDigest(identity.secret)) throw Error('INVALID_NODE_IDENTITY');
  const secret = hexToBytes(identity.secret);
  try {
    const publicKey = bytesToHex(ed25519.getPublicKey(secret));
    const store = {network: config.network, nodeId: hash(hexToBytes(publicKey)), publicKey, secret, now: () => now};
    return signPayoutAddress(store, {address, issuedAt: now, expiresAt: now + days * 86400000});
  } finally {
    secret.fill(0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const values = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const unknown = args.filter(arg => arg.startsWith('--') && !['--config', '--address', '--days'].includes(arg));
  const configFile = values('--config'), address = values('--address');
  if (unknown.length || !configFile || !address) throw Error('Usage: node peer/payout.mjs --config FILE --address kaspatest:... [--days 90]');
  const days = Number(values('--days') || 90);
  const config = await readOperatorConfig(configFile);
  const attestation = await attestPayoutAddress({config, address, days});
  console.log(JSON.stringify(attestation, null, 2));
}
