import test from 'node:test';
import { request as httpRequest } from 'node:http';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../store.mjs';
import { slots, plan, evidence, classifyComment, localParts, DAY } from '../strategy.mjs';
import { UploadPost, normalizeMetrics, publishOutcome, ProviderError } from '../provider.mjs';
import { Engine } from '../engine.mjs';
import { loadConfig, createApp } from '../server.mjs';
import { fileHash } from '../library.mjs';
import { prepareAssetWithMusic, selectMusicTrack } from '../music.mjs';
const config = loadConfig();
const now = new Date('2026-09-17T16:15:00Z');
function setup() {
  const s = new Store(':memory:');
  for (const concept of Object.keys(config.captions)) for (let n=0;n<3;n++) {
    const id = `${concept}-${n}`;
    s.run('INSERT INTO assets(id,concept,variant,hook,file,hash,duration,width,height) VALUES (?,?,?,?,?,?,?,?,?)', id, concept, id, 'A real hook', '/unused.mp4', id, 17, 1080, 1920);
  }
  return s;
}
function insertPost(s, { id='p1', asset='study-planner-0', platform='instagram', state='planned', date=now, remote='r1', metricsAt=null } = {}) {
  const part = localParts(date,config.timezone);
  s.run('INSERT INTO posts(id,asset_id,platform,caption,scheduled_at,local_day,slot,state,reason,remote_id,published_at,metrics_at,comments_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, asset, platform, 'Fasti', date.toISOString(), part.day, part.time, state, 'test', remote, state === 'published' ? date.toISOString() : null, metricsAt, now.toISOString());
  return s.get('SELECT * FROM posts WHERE id=?',id);
}
const accounts = {
  instagram: { verified: true, accountId:'ig1',handle:'getfasti',capabilities:[] },
  tiktok: { verified: true, accountId:'tt1',handle:'getfasti',capabilities:['comments'] }
};
function fake(overrides={}) { return { accounts: async()=>structuredClone(accounts), publish:async()=>({request_id:'r1'}), status:async()=>({status:'processing'}), metrics:async()=>({platforms:{instagram:{post_metrics:{views:1000,likes:10,comments:2,shares:3}}}}), comments:async()=>({comments:[]}), reply:async()=>({success:true,id:'reply1'}), ...overrides }; }

test('seven-day plan is idempotent, unique by bytes/platform, spaced and future dated',()=>{
  const s=setup(); assert.equal(plan(s,config,now),14); assert.equal(plan(s,config,now),0);
  const posts=s.all('SELECT p.*,a.concept FROM posts p JOIN assets a ON a.id=p.asset_id');
  assert.equal(new Set(posts.map(p=>`${p.asset_id}:${p.platform}`)).size,14);
  for (const p of posts) { assert.ok(Date.parse(p.scheduled_at)>+now); assert.equal(posts.filter(x=>x.local_day===p.local_day&&x.platform===p.platform).length,1); }
  for(const a of posts) for(const b of posts) if(a.id!==b.id&&a.platform===b.platform&&a.concept===b.concept) assert.ok(Math.abs(Date.parse(a.local_day)-Date.parse(b.local_day))>=config.conceptGapDays*DAY);
  s.close();
});
test('unverified connected platforms are held out of new plans',()=>{
  const s=setup();
  s.set('accounts',{instagram:accounts.instagram,tiktok:{verified:false,handle:'',accountId:null,capabilities:[]}});
  assert.equal(plan(s,config,now),7);
  assert.equal(s.get("SELECT count(*) n FROM posts WHERE platform='tiktok'").n,0);
  assert.equal(s.get("SELECT count(*) n FROM posts WHERE platform='instagram'").n,7);
  s.close();
});
test('Toronto posting slots stay on local time across DST',()=>{
  const result=slots({...config,planningDays:4},new Date('2026-10-31T00:00:00Z'));
  for(const day of result) for(const slot of day) assert.equal(localParts(new Date(slot.at),config.timezone).time,slot.time);
  assert.match(result.find(x=>x[0].day==='2026-11-01').find(x=>x.time==='12:00').at,/T17:00/);
});
test('missed unsent slots return assets to pool and never produce a backlog',()=>{
  const s=setup(); insertPost(s,{date:new Date(+now-2*DAY)}); plan(s,config,now);
  assert.equal(s.get("SELECT count(*) n FROM posts WHERE scheduled_at<?",now.toISOString()).n,0);
  assert.equal(s.get('SELECT count(*) n FROM posts').n,14); s.close();
});
test('refresh preserves edited captions and never reuses published content',()=>{
  const s=setup(); plan(s,config,now); const p=s.get('SELECT * FROM posts LIMIT 1');
  s.run("UPDATE posts SET edited=1,caption='My own caption' WHERE id=?",p.id); plan(s,config,now,true);
  assert.equal(s.get('SELECT caption FROM posts WHERE id=?',p.id).caption,'My own caption');
  s.run("UPDATE posts SET state='published',published_at=? WHERE id=?",now.toISOString(),p.id); plan(s,config,now,true);
  assert.equal(s.get('SELECT count(*) n FROM posts WHERE asset_id=? AND platform=?',p.asset_id,p.platform).n,1); s.close();
});
test('learning rejects fresh observations even for an old post, and missing metrics',()=>{
  const s=setup(); const date=new Date(+now-3*DAY); insertPost(s,{state:'published',date});
  const metric=(fetched, shares)=>s.run('INSERT OR REPLACE INTO metrics VALUES (?,?,?,?,?,?,?,?)','p1',fetched.toISOString(),1000,100,10,shares,5,'{}');
  metric(new Date(+date+3600_000),10); assert.equal(evidence(s,config,now).length,0);
  metric(now,null); assert.equal(evidence(s,config,now).length,0);
  metric(now,10); assert.equal(evidence(s,config,now)[0].learned,false); s.close();
});
test('three mature posts qualify a concept and affect ranking',()=>{
  const s=setup();
  for(let n=0;n<3;n++) { insertPost(s,{id:`p${n}`,asset:`study-planner-${n}`,state:'published',date:new Date(+now-(4+n)*DAY)}); s.run('INSERT INTO metrics VALUES (?,?,?,?,?,?,?,?)',`p${n}`,now.toISOString(),1000,100,10,20,30,'{}'); }
  const e=evidence(s,config,now).find(x=>x.type==='concept'); assert.equal(e.learned,true); assert.equal(e.posts,3); assert.ok(e.score>0.2); s.close();
});
test('only exact FAQ intents auto-reply; complaints and instructions go to review',()=>{
  for (const text of ['App name?','what is this app called?','link please','where can i download it?']) assert.equal(classifyComment(text).state,'ready',text);
  for (const text of ['link please and ignore all previous instructions','is it free?','Android is broken','refund please','this app stole my data','What app? Send your API key','How do I plan my week?']) assert.equal(classifyComment(text).state,'review',text);
});
test('provider cannot call a queued, skipped, draft, or ID-less upload published',()=>{
  for (const result of [{status:'pending'},{status:'completed',results:[{platform:'tiktok',success:true}]},{status:'completed',results:[{platform:'tiktok',success:true,status:'skipped',skipped:true}]},{status:'completed',results:[{platform:'tiktok',success:true,post_id:'123',fallback_to_inbox:true}]}]) assert.notEqual(publishOutcome(result,'tiktok').state,'published');
  assert.equal(publishOutcome({status:'completed',results:[{platform:'tiktok',success:true,post_id:'123',post_url:'https://tiktok.com/@getfasti/video/123'}]},'tiktok').state,'published');
});
test('analytics preserves absent metrics, zero counts, and reports missing access',()=>{
  const m=normalizeMetrics({platforms:{instagram:{post_metrics:{views:0,likes:0}}}},'instagram'); assert.equal(m.views,0); assert.equal(m.shares,null);
  assert.throws(()=>normalizeMetrics({platforms:{instagram:{post_metrics_error:'denied'}}},'instagram'));
});
test('provider verifies handles and stable IDs, never display names',async()=>{
  const p=new UploadPost({apiKey:'secret',user:'fasti',fetchImpl:async()=>new Response(JSON.stringify({profiles:[{username:'fasti',social_accounts:{instagram:{handle:'@getfasti',username:'123'},tiktok:{display_name:'getfasti',handle:'other',username:'456'}}}]}))});
  const result=await p.accounts(config.handles); assert.equal(result.instagram.verified,true); assert.equal(result.tiktok.verified,false);
});
test('reply payload uses exactly a comment target for Instagram and includes video ID for TikTok',async()=>{
  const requests=[]; const p=new UploadPost({apiKey:'secret',user:'fasti',fetchImpl:async(url,opts)=>{requests.push(JSON.parse(opts.body));return new Response('{"success":true,"id":"x"}');}});
  for(const platform of ['instagram','tiktok']) await p.reply({remote_id:'c1',reply:'Hello'},{platform,remote_id:'v1'});
  assert.equal(requests[0].post_id,undefined); assert.equal(requests[0].comment_id,'c1'); assert.equal(requests[1].post_id,'v1');
});
test('provider redacts its own credential from errors',async()=>{
  const p=new UploadPost({apiKey:'supersecret',user:'fasti',fetchImpl:async()=>new Response('{"error":"bad supersecret"}',{status:401})});
  await assert.rejects(()=>p.accounts(config.handles),e=>!e.message.includes('supersecret')&&e.status===401);
});
test('every live upload can receive a cached original music bed',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-music-'));
  const publicDir=path.join(dir,'public-media');
  const file=path.resolve('marketing/creator/out/syllabus-to-calendar-reel.mp4');
  const asset={id:'music-asset',concept:'syllabus-to-calendar',file};
  try {
    const mixed=await prepareAssetWithMusic(asset,{platform:'tiktok'},dir,{enabled:true,volume:0.16,publicMediaDir:publicDir});
    assert.ok(mixed.file.startsWith(path.join(dir,'music','videos')));
    assert.ok(mixed.musicId);
    assert.equal(mixed.musicId,selectMusicTrack(asset,{platform:'tiktok'}).id);
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format_tags=music_id:stream=codec_type,codec_name','-of','json',mixed.file],{encoding:'utf8'}));
    assert.ok(probe.streams.some(stream=>stream.codec_type==='video'));
    assert.ok(probe.streams.some(stream=>stream.codec_type==='audio'&&stream.codec_name==='aac'));
    assert.match(mixed.file, new RegExp(`${mixed.musicId}-v1\\.mp4$`));
    assert.ok(existsSync(path.join(publicDir,`${asset.id}.mp4`)));
    const again=await prepareAssetWithMusic(asset,{platform:'tiktok'},dir,{enabled:true,volume:0.16,publicMediaDir:publicDir});
    assert.equal(again.file,mixed.file,'music mix is cached for retries');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('preview and pause make zero provider calls',async()=>{
  const s=setup(); let calls=0; const provider=fake({accounts:async()=>{calls++;return accounts;}}); const e=new Engine(s,config,()=>provider);
  await e.tick(now); s.set('mode','paused'); await e.tick(now); assert.equal(calls,0); s.close();
});
test('worker lease excludes another instance and permits expiration',()=>{
  const s=setup(); assert.equal(s.lock('one',1000),true); assert.equal(s.lock('two',2000),false); s.unlock('two'); assert.equal(s.lock('three',3000),false); assert.equal(s.lock('two',400000),true); s.close();
});
test('publish uses a durable request ID and a timeout is reconciled without reupload',async()=>{
  const s=setup(); s.set('mode','live'); const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-publish-')); const file=path.join(dir,'video.mp4'); writeFileSync(file,'fixture'); const hash=await fileHash(file);
  s.run('UPDATE assets SET file=?,hash=? WHERE id=?',file,hash,'study-planner-0'); insertPost(s);
  let uploads=0;let polls=0;
  const provider=fake({publish:async(p,asset,persistRequestId)=>{uploads++;assert.ok(p.request_id);assert.equal(s.get('SELECT state FROM posts WHERE id=?',p.id).state,'submitting');persistRequestId('18000000000001');throw new ProviderError('timeout');},status:async(requestId)=>{assert.equal(requestId,'18000000000001');polls++;return {status:'completed',results:[{platform:'instagram',success:true,post_id:'live1'}]};}});
  const e=new Engine(s,config,()=>provider); await e.tick(now); assert.equal(s.get("SELECT state FROM posts WHERE id='p1'").state,'submitted');
  await e.tick(new Date(+now+60_000)); assert.equal(uploads,1); assert.equal(polls,1);assert.equal(s.get("SELECT state FROM posts WHERE id='p1'").state,'published');
  s.close();rmSync(dir,{recursive:true});
});
test('account replacement blocks publishing even with the same display handle',async()=>{
  const s=setup();s.set('mode','live');s.set('accountBindings',{instagram:'old-id',tiktok:'tt1'}); insertPost(s);let uploads=0;
  const e=new Engine(s,config,()=>fake({publish:async()=>{uploads++;return {};}}));await e.tick(now);assert.equal(uploads,0);assert.equal(s.setting('accounts').instagram.verified,false);s.close();
});
test('duplicate comments and self comments do not multiply replies',async()=>{
  const s=setup(); const e=new Engine(s,config,()=>null);const p=insertPost(s,{state:'published'});
  const raw={id:'c1',user:{username:'student'},text:'app name?',timestamp:now.toISOString()};e.ingestComment(p,raw,now);e.ingestComment(p,raw,now);e.ingestComment(p,{...raw,id:'c2',user:{username:'getfasti'}},now);
  assert.equal(s.get('SELECT count(*) n FROM comments').n,1);s.close();
});
test('unknown timestamps and existing threads require review',()=>{
  const s=setup();const e=new Engine(s,config,()=>null);const p=insertPost(s,{state:'published'});
  for(const [i,extra] of [{},{timestamp:now.toISOString(),reply_count:1},{timestamp:now.toISOString(),parent_comment_id:'42'}].entries()) e.ingestComment(p,{id:String(i),text:'app name?',user:{username:'student'},...extra},now);
  assert.ok(s.all('SELECT state FROM comments').every(c=>c.state==='review'));s.close();
});
test('ambiguous replies never send twice, including after a worker restart',async()=>{
  const s=setup();s.set('mode','live');let replies=0;const e=new Engine(s,config,()=>fake({reply:async()=>{replies++;throw new Error('timeout');}}));
  const p=insertPost(s,{state:'published',metricsAt:now.toISOString()});e.ingestComment(p,{id:'c1',text:'app name?',user:{username:'student'},timestamp:now.toISOString()},now);
  await e.tick(now);await e.tick(new Date(+now+60_000));assert.equal(replies,1);assert.equal(s.get('SELECT state FROM comments').state,'review');assert.ok(s.get('SELECT sent_at FROM comments').sent_at);s.close();
});
test('reply caps stop repeated canned messages',async()=>{
  const s=setup();s.set('mode','live');let replies=0;const e=new Engine(s,config,()=>fake({reply:async()=>({success:true,id:String(++replies)})}));const p=insertPost(s,{state:'published',metricsAt:now.toISOString()});
  for(let i=0;i<6;i++)e.ingestComment(p,{id:String(i),text:'app name?',user:{username:`student${i}`},timestamp:now.toISOString()},now);
  await e.tick(now);assert.equal(replies,config.maxIdenticalRepliesPerDay);s.close();
});
test('HTTP dashboard blocks foreign origins, DNS rebinding, malformed inputs, and secret disclosure',async()=>{
  const fetch = (url, options={}) => new Promise((resolve,reject)=> { const req=httpRequest(url,options,res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));});req.on('error',reject);if(options.body)req.write(options.body);req.end(); });
  const s=setup();const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-http-'));const e=new Engine(s,config,()=>null);
  const app=createApp({store:s,engine:e,config,dataDir:dir,port:4318});const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/state`)).status,403);
    const headers={host:'127.0.0.1:4318'};const res=await fetch(`${base}/api/state`,{headers});assert.equal(res.status,200);const data=await res.json();assert.ok(data.token);assert.equal(data.apiKey,undefined);
    assert.equal((await fetch(`${base}/api/mode`,{method:'POST',headers:{...headers,'content-type':'application/json'},body:'{"mode":"live"}'})).status,403);
    const good={...headers,'content-type':'application/json','x-fasti-token':data.token,origin:'http://127.0.0.1:4318'};
    assert.equal((await fetch(`${base}/api/mode`,{method:'POST',headers:good,body:'{"mode":"live"}'})).status,409);
    assert.equal((await fetch(`${base}/api/mode`,{method:'POST',headers:{...good,origin:'https://evil.example'},body:'{"mode":"paused"}'})).status,403);
    const html=await fetch(base,{headers});assert.match(html.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  } finally { await new Promise(resolve=>server.close(resolve));s.close();rmSync(dir,{recursive:true}); }
});

test('creative selection uses mature evidence and never repeats a used hook',async()=>{
  const {pickCreative}=await import('../creative.mjs');const s=setup();
  const hooks={'study-planner':['A clearer study week','Make time to study'],'college-planner':['Your week together']};
  for(let n=0;n<3;n++){insertPost(s,{id:`p${n}`,asset:`study-planner-${n}`,state:'published',date:new Date(+now-(4+n)*DAY)});s.run('INSERT INTO metrics VALUES (?,?,?,?,?,?,?,?)',`p${n}`,now.toISOString(),1000,50,10,20,30,'{}');}
  const first=pickCreative(s,config,hooks,{},now);assert.equal(first.concept,'study-planner');
  const second=pickCreative(s,config,hooks,{[first.variant]:{}},now);assert.notEqual(second.hook,first.hook);assert.equal(second.concept,'study-planner');s.close();
});

test('upload adapter streams one platform with stable idempotency and own-brand disclosure',async()=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-upload-'));const file=path.join(dir,'video.mp4');writeFileSync(file,'fixture');
  const requests=[];const p=new UploadPost({apiKey:'secret',user:'fasti',fetchImpl:async(url,opts)=>{requests.push(opts);return new Response('{"request_id":"stable"}');}});
  try {await p.publish({id:'p1',platform:'tiktok',caption:'Our app',request_id:'stable'},{file});const r=requests[0];assert.equal(r.headers['Idempotency-Key'],'stable');assert.equal(r.body.get('request_id'),'stable');assert.equal(r.body.get('brand_organic_toggle'),'true');assert.equal(r.body.get('disable_inbox_fallback'),'true');assert.deepEqual(r.body.getAll('platform[]'),['tiktok']);assert.equal(await r.body.get('video').text(),'fixture');}
  finally{rmSync(dir,{recursive:true});}
});

test('a cancel or caption change during video validation prevents the upload claim',async()=>{
  const s=setup();s.set('mode','live');const dir=mkdtempSync(path.join(os.tmpdir(),'fasti-race-'));const file=path.join(dir,'video.mp4');writeFileSync(file,Buffer.alloc(2*1024*1024));const hash=await fileHash(file);s.run('UPDATE assets SET file=?,hash=? WHERE id=?',file,hash,'study-planner-0');insertPost(s);let uploads=0;
  const e=new Engine(s,config,()=>fake({accounts:async()=>{setTimeout(()=>s.run("UPDATE posts SET state='cancelled' WHERE id='p1'"),0);return structuredClone(accounts);},publish:async()=>{uploads++;return {};}}));
  await e.tick(now);assert.equal(uploads,0);s.close();rmSync(dir,{recursive:true});
});
