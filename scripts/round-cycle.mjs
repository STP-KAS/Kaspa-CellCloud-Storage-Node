import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {monitorOnce} from '../peer/por-monitor.mjs';
import {planRewards} from '../peer/rewards.mjs';
import {prepareRound,exportRound} from '../peer/round.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

function validate(config) {
  if (!config || config.version !== 1 || config.network !== 'testnet-10') throw Error('INVALID_ROUND_CYCLE');
  for (const key of ['ledger', 'policy', 'payouts', 'poolAddress', 'rounds']) {
    if (typeof config[key] !== 'string' || !config[key].trim()) throw Error('INVALID_ROUND_CYCLE');
  }
  if (config.monitorConfig !== undefined && (typeof config.monitorConfig !== 'string' || !config.monitorConfig.trim())) throw Error('INVALID_ROUND_CYCLE');
  return config;
}

async function evidenceFromLedger(file) {
  const rows = (await fs.readFile(file, 'utf8')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  return rows.filter(row => row.ok === true && row.receipt).map(row => ({
    protocol: 'cellcloud-retention-evidence', version: 2, network: row.network,
    manifestId: row.manifestId, transactionId: row.transactionId, merkleRoot: row.merkleRoot,
    retention: [], por: [{nodeId: row.nodeId, receipt: row.receipt}],
  }));
}

async function attestationsFor(directory, nodeIds) {
  const wanted = new Set(nodeIds), found = new Map();
  for (const name of await fs.readdir(directory)) {
    if (!name.endsWith('.json') || name === 'example.json') continue;
    const value = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8'));
    const nodeId = value?.body?.nodeId;
    if (wanted.has(nodeId)) found.set(nodeId, value);
  }
  return found;
}

export async function runRoundCycle({config, now = Date.now(), runMonitor = true, monitor: runMonitorOnce = monitorOnce} = {}) {
  const settings = validate(config);
  const ledger = path.resolve(ROOT, settings.ledger);
  const policy = JSON.parse(await fs.readFile(path.resolve(ROOT, settings.policy), 'utf8'));
  let monitor = null;
  if (runMonitor && settings.monitorConfig) {
    const monitorConfig = JSON.parse(await fs.readFile(path.resolve(ROOT, settings.monitorConfig), 'utf8'));
    monitor = await runMonitorOnce({config: monitorConfig, now: () => now});
  }
  const evidence = await evidenceFromLedger(ledger);
  if (!evidence.length) throw Error('NO_VALID_PROOFS');
  const plan = planRewards({evidence, policy, now});
  const attestations = await attestationsFor(path.resolve(ROOT, settings.payouts), plan.nodes.map(node => node.nodeId));
  const missing = plan.nodes.map(node => node.nodeId).filter(nodeId => !attestations.has(nodeId));
  if (missing.length) return {status: 'missing-attestations', missing, plan};
  const roundId = settings.roundId || new Date(now).toISOString().slice(0, 10);
  let directory = path.join(path.resolve(ROOT, settings.rounds), roundId), suffix = 2;
  while (true) {
    try { await fs.access(directory); directory = path.join(path.resolve(ROOT, settings.rounds), roundId + '-' + suffix++); }
    catch { break; }
  }
  const prepared = await prepareRound({
    plan, policy, attestations: [...attestations.values()],
    poolAddress: settings.poolAddress, outDir: directory, now,
  });
  const exported = await exportRound({dir: directory});
  return {status: 'prepared', directory, preflight: prepared.preflight, export: exported, monitor};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const values = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const unknown = args.filter(arg => arg.startsWith('--') && !['--config', '--no-monitor', '--json'].includes(arg));
  const file = values('--config');
  if (unknown.length || !file) throw Error('Usage: node scripts/round-cycle.mjs --config FILE [--no-monitor] [--json]');
  const config = JSON.parse(await fs.readFile(file, 'utf8'));
  const result = await runRoundCycle({config, runMonitor: !args.includes('--no-monitor')});
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'prepared') process.exitCode = 1;
}
