import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {isDigest} from '../protocol/integrity.js';
import {validPayoutAddress,verifyPayoutAddress} from '../protocol/payout-address.js';

const API_MAINNET = 'https://api.kaspa.org';
const API_TESTNET = 'https://api-tn10.kaspa.org';
const API = API_MAINNET;
const defaultApi = network => network === 'mainnet' ? API_MAINNET : API_TESTNET;
const fields = 'protocol,version,network,generatedAt,policyHash,poolAddress,totalSompi,payouts,note'.split(',');

function amount(value) {
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) throw Error('INVALID_AMOUNT');
  return BigInt(value);
}

async function addressBalance(address, apiBase, fetchImpl) {
  const response = await fetchImpl(apiBase.replace(/\/$/, '') + '/addresses/' + encodeURIComponent(address) + '/balance');
  if (!response.ok) throw Error('BALANCE_LOOKUP_FAILED');
  const body = await response.json();
  if (body?.address !== address || typeof body.balance !== 'number' || !Number.isFinite(body.balance) || body.balance < 0) throw Error('INVALID_BALANCE_RESPONSE');
  return BigInt(Math.trunc(body.balance));
}

async function previousTransaction(txId, apiBase, fetchImpl, cache) {
  if (!cache.has(txId)) {
    const response = await fetchImpl(apiBase.replace(/\/$/, '') + '/transactions/' + txId);
    if (!response.ok) throw Error('SOURCE_TRANSACTION_NOT_FOUND');
    cache.set(txId, await response.json());
  }
  return cache.get(txId);
}

async function inputAddresses(tx, apiBase, fetchImpl, cache) {
  const sources = new Set();
  for (const input of tx.inputs || []) {
    const index = typeof input?.previous_outpoint_index === 'string' && /^[0-9]+$/.test(input.previous_outpoint_index)
      ? Number(input.previous_outpoint_index) : input?.previous_outpoint_index;
    if (!input || !isDigest(input.previous_outpoint_hash) || !Number.isSafeInteger(index) || index < 0) throw Error('INVALID_TRANSACTION_INPUT');
    const previous = await previousTransaction(input.previous_outpoint_hash, apiBase, fetchImpl, cache);
    const output = Array.isArray(previous.outputs) ? previous.outputs[index] : null;
    if (!output || typeof output.script_public_key_address !== 'string') throw Error('INVALID_TRANSACTION_INPUT');
    sources.add(output.script_public_key_address);
  }
  if (!sources.size) throw Error('PAYMENT_WITHOUT_INPUTS');
  return sources;
}

export function buildDistribution({plan, attestations, poolAddress, now = Date.now()}) {
  if (!plan || plan.protocol !== 'cellcloud-reward-plan' || plan.version !== 1 ||
      !Array.isArray(plan.nodes) || !plan.nodes.length) throw Error('INVALID_REWARD_PLAN');
  if (!validPayoutAddress(poolAddress, plan.network)) throw Error('INVALID_POOL_ADDRESS');
  const byNode = new Map();
  for (const attestation of attestations || []) {
    const nodeId = attestation?.body?.nodeId;
    if (!isDigest(nodeId) || byNode.has(nodeId)) throw Error('INVALID_PAYOUT_ATTESTATION');
    const body = verifyPayoutAddress(attestation, {networkId: plan.network, nodeId}, {now});
    byNode.set(nodeId, {address: body.address, attestation});
  }
  const addresses = new Set(), payouts = [];
  for (const node of plan.nodes) {
    const item = byNode.get(node.nodeId), address = item?.address;
    if (!address) throw Error('MISSING_PAYOUT_ATTESTATION');
    if (addresses.has(address)) throw Error('DUPLICATE_PAYOUT_ADDRESS');
    addresses.add(address);
    payouts.push({nodeId: node.nodeId, address, amountSompi: amount(node.shareSompi).toString(), txId: null, attestation: item.attestation});
  }
  const total = payouts.reduce((sum, payout) => sum + BigInt(payout.amountSompi), 0n);
  if (total !== amount(plan.distributedSompi)) throw Error('DISTRIBUTION_TOTAL_MISMATCH');
  return {
    protocol: 'cellcloud-distribution', version: 1, network: plan.network, generatedAt: now,
    policyHash: plan.policy?.hash || null, poolAddress, totalSompi: total.toString(), payouts,
    note: 'Public distribution manifest. Fill txId after sending. Verification does not custody or move funds.',
  };
}

export async function verifyDistribution({plan, distribution, fetchImpl = fetch, apiBase, now = Date.now()}) {
  if (!plan || plan.protocol !== 'cellcloud-reward-plan' || plan.version !== 1 || !Array.isArray(plan.nodes)) throw Error('INVALID_REWARD_PLAN');
  apiBase = apiBase || defaultApi(plan.network);
  if (!distribution || Object.keys(distribution).length !== fields.length || !fields.every(key => Object.hasOwn(distribution, key)) ||
      distribution.protocol !== 'cellcloud-distribution' || distribution.version !== 1 ||
      distribution.network !== plan.network) throw Error('INVALID_DISTRIBUTION');
  if (!validPayoutAddress(distribution.poolAddress, plan.network)) throw Error('INVALID_POOL_ADDRESS');
  if ((plan.policy?.hash || null) !== distribution.policyHash) throw Error('POLICY_HASH_MISMATCH');
  if (!Array.isArray(distribution.payouts) || distribution.payouts.length !== plan.nodes.length) throw Error('DISTRIBUTION_NODE_MISMATCH');
  const expected = new Map(plan.nodes.map(node => [node.nodeId, BigInt(node.shareSompi)]));
  const addresses = new Set(), seen = new Set();
  let total = 0n;
  for (const payout of distribution.payouts) {
    if (!payout || !isDigest(payout.nodeId) || !validPayoutAddress(payout.address, plan.network) ||
        typeof payout.amountSompi !== 'string' || !/^[0-9]+$/.test(payout.amountSompi) ||
        payout.txId !== null && !isDigest(payout.txId) || !payout.attestation) throw Error('INVALID_DISTRIBUTION_PAYOUT');
    if (!expected.has(payout.nodeId) || seen.has(payout.nodeId)) throw Error('DISTRIBUTION_NODE_MISMATCH');
    if (expected.get(payout.nodeId) !== BigInt(payout.amountSompi)) throw Error('DISTRIBUTION_AMOUNT_MISMATCH');
    verifyPayoutAddress(payout.attestation, {networkId: plan.network, nodeId: payout.nodeId, address: payout.address}, {now});
    if (addresses.has(payout.address)) throw Error('DUPLICATE_PAYOUT_ADDRESS');
    seen.add(payout.nodeId);
    addresses.add(payout.address);
    total += BigInt(payout.amountSompi);
  }
  if (total !== amount(distribution.totalSompi) || total !== amount(plan.distributedSompi)) throw Error('DISTRIBUTION_TOTAL_MISMATCH');
  const pending = [], invalid = [], transactions = [], sourceCache = new Map();
  for (const payout of distribution.payouts) {
    if (!payout.txId) { pending.push({nodeId: payout.nodeId, address: payout.address, amountSompi: payout.amountSompi}); continue; }
    try {
      const response = await fetchImpl(apiBase.replace(/\/$/, '') + '/transactions/' + payout.txId);
      if (!response.ok) throw Error('TRANSACTION_NOT_FOUND');
      const tx = await response.json();
      if (tx.transaction_id !== payout.txId || tx.is_accepted !== true || !Array.isArray(tx.outputs)) throw Error('TRANSACTION_NOT_ACCEPTED');
      const paid = tx.outputs
        .filter(output => output.script_public_key_address === payout.address)
        .reduce((sum, output) => sum + BigInt(output.amount), 0n);
      if (paid !== BigInt(payout.amountSompi)) throw Error('PAYOUT_AMOUNT_MISMATCH');
      const sources = await inputAddresses(tx, apiBase, fetchImpl, sourceCache);
      if (!sources.has(distribution.poolAddress)) throw Error('PAYOUT_NOT_FROM_POOL');
      transactions.push({
        nodeId: payout.nodeId, txId: payout.txId, address: payout.address,
        amountSompi: payout.amountSompi, acceptingBlockHash: tx.accepting_block_hash || null,
        sourceFromPool: true,
      });
    } catch (error) {
      invalid.push({nodeId: payout.nodeId, txId: payout.txId, error: error.message});
    }
  }
  const balances = [], minimum = plan.policy?.minPayoutBalanceSompi ? BigInt(plan.policy.minPayoutBalanceSompi) : null;
  if (minimum) for (const payout of distribution.payouts) {
    try {
      const balance = await addressBalance(payout.address, apiBase, fetchImpl);
      const ok = balance >= minimum;
      balances.push({nodeId: payout.nodeId, address: payout.address, balanceSompi: balance.toString(), minimumSompi: minimum.toString(), ok});
      if (!ok) invalid.push({nodeId: payout.nodeId, error: 'PAYOUT_BALANCE_BELOW_MINIMUM'});
    } catch (error) {
      invalid.push({nodeId: payout.nodeId, error: error.message});
    }
  }
  return {
    protocol: 'cellcloud-distribution-report', version: 1, checkedAt: now, network: plan.network,
    poolAddress: distribution.poolAddress, totalSompi: total.toString(),
    paidSompi: transactions.reduce((sum, row) => sum + BigInt(row.amountSompi), 0n).toString(),
    ok: pending.length === 0 && invalid.length === 0,
    pending, invalid, transactions, balances,
  };
}

export async function verifyReserves({address, network = 'testnet-10', apiBase, fetchImpl = fetch, now = Date.now()}) {
  if (!validPayoutAddress(address, network)) throw Error('INVALID_POOL_ADDRESS');
  apiBase = apiBase || defaultApi(network);
  const response = await fetchImpl(apiBase.replace(/\/$/, '') + '/addresses/' + encodeURIComponent(address) + '/balance');
  if (!response.ok) throw Error('RESERVE_LOOKUP_FAILED');
  const body = await response.json();
  if (body?.address !== address || !Number.isSafeInteger(body.balance) || body.balance < 0) throw Error('INVALID_RESERVE_RESPONSE');
  return {protocol: 'cellcloud-reserve-check', version: 1, network, address, balanceSompi: String(body.balance), checkedAt: now};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const values = name => args.flatMap((arg, index) => arg === name ? [args[index + 1]] : []).filter(Boolean);
  const flag = name => values(name)[0];
  const unknown = args.filter(arg => arg.startsWith('--') && !['--plan', '--attestation', '--pool', '--out', '--distribution', '--api', '--address', '--network'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_DISTRIBUTION_FLAG: ' + unknown.join(','));
  if (command === 'build') {
    const planFile = flag('--plan'), poolAddress = flag('--pool');
    if (!planFile || !poolAddress) throw Error('Usage: node peer/distribution.mjs build --plan PLAN --attestation FILE... --pool ADDRESS [--out FILE]');
    const plan = JSON.parse(await fs.readFile(planFile, 'utf8'));
    const attestations = [];
    for (const file of values('--attestation')) attestations.push(JSON.parse(await fs.readFile(file, 'utf8')));
    const distribution = buildDistribution({plan, attestations, poolAddress});
    const text = JSON.stringify(distribution, null, 2) + '\n';
    if (flag('--out')) await fs.writeFile(flag('--out'), text, 'utf8');
    else console.log(text.trimEnd());
  } else if (command === 'verify') {
    const planFile = flag('--plan'), distributionFile = flag('--distribution');
    if (!planFile || !distributionFile) throw Error('Usage: node peer/distribution.mjs verify --plan PLAN --distribution FILE [--api URL]');
    const plan = JSON.parse(await fs.readFile(planFile, 'utf8'));
    const distribution = JSON.parse(await fs.readFile(distributionFile, 'utf8'));
    const report = await verifyDistribution({plan, distribution, apiBase: flag('--api')});
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } else if (command === 'reserves') {
    const address = flag('--address');
    if (!address) throw Error('Usage: node peer/distribution.mjs reserves --address ADDRESS [--network testnet-10] [--api URL]');
    console.log(JSON.stringify(await verifyReserves({address, network: flag('--network') || 'testnet-10', apiBase: flag('--api')}), null, 2));
  } else {
    throw Error('Usage: node peer/distribution.mjs <build|verify|reserves> ...');
  }
}
