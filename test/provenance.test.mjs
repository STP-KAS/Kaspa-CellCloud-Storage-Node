import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createProvenance,verifyProvenance} from '../scripts/provenance.mjs';

test('provenance records and verifies the build inputs',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-provenance-'));
 const installer=path.join(dir,'installer.exe');
 await fs.writeFile(installer,'reviewed installer bytes');
 const provenance=await createProvenance({installer});
 assert.equal(provenance.protocol,'cellcloud-provenance');
 assert.match(provenance.sourceManifestSha256,/^[a-f0-9]{64}$/);
 assert.equal(provenance.installer.bytes,24);
 const report=await verifyProvenance({provenance,installer});
 assert.equal(report.verified,true);
 assert.equal(report.installer,provenance.installer.sha256);
});

test('provenance rejects a changed input or installer',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-provenance-'));
 const installer=path.join(dir,'installer.exe');
 await fs.writeFile(installer,'one');
 const provenance=await createProvenance({installer});
 const tampered=structuredClone(provenance);
 tampered.buildInputs['windows/build.ps1']='0'.repeat(64);
 await assert.rejects(()=>verifyProvenance({provenance:tampered}),/PROVENANCE_INPUT_MISMATCH/);
 await fs.writeFile(installer,'two');
 await assert.rejects(()=>verifyProvenance({provenance,installer}),/PROVENANCE_INSTALLER_MISMATCH/);
});
