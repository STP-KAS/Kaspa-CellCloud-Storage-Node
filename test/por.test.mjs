import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {N,CELL} from '../protocol/codec.js';
import {hash,merkle,utf8} from '../protocol/integrity.js';
import {porIndices,porPositions,signPorReceipt,verifyPorReceipt} from '../protocol/por.js';
import {ReplicaData} from '../peer/replica-data.mjs';

const secret=hexToBytes('31'.repeat(32));
const publicKey=bytesToHex(ed25519.getPublicKey(secret));
const nodeId=hash(hexToBytes(publicKey));
const manifestId=hash('manifest');
const transactionId=hash('transaction');
const nonce=hash('nonce');
const now=Date.now();

const bytes=new Map(),stripes=[];
for(let stripeIndex=0;stripeIndex<2;stripeIndex++){
 const digests=[];
 for(let shard=0;shard<N;shard++){
  const value=utf8('cell-'+stripeIndex+'-'+shard);
  const digest=hash(value);
  digests.push(digest);bytes.set(stripeIndex*N+shard,value);
 }
 stripes.push({digests,root:merkle(digests)});
}
const metadata={entries:[{stripes}],merkleRoot:merkle(stripes.map(stripe=>stripe.root)),sizeBytes:1};
const expected={networkId:'testnet-10',nodeId,manifestId,transactionId,merkleRoot:metadata.merkleRoot,nonce};
const store={network:'testnet-10',nodeId,publicKey,secret,now:()=>now};

test('a challenge picks deterministic distinct cells',()=>{
 const indices=porIndices(nonce,manifestId,N*2);
 assert.equal(indices.length,4);
 assert.equal(new Set(indices).size,4);
 assert.deepEqual(indices,[...indices].sort((a,b)=>a-b));
 assert.deepEqual(porIndices(nonce,manifestId,N*2),indices);
 assert.notDeepEqual(porIndices(hash('other'),manifestId,N*2),indices);
});

test('positions carry valid Merkle paths to the publication root',()=>{
 const positions=porPositions(metadata,manifestId,nonce);
 assert.equal(positions.length,4);
 for(const position of positions)assert.equal(hash(bytes.get(position.index)),position.digest);
 const samples=positions.map(({index,digest,root,proof,stripeProof})=>({index,digest,root,proof,stripeProof}));
 const receipt=signPorReceipt(store,{manifestId,transactionId,merkleRoot:metadata.merkleRoot,checkedAt:now,nonce,cells:N*2,samples});
 const body=verifyPorReceipt(receipt,expected,{now,bytes});
 assert.equal(body.cells,N*2);
 assert.equal(body.samples.length,4);
});

test('a tampered sample or wrong nonce is rejected',()=>{
 const positions=porPositions(metadata,manifestId,nonce);
 const samples=positions.map(({index,digest,root,proof,stripeProof})=>({index,digest,root,proof,stripeProof}));
 const receipt=signPorReceipt(store,{manifestId,transactionId,merkleRoot:metadata.merkleRoot,checkedAt:now,nonce,cells:N*2,samples});
 const tampered=structuredClone(receipt);tampered.body.samples[0].index=(tampered.body.samples[0].index+1)%(N*2);
 assert.throws(()=>verifyPorReceipt(tampered,expected,{now,bytes}),/INVALID_POR_RECEIPT/);
 assert.throws(()=>verifyPorReceipt(receipt,{...expected,nonce:hash('other')},{now,bytes}),/INVALID_POR_RECEIPT/);
});

test('returned bytes must hash to the sampled digest',()=>{
 const positions=porPositions(metadata,manifestId,nonce);
 const samples=positions.map(({index,digest,root,proof,stripeProof})=>({index,digest,root,proof,stripeProof}));
 const receipt=signPorReceipt(store,{manifestId,transactionId,merkleRoot:metadata.merkleRoot,checkedAt:now,nonce,cells:N*2,samples});
 const corrupted=new Map(bytes);corrupted.set(positions[0].index,utf8('wrong'));
 assert.throws(()=>verifyPorReceipt(receipt,expected,{now,bytes:corrupted}),/INVALID_POR_RECEIPT/);
});

test('a proof expires',()=>{
 const positions=porPositions(metadata,manifestId,nonce);
 const samples=positions.map(({index,digest,root,proof,stripeProof})=>({index,digest,root,proof,stripeProof}));
 const receipt=signPorReceipt(store,{manifestId,transactionId,merkleRoot:metadata.merkleRoot,checkedAt:now,nonce,cells:N*2,samples});
 assert.throws(()=>verifyPorReceipt(receipt,expected,{now:now+120001,bytes}),/POR_RECEIPT_EXPIRED/);
});

test('the node reads the challenged cells and returns a verifiable receipt',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-por-'));
 await fs.mkdir(path.join(root,'cells'));
 const cellBytes=new Map(),nodeStripes=[];
 for(let stripeIndex=0;stripeIndex<2;stripeIndex++){
  const digests=[];
  for(let shard=0;shard<N;shard++){
   const value=new Uint8Array(CELL);value.fill(stripeIndex*N+shard+1);
   digests.push(hash(value));cellBytes.set(stripeIndex*N+shard,value);
  }
  nodeStripes.push({digests,root:merkle(digests)});
 }
 const nodeMeta={entries:[{stripes:nodeStripes}],merkleRoot:merkle(nodeStripes.map(stripe=>stripe.root)),sizeBytes:1};
 const nodeNonce=hash('node-nonce'),positions=porPositions(nodeMeta,manifestId,nodeNonce);
 for(const position of positions)await fs.writeFile(path.join(root,'cells',position.digest),cellBytes.get(position.index));
 const nodeStore={
  network:'testnet-10',nodeId,publicKey,secret,now:()=>now,
  job:()=>({id:manifestId,transactionId}),publication:()=>({}),metadata:()=>nodeMeta,
  base:(...parts)=>path.join(root,...parts),
 };
 const result=await new ReplicaData(nodeStore).por({manifestId,nonce:nodeNonce});
 assert.equal(result.cells.length,4);
 const received=new Map();
 for(const cell of result.cells)received.set(cell.index,new Uint8Array(Buffer.from(cell.bytes,'base64')));
 const body=verifyPorReceipt(result.receipt,{...expected,nonce:nodeNonce,merkleRoot:nodeMeta.merkleRoot},{now,bytes:received});
 assert.equal(body.cells,N*2);
 assert.equal(body.samples.length,4);
});
