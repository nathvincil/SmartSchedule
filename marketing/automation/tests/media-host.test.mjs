import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FirebaseMediaHost } from '../media-host.mjs';
import { DirectSocialProvider } from '../direct-provider.mjs';

test('media hosting verifies immutable content and reuses an existing object', async () => {
  const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-media-'));
  const file=path.join(dir,'video.mp4'); writeFileSync(file,'fixture');
  let metadata, uploads=0, headers=0;
  const object={getMetadata:async()=>{if(!metadata)throw Object.assign(new Error('not found'),{code:404});return [metadata];},save:async(bytes,options)=>{uploads++;assert.equal(options.preconditionOpts.ifGenerationMatch,0);metadata={...options.metadata,size:String(bytes.length)};}};
  const host=new FirebaseMediaHost({bucket:'test.firebasestorage.app',storage:{bucket:()=>({file:name=>{assert.match(name,/^marketing\/instagram\/[a-f0-9]+\/[a-f0-9]{64}\.mp4$/);return object;}})},fetchImpl:async(url,options)=>{headers++;assert.equal(options.method,'HEAD');return new Response(null,{headers:{'content-length':'7','content-type':'video/mp4'}});}});
  try {
    const asset={id:'a'.repeat(24),file};
    assert.equal(await host.ensure(asset),await host.ensure(asset));
    assert.equal(uploads,1);assert.equal(headers,2);
    metadata.metadata.fastiSha256='bad';
    await assert.rejects(host.ensure(asset),/integrity/);
  } finally {rmSync(dir,{recursive:true});}
});

test('Instagram creates no remote container if media hosting fails', async () => {
  let requests=0;
  const p=new DirectSocialProvider({instagramApiMode:'instagram',publicMediaHost:{ensure:async()=>{throw new Error('storage unavailable');}},fetchImpl:async()=>{requests++;return new Response('{}');}});
  await assert.rejects(p.publishInstagram({caption:'test'},{id:'a'.repeat(24),file:'unused'}),/storage unavailable/);
  assert.equal(requests,0);
});
