import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomBytes} from 'node:crypto';
import WebSocket from 'ws';
import {PeerClient} from '../src/peer-client.js';
import {validateManifest} from '../protocol/manifest.js';
import {verifyPorReceipt} from '../protocol/por.js';
import {isDigest} from '../protocol/integrity.js';

const MAX_TARGETS = 64, MAX_PUBLICATIONS = 128;

function httpsOrLocal(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) throw Error('INVALID_MONITOR_ORIGIN');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw Error('INVALID_MONITOR_ORIGIN');
  return url.origin;
}

export function validateMonitorConfig(config) {
  if (!config || config.version !== 1 || config.network !== 'testnet-10') throw Error('INVALID_MONITOR_CONFIG');
  if (!Number.isSafeInteger(config.intervalMs) || config.intervalMs < 60000 || config.intervalMs > 3600000) throw Error('INVALID_MONITOR_INTERVAL');
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 60000) throw Error('INVALID_MONITOR_TIMEOUT');
  if (typeof config.ledger !== 'string' || !config.ledger.trim() || config.ledger.length > 512) throw Error('INVALID_MONITOR_LEDGER');
  const origin = httpsOrLocal(config.origin || 'https://kaspacell.cloud');
  if (!Array.isArray(config.targets) || !config.targets.length || config.targets.length > MAX_TARGETS) throw Error('INVALID_MONITOR_TARGETS');
  const targets = config.targets.map(target => {
    if (!target || typeof target.url !== 'string' || !isDigest(target.nodeId) ||
        !Array.isArray(target.manifestIds) || !target.manifestIds.length ||
        target.manifestIds.length > MAX_PUBLICATIONS || !target.manifestIds.every(isDigest)) throw Error('INVALID_MONITOR_TARGET');
    return {url: target.url, nodeId: target.nodeId, manifestIds: [...new Set(target.manifestIds)]};
  });
  return {version: 1, network: 'testnet-10', origin, intervalMs: config.intervalMs, timeoutMs: config.timeoutMs, ledger: path.resolve(config.ledger), targets};
}

function defaultClientFactory({url, pin, network, secureContext, timeoutMs, origin}) {
  return new PeerClient({
    url, pin, network, secureContext, timeoutMs,
    socketFactory: value => new WebSocket(value, {headers: {Origin: origin}, maxPayload: 20 * 1024 ** 2}),
  });
}

export async function monitorOnce({config, now = Date.now, clientFactory = defaultClientFactory, append = null}) {
  const settings = validateMonitorConfig(config);
  const lines = [];
  for (const target of settings.targets) {
    for (const manifestId of target.manifestIds) {
      const at = now(), line = {at, network: settings.network, nodeId: target.nodeId, url: target.url, manifestId, ok: false};
      let stage = 'connect';
      const client = clientFactory({
        url: target.url, pin: target.nodeId, network: settings.network,
        secureContext: target.url.startsWith('wss:'), timeoutMs: settings.timeoutMs, origin: settings.origin,
      });
      try {
        await client.connect();
        stage = 'manifest';
        const publication = await client.request('manifest', {manifestId});
        if (publication?.state !== 'CONFIRMED' || !isDigest(publication.transactionId)) throw Error('PUBLICATION_NOT_CONFIRMED');
        const metadata = validateManifest(publication.manifest, manifestId);
        const nonce = randomBytes(32).toString('hex');
        stage = 'por';
        const result = await client.request('por', {manifestId, nonce});
        if (!result || !Array.isArray(result.cells) || !result.receipt) throw Error('INVALID_POR_RESPONSE');
        const bytes = new Map();
        for (const cell of result.cells) {
          if (!Number.isSafeInteger(cell.index) || typeof cell.bytes !== 'string') throw Error('INVALID_POR_RESPONSE');
          bytes.set(cell.index, new Uint8Array(Buffer.from(cell.bytes, 'base64')));
        }
        const body = verifyPorReceipt(result.receipt, {
          networkId: settings.network, nodeId: target.nodeId, manifestId,
          transactionId: publication.transactionId, merkleRoot: metadata.merkleRoot, nonce,
        }, {now: now(), bytes});
        Object.assign(line, {
          ok: true, transactionId: publication.transactionId, merkleRoot: metadata.merkleRoot,
          checkedAt: body.checkedAt, cells: body.cells, samples: body.samples.length, receipt: result.receipt,
        });
      } catch (error) {
        line.stage = stage;
        line.error = error.message;
      } finally {
        client.close();
      }
      lines.push(line);
    }
  }
  if (append) await append(lines);
  else {
    await fs.mkdir(path.dirname(settings.ledger), {recursive: true});
    await fs.appendFile(settings.ledger, lines.map(line => JSON.stringify(line) + '\n').join(''), 'utf8');
  }
  return {
    checkedAt: now(), ok: lines.filter(line => line.ok).length, failed: lines.filter(line => !line.ok).length,
    lines,
  };
}

export class PorMonitor {
  constructor({config, log = () => {}, clientFactory} = {}) {
    this.config = validateMonitorConfig(config);
    this.log = log;
    this.clientFactory = clientFactory;
    this.running = false;
  }
  async runOnce() {
    const report = await monitorOnce({config: this.config, clientFactory: this.clientFactory});
    this.log({event: 'por-monitor', checkedAt: report.checkedAt, ok: report.ok, failed: report.failed});
    return report;
  }
  start() {
    if (this.timer) return;
    const tick = () => this.runOnce().catch(error => this.log({event: 'por-monitor-error', code: error.message}));
    tick();
    this.timer = setInterval(tick, this.config.intervalMs);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const index = args.indexOf('--config');
  const configFile = index >= 0 ? args[index + 1] : null;
  const unknown = args.filter((arg, position) => arg.startsWith('--') && arg !== '--config' && arg !== '--once');
  if (!configFile || unknown.length) throw Error('Usage: node peer/por-monitor.mjs --config FILE [--once]');
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
  const monitor = new PorMonitor({config, log: event => console.log(JSON.stringify(event))});
  if (args.includes('--once')) {
    const report = await monitor.runOnce();
    console.log(JSON.stringify({event: 'por-monitor-result', checkedAt: report.checkedAt, ok: report.ok, failed: report.failed}));
  } else {
    monitor.start();
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => monitor.stop());
  }
}
