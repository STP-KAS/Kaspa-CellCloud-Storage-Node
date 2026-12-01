import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {verifyRetentionReceipt} from '../protocol/retention-receipt.js';
import {verifyPorReceipt} from '../protocol/por.js';
import {canonicalJson,hash} from '../protocol/integrity.js';

const HOUR = 3600000;
const MAX_PROOFS_PER_NODE = 288;

export function validatePolicy(policy) {
  if (!policy || policy.version !== 1 || policy.network !== 'testnet-10') throw Error('INVALID_REWARD_POLICY');
  if (typeof policy.windowHours !== 'number' || !Number.isFinite(policy.windowHours) || policy.windowHours < 1 || policy.windowHours > 8760) throw Error('INVALID_REWARD_POLICY');
  if (!Number.isSafeInteger(policy.minProofs) || policy.minProofs < 1 || policy.minProofs > 100000) throw Error('INVALID_REWARD_POLICY');
  if (!Number.isSafeInteger(policy.maxProofsPerNode) || policy.maxProofsPerNode < policy.minProofs || policy.maxProofsPerNode > 100000) throw Error('INVALID_REWARD_POLICY');
  if (policy.poolSompi !== undefined && !/^[1-9][0-9]*$/.test(policy.poolSompi)) throw Error('INVALID_REWARD_POLICY');
  if (policy.minPayoutBalanceSompi !== undefined && !/^[1-9][0-9]*$/.test(policy.minPayoutBalanceSompi)) throw Error('INVALID_REWARD_POLICY');
  return policy;
}

function verify(receipt, file, nodeId) {
  const body = receipt?.body;
  if (!body) throw Error('INVALID_EVIDENCE_RECEIPT');
  const expected = {
    networkId: file.network, nodeId, manifestId: file.manifestId,
    transactionId: file.transactionId, merkleRoot: file.merkleRoot,
  };
  const now = Date.now();
  if (body.protocol === 'cellcloud-retention-receipt') return verifyRetentionReceipt(receipt, expected, {now, maxAge: Infinity});
  if (body.protocol === 'cellcloud-por-receipt') return verifyPorReceipt(receipt, expected, {now, maxAge: Infinity});
  throw Error('INVALID_EVIDENCE_PROTOCOL');
}

export function planRewards({evidence, poolSompi, windowMs, now = Date.now(), policy} = {}) {
  if (!Array.isArray(evidence) || !evidence.length) throw Error('EVIDENCE_REQUIRED');
  const rules = policy ? validatePolicy(policy) : null;
  if (rules) {
    windowMs = rules.windowHours * HOUR;
    poolSompi = poolSompi ?? rules.poolSompi;
  }
  if (windowMs === undefined) windowMs = 24 * HOUR;
  const pool = BigInt(poolSompi);
  if (pool <= 0n) throw Error('INVALID_REWARD_POOL');
  if (!Number.isSafeInteger(windowMs) || windowMs < 60000) throw Error('INVALID_REWARD_WINDOW');
  const from = now - windowMs, seen = new Set(), nodes = new Map(), rejected = [];
  let network = rules?.network || null;
  for (const file of evidence) {
    if (!file || file.protocol !== 'cellcloud-retention-evidence' || ![1, 2].includes(file.version)) throw Error('INVALID_EVIDENCE_FILE');
    if (rules && file.network !== rules.network) throw Error('EVIDENCE_NETWORK_MISMATCH');
    if (!network) network = file.network;
    else if (file.network !== network) throw Error('EVIDENCE_NETWORK_MISMATCH');
    const list = file.version === 2 ? [...(file.retention || []), ...(file.por || [])] : (file.nodes || []);
    if (!Array.isArray(list)) throw Error('INVALID_EVIDENCE_FILE');
    for (const item of list) {
      try {
        const body = verify(item?.receipt, file, item?.nodeId);
        if (body.checkedAt < from || body.checkedAt > now + 1000) throw Error('OUTSIDE_REWARD_WINDOW');
        const key = body.nodeId + ':' + body.manifestId + ':' + body.nonce;
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = nodes.get(body.nodeId) || {nodeId: body.nodeId, proofs: 0, cells: 0, lastCheckedAt: 0};
        entry.proofs += 1;
        entry.cells = Math.max(entry.cells, body.cells);
        entry.lastCheckedAt = Math.max(entry.lastCheckedAt, body.checkedAt);
        nodes.set(body.nodeId, entry);
      } catch (error) {
        rejected.push({nodeId: item?.nodeId || null, error: error.message});
      }
    }
  }
  const cap = rules ? rules.maxProofsPerNode : Math.min(MAX_PROOFS_PER_NODE, Math.max(1, Math.ceil(windowMs / 300000)));
  const minProofs = rules ? rules.minProofs : 1, excluded = [], eligible = [];
  for (const entry of nodes.values()) {
    if (entry.proofs < minProofs) excluded.push({nodeId: entry.nodeId, proofs: entry.proofs, reason: 'BELOW_MIN_PROOFS'});
    else eligible.push({...entry, weight: Math.min(entry.proofs, cap)});
  }
  const totalWeight = eligible.reduce((sum, entry) => sum + entry.weight, 0);
  if (!totalWeight) throw Error('NO_VALID_PROOFS');
  let distributed = 0n;
  const paid = eligible.map(entry => {
    const share = pool * BigInt(entry.weight) / BigInt(totalWeight);
    distributed += share;
    return {...entry, shareSompi: share.toString()};
  }).sort((a, b) => Number(BigInt(b.shareSompi) - BigInt(a.shareSompi)));
  return {
    protocol: 'cellcloud-reward-plan', version: 1, generatedAt: now,
    network,
    window: {from, to: now, milliseconds: windowMs},
    poolSompi: pool.toString(), distributedSompi: distributed.toString(),
    remainderSompi: (pool - distributed).toString(),
    capPerNode: cap, minProofs,
    policy: rules ? {...rules, hash: hash(canonicalJson(rules))} : null,
    note: 'Dry-run plan from signed proofs. It does not move funds, reserve KAS or guarantee a payout.',
    nodes: paid, excluded, rejected,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const values = name => args.flatMap((arg, index) => arg === name ? [args[index + 1]] : []).filter(Boolean);
  const unknown = args.filter(arg => arg.startsWith('--') && !['--evidence', '--ledger', '--policy', '--pool', '--window-hours'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_REWARD_FLAG: ' + unknown.join(','));
  const files = values('--evidence'), ledgers = values('--ledger');
  if (!files.length && !ledgers.length) throw Error('EVIDENCE_REQUIRED');
  const policyFile = values('--policy')[0];
  const policy = policyFile ? JSON.parse(await fs.readFile(policyFile, 'utf8')) : null;
  if (policy && values('--window-hours').length) throw Error('POLICY_WINDOW_CONFLICT');
  const pool = values('--pool')[0] || policy?.poolSompi;
  if (!/^[1-9][0-9]*$/.test(pool || '')) throw Error('INVALID_REWARD_POOL');
  const hours = Number(values('--window-hours')[0] || 24);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) throw Error('INVALID_REWARD_WINDOW');
  const evidence = [];
  for (const file of files) evidence.push(JSON.parse(await fs.readFile(file, 'utf8')));
  for (const ledger of ledgers) {
    for (const line of (await fs.readFile(ledger, 'utf8')).split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.ok !== true || !row.receipt) continue;
      evidence.push({
        protocol: 'cellcloud-retention-evidence', version: 2, network: row.network,
        manifestId: row.manifestId, transactionId: row.transactionId, merkleRoot: row.merkleRoot,
        retention: [], por: [{nodeId: row.nodeId, receipt: row.receipt}],
      });
    }
  }
  if (!evidence.length) throw Error('NO_VALID_PROOFS');
  console.log(JSON.stringify(planRewards({evidence, poolSompi: pool, windowMs: Math.round(hours * HOUR), policy}), null, 2));
}
