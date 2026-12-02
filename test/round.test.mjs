import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {ed25519} from '@noble/curves/ed25519.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {hash} from '../protocol/integrity.js';
import {signPayoutAddress} from '../protocol/payout-address.js';
import {prepareRound,verifyRound} from '../peer/round.mjs';

const now=Date.now();
const addresses=['kaspatest:'+'q'.repeat(61),'kaspatest:'+'r'.repeat(61)];
const poolAddress='kaspatest:'+'p'.repeat(61);

function node(seed,address){
 const secret=hexToBytes(seed.repeat(32)),publicKey=bytesToHex(ed25519.getPublicKey(secret));
 const store={network:'testnet-10',nodeId:hash(hexToBytes(publicKey)),publicKey,secret,now:()=>now};
 return {store,address,attestation:signPayoutAddress(store,{address,issuedAt:now,expiresAt:now+86400000})};
}

const first=node('a1',addresses[0]),second=node('a2',addresses[1]);
const plan={
 protocol:'cellcloud-reward-plan',version:1,network:'testnet-10',distributedSompi:'900',
 policy:{hash:'ab'.repeat(32)},
 nodes:[{nodeId:first.store.nodeId,shareSompi:'600'},{nodeId:second.store.nodeId,shareSompi:'300'}],
};

test('a round directory is prepared with attestations and a pending manifest',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-round-'));
 const result=await prepareRound({plan,attestations:[first.attestation,second.attestation],poolAddress,outDir:dir,now});
 assert.equal(result.preflight.pending,2);
 assert.equal(result.preflight.totalSompi,'900');
 assert.match(result.preflight.roundId,/^[a-f0-9]{64}$/);
 for(const name of ['plan.json','distribution.json','preflight.json','README.md'])await fs.access(path.join(dir,name));
 await fs.access(path.join(dir,'attestations',first.store.nodeId+'.json'));
 await assert.rejects(()=>prepareRound({plan,attestations:[first.attestation,second.attestation],poolAddress,outDir:dir,now}),/ROUND_DIRECTORY_NOT_EMPTY/);
});

test('a round verifies and writes its report',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-round-'));
 await prepareRound({plan,attestations:[first.attestation,second.attestation],poolAddress,outDir:dir,now});
 const distribution=JSON.parse(await fs.readFile(path.join(dir,'distribution.json'),'utf8'));
 distribution.payouts[0].txId='11'.repeat(32);distribution.payouts[1].txId='12'.repeat(32);
 await fs.writeFile(path.join(dir,'distribution.json'),JSON.stringify(distribution,null,2));
 const report=await verifyRound({dir,apiBase:'https://indexer.test',write:true,now,
  fetchImpl:async url=>{const txId=url.split('/').pop(),payout=distribution.payouts.find(row=>row.txId===txId);
   if(!payout)return {ok:true,json:async()=>({transaction_id:txId,is_accepted:true,outputs:[{script_public_key_address:distribution.poolAddress,amount:1000000000000}]})};
   return {ok:true,json:async()=>({transaction_id:txId,is_accepted:true,inputs:[{previous_outpoint_hash:'ee'.repeat(32),previous_outpoint_index:0}],outputs:[{script_public_key_address:payout.address,amount:Number(payout.amountSompi)}]})};}});
 assert.equal(report.ok,true);
 assert.equal(report.paidSompi,'900');
 await fs.access(path.join(dir,'report.json'));
});
