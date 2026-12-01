import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {NETWORKS,requirePaymentNetwork} from '../protocol/network.js';

const REQUIRED_DOCS = ['docs/AUDIT.md', 'docs/DISTRIBUTION.md', 'docs/REWARDS_POLICY.md', 'docs/ROUND.md', 'docs/POR.md', 'docs/POR_MONITOR.md', 'docs/OPERATOR_NODE.md'];

export async function assessMainnetReadiness({root = path.resolve(import.meta.dirname, '..'), now = Date.now()} = {}) {
  const checks = [];
  const check = (id, ok, detail) => checks.push({id, ok, detail});
  const mainnet = NETWORKS.mainnet;
  check('mainnet-payments-disabled', mainnet.paymentsEnabled === false, 'paymentsEnabled=' + mainnet.paymentsEnabled);
  check('mainnet-pool-unset', mainnet.pool === null, 'pool=' + String(mainnet.pool));
  let gated = false;
  try { requirePaymentNetwork('mainnet'); }
  catch (error) { gated = error.message === 'MAINNET_PAYMENTS_NOT_ENABLED'; }
  check('mainnet-payment-gate', gated, gated ? 'throws MAINNET_PAYMENTS_NOT_ENABLED' : 'gate open');
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'SOURCE_MANIFEST.json'), 'utf8'));
    check('source-manifest-mainnet-disabled', manifest.mainnetPayments === false, 'mainnetPayments=' + manifest.mainnetPayments);
  } catch (error) {
    check('source-manifest-mainnet-disabled', false, error.message);
  }
  for (const doc of REQUIRED_DOCS) {
    try { await fs.access(path.join(root, ...doc.split('/'))); check('doc:' + doc, true, 'present'); }
    catch { check('doc:' + doc, false, 'missing'); }
  }
  const blockers = [
    {id: 'independent-security-audit', status: 'open', note: 'No third-party cryptographic or security audit.'},
    {id: 'reproducible-build', status: 'partial', note: 'Two local builds match bit-for-bit for the same commit, path and toolchain; an independent rebuild is pending.'},
    {id: 'authenticode-signing', status: 'open', note: 'The Windows installer is not Authenticode-signed.'},
    {id: 'sybil-resistance', status: 'partial', note: 'Unique payout addresses and an optional minimum balance raise cost; they do not prevent Sybil.'},
    {id: 'escrow-or-distributor', status: 'partial', note: 'A public distributor and verifier exist; funds remain custodial.'},
    {id: 'abuse-response', status: 'open', note: 'No published response-time commitment or legal process.'},
    {id: 'mainnet-payment-review', status: 'open', note: 'Mainnet RPC, fees, treasury/pool custody and incident response are not reviewed.'},
  ];
  return {
    protocol: 'cellcloud-mainnet-readiness', version: 1, checkedAt: now, network: 'mainnet',
    mainnetPayments: false, codeReady: checks.every(entry => entry.ok), ready: false,
    checks, blockers,
    note: 'This report never enables mainnet. Payments stay disabled until every blocker is closed and the network config is changed deliberately.',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const unknown = process.argv.slice(2).filter(arg => arg.startsWith('--'));
  if (unknown.length) throw Error('UNKNOWN_READINESS_FLAG: ' + unknown.join(','));
  const report = await assessMainnetReadiness();
  console.log(JSON.stringify(report, null, 2));
  if (!report.codeReady) process.exitCode = 1;
}
