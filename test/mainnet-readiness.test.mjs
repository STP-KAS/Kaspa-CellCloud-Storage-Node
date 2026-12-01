import test from 'node:test';
import assert from 'node:assert/strict';
import {assessMainnetReadiness} from '../peer/mainnet-readiness.mjs';

test('the readiness report keeps mainnet disabled and lists open blockers',async()=>{
 const report=await assessMainnetReadiness();
 assert.equal(report.protocol,'cellcloud-mainnet-readiness');
 assert.equal(report.network,'mainnet');
 assert.equal(report.mainnetPayments,false);
 assert.equal(report.ready,false);
 assert.equal(report.codeReady,true);
 assert.equal(report.checks.every(entry=>entry.ok),true);
 assert.equal(report.blockers.some(entry=>entry.id==='independent-security-audit'&&entry.status==='open'),true);
 assert.equal(report.blockers.some(entry=>entry.id==='sybil-resistance'&&entry.status==='partial'),true);
 assert.match(report.note,/never enables mainnet/);
});
