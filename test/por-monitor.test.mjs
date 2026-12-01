import test from 'node:test';
import assert from 'node:assert/strict';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {CELL,K,N} from '../protocol/codec.js';
import {hash,merkle,utf8} from '../protocol/integrity.js';
import {porPositions,signPorReceipt} from '../protocol/por.js';
import {monitorOnce,validateMonitorConfig} from '../peer/por-monitor.mjs';

const secret=hexToBytes('71'.repeat(32));
const publicKey=bytesToHex(ed25519.getPublicKey(secret));
const nodeId=hash(hexToBytes(publicKey));
const transactionId=hash('transaction');
const store={network:'testnet-10',nodeId,publicKey,secret,now:()=>Date.now()};
const cells=new Map(),digests=[];
for(let shard=0;shard<N;shard++){
 const value=utf8('cell-'+shard);
 digests.push(hash(value));cells.set(shard,value);
}
const stripe={length:1,digests,root:merkle(digests)};
const manifest={version:1,cellBytes:CELL,data:K,total:N,mode:'drive',author_pubkey:'aa'.repeat(32),files:[{name:'a.txt',length:1,sha256:hash('file'),stripes:[stripe]}]};
const manifestId=hash(JSON.stringify(manifest));
const config={version:1,network:'testnet-10',origin:'https://kaspacell.cloud',intervalMs:300000,timeoutMs:10000,ledger:'por-ledger.jsonl',targets:[{url:'wss://node.test/peer',nodeId,manifestIds:[manifestId]}]};

function factory({state='CONFIRMED',tx=transactionId,error}={}){
 return () => ({
  async connect(){},
  async request(operation,args){
   if(error)throw Error(error);
   if(operation==='manifest')return {manifest,state,transactionId:tx};
   if(operation==='por'){
    const metadata={entries:[{stripes:[stripe]}],merkleRoot:merkle([stripe.root])};
    const positions=porPositions(metadata,manifestId,args.nonce);
    const samples=positions.map(({index,digest,root,proof,stripeProof})=>({index,digest,root,proof,stripeProof}));
    const receipt=signPorReceipt(store,{manifestId,transactionId:tx,merkleRoot:metadata.merkleRoot,checkedAt:Date.now(),nonce:args.nonce,cells:N,samples});
    return {receipt,cells:positions.map(position=>({index:position.index,bytes:Buffer.from(cells.get(position.index)).toString('base64')}))};
   }
   throw Error('UNKNOWN_OPERATION');
  },
  close(){},
 });
}

test('one monitor pass verifies a node and appends a ledger line',async()=>{
 let appended=null;
 const report=await monitorOnce({config,clientFactory:factory(),append:lines=>{appended=lines;}});
 assert.equal(report.ok,1,JSON.stringify(report.lines));
 assert.equal(report.failed,0);
 assert.equal(appended.length,1);
 assert.equal(appended[0].ok,true);
 assert.equal(appended[0].manifestId,manifestId);
 assert.equal(appended[0].transactionId,transactionId);
 assert.equal(appended[0].receipt.body.protocol,'cellcloud-por-receipt');
});

test('an unconfirmed publication is recorded as a failure',async()=>{
 let appended=null;
 const report=await monitorOnce({config,clientFactory:factory({state:'STAGED'}),append:lines=>{appended=lines;}});
 assert.equal(report.ok,0);
 assert.equal(report.failed,1);
 assert.equal(appended[0].error,'PUBLICATION_NOT_CONFIRMED');
});

test('a changed transaction or node error is recorded',async()=>{
 let appended=null;
 await monitorOnce({config,clientFactory:factory({error:'POR_RATE_LIMIT'}),append:lines=>{appended=lines;}});
 assert.equal(appended[0].error,'POR_RATE_LIMIT');
});

test('the monitor config rejects unsafe or unsupported values',()=>{
 assert.throws(()=>validateMonitorConfig({...config,network:'mainnet'}),/INVALID_MONITOR_CONFIG/);
 assert.throws(()=>validateMonitorConfig({...config,intervalMs:1000}),/INVALID_MONITOR_INTERVAL/);
 assert.throws(()=>validateMonitorConfig({...config,origin:'http://example.com'}),/INVALID_MONITOR_ORIGIN/);
 assert.throws(()=>validateMonitorConfig({...config,targets:[]}),/INVALID_MONITOR_TARGETS/);
});
