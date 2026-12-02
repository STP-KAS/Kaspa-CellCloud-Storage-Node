import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {hash} from '../protocol/integrity.js';
import {signPayoutAddress,verifyPayoutAddress} from '../protocol/payout-address.js';
import {buildDistribution,verifyDistribution,verifyReserves} from '../peer/distribution.mjs';
import {attestPayoutAddress} from '../peer/payout.mjs';

const now=Date.now();
const addresses=['kaspatest:'+'q'.repeat(61),'kaspatest:'+'r'.repeat(61)];
const poolAddress='kaspatest:'+'p'.repeat(61);

function node(seed,address){
 const secret=hexToBytes(seed.repeat(32)),publicKey=bytesToHex(ed25519.getPublicKey(secret));
 const store={network:'testnet-10',nodeId:hash(hexToBytes(publicKey)),publicKey,secret,now:()=>now};
 return {store,address,attestation:signPayoutAddress(store,{address,issuedAt:now,expiresAt:now+86400000})};
}

const first=node('81',addresses[0]),second=node('82',addresses[1]);
const plan={
 protocol:'cellcloud-reward-plan',version:1,network:'testnet-10',distributedSompi:'900',
 policy:{hash:'ab'.repeat(32)},
 nodes:[{nodeId:first.store.nodeId,shareSompi:'600'},{nodeId:second.store.nodeId,shareSompi:'300'}],
};

function fetcher({amounts={},balances={},dist=distribution,source=poolAddress}={}){
 return async url=>{
  if(url.includes('/addresses/')){
   const address=decodeURIComponent(url.split('/addresses/')[1].split('/balance')[0]);
   return {ok:true,json:async()=>({address,balance:balances[address]??1000})};
  }
  const txId=url.split('/').pop();
  const payout=dist.payouts.find(row=>row.txId===txId);
  if(!payout)return {ok:true,json:async()=>({transaction_id:txId,is_accepted:true,outputs:[{script_public_key_address:source,amount:1000000000000}]})};
  const value=amounts[txId]??payout.amountSompi;
  return {ok:true,json:async()=>({transaction_id:txId,is_accepted:true,accepting_block_hash:'cd'.repeat(32),inputs:[{previous_outpoint_hash:'ee'.repeat(32),previous_outpoint_index:0}],outputs:[{script_public_key_address:payout.address,amount:Number(value)}]})};
 };
}

let distribution;
test('a distribution binds each plan node to a signed payout address',()=>{
 distribution=buildDistribution({plan,attestations:[first.attestation,second.attestation],poolAddress,now});
 assert.equal(distribution.protocol,'cellcloud-distribution');
 assert.equal(distribution.totalSompi,'900');
 assert.equal(distribution.payouts.length,2);
 assert.equal(distribution.payouts[0].address,addresses[0]);
 assert.equal(distribution.policyHash,plan.policy.hash);
 assert.equal(verifyPayoutAddress(distribution.payouts[0].attestation,{networkId:'testnet-10',nodeId:first.store.nodeId,address:addresses[0]},{now}).address,addresses[0]);
});

test('a distribution without every attestation is rejected',()=>{
 assert.throws(()=>buildDistribution({plan,attestations:[first.attestation],poolAddress,now}),/MISSING_PAYOUT_ATTESTATION/);
});

test('two nodes cannot share a payout address',()=>{
 const same=signPayoutAddress(second.store,{address:addresses[0],issuedAt:now,expiresAt:now+86400000});
 assert.throws(()=>buildDistribution({plan,attestations:[first.attestation,same],poolAddress,now}),/DUPLICATE_PAYOUT_ADDRESS/);
});

test('a fully paid distribution verifies against the indexer',async()=>{
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId='12'.repeat(32);
 const report=await verifyDistribution({plan,distribution,apiBase:'https://indexer.test',fetchImpl:fetcher(),now});
 assert.equal(report.ok,true);
 assert.equal(report.paidSompi,'900');
 assert.equal(report.pending.length,0);
 assert.equal(report.invalid.length,0);
 assert.equal(report.transactions.every(row=>row.sourceFromPool),true);
});

test('a payout not funded by the pool is reported',async()=>{
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId='12'.repeat(32);
 const report=await verifyDistribution({plan,distribution,apiBase:'https://indexer.test',fetchImpl:fetcher({source:'kaspatest:'+'z'.repeat(61)}),now});
 assert.equal(report.ok,false);
 assert.equal(report.invalid.length,2);
 assert.equal(report.invalid[0].error,'PAYOUT_NOT_FROM_POOL');
});

test('a pending payout keeps the report open',async()=>{
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId=null;
 const report=await verifyDistribution({plan,distribution,apiBase:'https://indexer.test',fetchImpl:fetcher(),now});
 assert.equal(report.ok,false);
 assert.equal(report.pending.length,1);
});

test('a wrong on-chain amount is reported',async()=>{
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId='12'.repeat(32);
 const report=await verifyDistribution({plan,distribution,apiBase:'https://indexer.test',fetchImpl:fetcher({amounts:{['11'.repeat(32)]:'1'}}),now});
 assert.equal(report.ok,false);
 assert.equal(report.invalid[0].error,'PAYOUT_AMOUNT_MISMATCH');
});

test('a changed address breaks its attestation',async()=>{
 const tampered=structuredClone(distribution);
 tampered.payouts[0].address=addresses[1];
 await assert.rejects(()=>verifyDistribution({plan,distribution:tampered,apiBase:'https://indexer.test',fetchImpl:fetcher(),now}),/INVALID_PAYOUT_ATTESTATION|DUPLICATE_PAYOUT_ADDRESS/);
});

test('a policy can require a minimum balance per payout address',async()=>{
 const policy={...plan.policy,minPayoutBalanceSompi:'500'};
 const stakedPlan={...plan,policy};
 const staked=buildDistribution({plan:stakedPlan,attestations:[first.attestation,second.attestation],poolAddress,now});
 staked.payouts[0].txId='21'.repeat(32);staked.payouts[1].txId='22'.repeat(32);
 const report=await verifyDistribution({plan:stakedPlan,distribution:staked,apiBase:'https://indexer.test',now,
  fetchImpl:fetcher({dist:staked,balances:{[addresses[0]]:1000,[addresses[1]]:100}})});
 assert.equal(report.ok,false);
 assert.equal(report.balances.length,2);
 assert.equal(report.invalid.some(row=>row.error==='PAYOUT_BALANCE_BELOW_MINIMUM'),true);
});

test('the default Testnet-10 indexer is used when no API is given',async()=>{
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId='12'.repeat(32);
 const urls=[];
 const report=await verifyDistribution({plan,distribution,now,
  fetchImpl:async url=>{urls.push(url);return fetcher()(url);}});
 assert.equal(report.ok,true);
 assert.equal(urls.every(url=>url.startsWith('https://api-tn10.kaspa.org/transactions/')),true);
});

test('reserves are read from the default testnet indexer',async()=>{
 let url;
 const result=await verifyReserves({address:poolAddress,network:'testnet-10',now,
  fetchImpl:async value=>{url=value;return {ok:true,json:async()=>({address:poolAddress,balance:1234})};}});
 assert.equal(result.balanceSompi,'1234');
 assert.equal(url,'https://api-tn10.kaspa.org/addresses/'+encodeURIComponent(poolAddress)+'/balance');
});

test('an operator signs a payout address from its identity file',async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-payout-'));
 const secret=hexToBytes('91'.repeat(32));
 await fs.writeFile(path.join(directory,'identity.private.json'),JSON.stringify({version:1,secret:bytesToHex(secret)}));
 const attestation=await attestPayoutAddress({config:{data:directory,network:'testnet-10'},address:addresses[0]});
 const body=verifyPayoutAddress(attestation,{networkId:'testnet-10',nodeId:hash(hexToBytes(bytesToHex(ed25519.getPublicKey(secret)))),address:addresses[0]});
 assert.equal(body.address,addresses[0]);
 assert.throws(()=>verifyPayoutAddress(attestation,{networkId:'testnet-10',nodeId:hash(hexToBytes(bytesToHex(ed25519.getPublicKey(secret))))},{now:now+91*86400000}),/PAYOUT_ATTESTATION_EXPIRED/);
});
