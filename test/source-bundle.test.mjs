import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createBundle,verifyBundle,extractBundle} from '../scripts/source-bundle.mjs';

test('a source bundle verifies and extracts the exact snapshot',async()=>{
 const bundle=await createBundle();
 assert.equal(bundle.protocol,'cellcloud-source-bundle');
 assert.equal(bundle.version,1);
 assert.match(bundle.sourceCommit,/^[a-f0-9]{40}$/);
 assert.ok(bundle.files.length>50);
 const report=await verifyBundle({bundle});
 assert.equal(report.verified,true);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cellcloud-bundle-'));
 const extracted=await extractBundle({bundle,out:dir});
 assert.equal(extracted.files,bundle.files.length);
 const sample=bundle.files.find(file=>file.path==='package.json');
 const bytes=await fs.readFile(path.join(dir,'package.json'));
 assert.equal(bytes.toString('base64'),sample.content);
});

test('a changed source file is rejected',async()=>{
 const bundle=await createBundle();
 const tampered=structuredClone(bundle);
 tampered.files[0].content=Buffer.from('changed').toString('base64');
 await assert.rejects(()=>verifyBundle({bundle:tampered}),/SOURCE_FILE_HASH_MISMATCH/);
 tampered.files[0].content=bundle.files[0].content;tampered.manifestSha256='0'.repeat(64);
 await assert.rejects(()=>verifyBundle({bundle:tampered}),/MANIFEST_CHANGED/);
});
