import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPayloadManifest,verifyPayload} from '../windows/payload.mjs';

test('a payload manifest covers every staged file and verifies',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-payload-'));
 await fs.mkdir(path.join(root,'app','nested'),{recursive:true});
 await fs.writeFile(path.join(root,'app','a.txt'),'alpha');
 await fs.writeFile(path.join(root,'app','nested','b.bin'),Buffer.from([0,1,2,3]));
 const manifest=await createPayloadManifest({root,sourceCommit:'ab'.repeat(20)});
 assert.equal(manifest.protocol,'cellcloud-windows-payload');
 assert.equal(manifest.files.length,2);
 assert.equal(manifest.files[0].path,'app/a.txt');
 assert.equal(manifest.totalBytes,9);
 const report=await verifyPayload({root,manifest});
 assert.equal(report.verified,true);
 assert.equal(report.files,2);
});

test('a changed or added payload file is rejected',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-payload-'));
 await fs.writeFile(path.join(root,'a.txt'),'alpha');
 const manifest=await createPayloadManifest({root});
 await fs.writeFile(path.join(root,'a.txt'),'changed');
 await assert.rejects(()=>verifyPayload({root,manifest}),/PAYLOAD_FILE_MISMATCH/);
 await fs.writeFile(path.join(root,'a.txt'),'alpha');
 await fs.writeFile(path.join(root,'extra.txt'),'extra');
 await assert.rejects(()=>verifyPayload({root,manifest}),/PAYLOAD_FILE_COUNT_MISMATCH/);
});
