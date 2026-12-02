import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {canonicalJson,hash,isDigest} from '../protocol/integrity.js';
import {validatePolicy} from './rewards.mjs';
import {buildDistribution,verifyDistribution} from './distribution.mjs';

const FILES = ['plan.json', 'distribution.json', 'preflight.json', 'README.md'];

function readme(preflight) {
  return `# CellCloud Testnet-10 round

- Round: \`${preflight.roundId}\`
- Network: \`${preflight.network}\`
- Pool: \`${preflight.poolAddress}\`
- Total: \`${preflight.totalSompi}\` sompi
- Payouts: ${preflight.pending} pending

## Checklist

1. Fund the pool address with at least the total amount plus fees.
2. Send one payout per line in \`distribution.json\` and fill its \`txId\`.
3. Run \`node peer/round.mjs verify --dir . --write\`.
4. Publish \`policy.json\`, \`plan.json\`, \`distribution.json\` and \`report.json\`.
5. Keep a dispute window before treating the round as final.

No private key is stored in this directory. The distributor sends the KAS.
`;
}

export async function prepareRound({plan, attestations, poolAddress, policy, outDir, now = Date.now()}) {
  if (policy) validatePolicy(policy);
  const distribution = buildDistribution({plan, attestations, poolAddress, now});
  const directory = path.resolve(outDir);
  await fs.mkdir(directory, {recursive: true});
  for (const name of FILES) {
    try { await fs.access(path.join(directory, name)); throw Error('ROUND_DIRECTORY_NOT_EMPTY'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const write = (name, value) => fs.writeFile(path.join(directory, name), JSON.stringify(value, null, 2) + '\n', 'utf8');
  await write('plan.json', plan);
  if (policy) await write('policy.json', policy);
  await fs.mkdir(path.join(directory, 'attestations'), {recursive: true});
  for (const attestation of attestations) await write(path.join('attestations', attestation.body.nodeId + '.json'), attestation);
  await write('distribution.json', distribution);
  const planHash = hash(canonicalJson(plan)), distributionHash = hash(canonicalJson(distribution));
  const preflight = {
    protocol: 'cellcloud-round-preflight', version: 1,
    roundId: hash(canonicalJson({planHash, distributionHash, now})),
    createdAt: now, network: plan.network, planHash, distributionHash,
    policyHash: distribution.policyHash, poolAddress, totalSompi: distribution.totalSompi,
    pending: distribution.payouts.length, ok: true,
    note: 'Attestations and manifest verified. No funds moved. Fill txId after sending.',
  };
  await write('preflight.json', preflight);
  await fs.writeFile(path.join(directory, 'README.md'), readme(preflight), 'utf8');
  return {directory, preflight};
}

export async function verifyRound({dir, fetchImpl = fetch, apiBase, now = Date.now(), write = false}) {
  const directory = path.resolve(dir);
  const plan = JSON.parse(await fs.readFile(path.join(directory, 'plan.json'), 'utf8'));
  const distribution = JSON.parse(await fs.readFile(path.join(directory, 'distribution.json'), 'utf8'));
  const report = await verifyDistribution({plan, distribution, fetchImpl, apiBase, now});
  if (write) await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return report;
}

function kas(amountSompi) {
  const value = BigInt(amountSompi), whole = value / 100000000n, fraction = (value % 100000000n).toString().padStart(8, '0');
  return whole.toString() + '.' + fraction;
}

export async function exportRound({dir, out} = {}) {
  const directory = path.resolve(dir);
  const distribution = JSON.parse(await fs.readFile(path.join(directory, 'distribution.json'), 'utf8'));
  const lines = ['nodeId,address,amountSompi,amountKas,txId'];
  for (const payout of distribution.payouts) lines.push([payout.nodeId, payout.address, payout.amountSompi, kas(payout.amountSompi), payout.txId || ''].join(','));
  const target = path.resolve(out || path.join(directory, 'payouts.csv'));
  await fs.writeFile(target, lines.join('\n') + '\n', 'utf8');
  return {file: target, payouts: distribution.payouts.length};
}

export async function markPaid({dir, nodeId, txId, fetchImpl = fetch, apiBase, now = Date.now()} = {}) {
  if (!isDigest(nodeId) || !isDigest(txId)) throw Error('INVALID_PAYMENT_REFERENCE');
  const directory = path.resolve(dir);
  const plan = JSON.parse(await fs.readFile(path.join(directory, 'plan.json'), 'utf8'));
  const distribution = JSON.parse(await fs.readFile(path.join(directory, 'distribution.json'), 'utf8'));
  const payout = distribution.payouts.find(row => row.nodeId === nodeId);
  if (!payout) throw Error('PAYOUT_NOT_FOUND');
  const next = structuredClone(distribution);
  next.payouts.find(row => row.nodeId === nodeId).txId = txId;
  const report = await verifyDistribution({plan, distribution: next, fetchImpl, apiBase, now});
  if (!report.ok) return {written: false, report};
  await fs.writeFile(path.join(directory, 'distribution.json'), JSON.stringify(next, null, 2) + '\n', 'utf8');
  await fs.writeFile(path.join(directory, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  return {written: true, report};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  const values = name => args.flatMap((arg, index) => arg === name ? [args[index + 1]] : []).filter(Boolean);
  const flag = name => values(name)[0];
  const unknown = args.filter(arg => arg.startsWith('--') && !['--plan', '--attestation', '--pool', '--policy', '--out', '--dir', '--api', '--write', '--node', '--txid'].includes(arg));
  if (unknown.length) throw Error('UNKNOWN_ROUND_FLAG: ' + unknown.join(','));
  if (command === 'prepare') {
    const planFile = flag('--plan'), poolAddress = flag('--pool'), outDir = flag('--out');
    if (!planFile || !poolAddress || !outDir) throw Error('Usage: node peer/round.mjs prepare --plan PLAN --attestation FILE... --pool ADDRESS --out DIR [--policy FILE]');
    const plan = JSON.parse(await fs.readFile(planFile, 'utf8'));
    const policyFile = flag('--policy');
    const policy = policyFile ? JSON.parse(await fs.readFile(policyFile, 'utf8')) : null;
    const attestations = [];
    for (const file of values('--attestation')) attestations.push(JSON.parse(await fs.readFile(file, 'utf8')));
    const result = await prepareRound({plan, attestations, poolAddress, policy, outDir});
    console.log(JSON.stringify({event: 'round-prepared', ...result.preflight, directory: result.directory}, null, 2));
  } else if (command === 'verify' || command === 'status') {
    const dir = flag('--dir');
    if (!dir) throw Error('Usage: node peer/round.mjs ' + command + ' --dir DIR [--api URL]' + (command === 'verify' ? ' [--write]' : ''));
    const report = await verifyRound({dir, apiBase: flag('--api'), write: command === 'verify' && args.includes('--write')});
    console.log(JSON.stringify(report, null, 2));
    if (command === 'verify' && !report.ok) process.exitCode = 1;
  } else if (command === 'export') {
    const dir = flag('--dir');
    if (!dir) throw Error('Usage: node peer/round.mjs export --dir DIR [--out FILE]');
    console.log(JSON.stringify({event: 'round-exported', ...(await exportRound({dir, out: flag('--out')}))}));
  } else if (command === 'mark-paid') {
    const dir = flag('--dir'), nodeId = flag('--node'), txId = flag('--txid');
    if (!dir || !nodeId || !txId) throw Error('Usage: node peer/round.mjs mark-paid --dir DIR --node NODE_ID --txid TX_ID [--api URL]');
    const result = await markPaid({dir, nodeId, txId, apiBase: flag('--api')});
    console.log(JSON.stringify(result.report, null, 2));
    if (!result.written || !result.report.ok) process.exitCode = 1;
  } else {
    throw Error('Usage: node peer/round.mjs <prepare|verify|status|export|mark-paid> ...');
  }
}
