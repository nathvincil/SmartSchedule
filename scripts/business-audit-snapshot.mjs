// Read-only remote audit. Raw excerpts stay in the ignored local tmp directory.
import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { Firestore } from '@google-cloud/firestore';
import { loadProductionSecrets } from './production-secrets.mjs';
for(const f of ['.env','.env.local','.env.production','.env.production.local']) if(fs.existsSync(f))Object.assign(process.env,dotenv.parse(fs.readFileSync(f)));
loadProductionSecrets();
const db=new Firestore({projectId:'ai-studio-applet-webapp-b5618',databaseId:'smartschedule'});
const out='tmp/business-audit-2026-09-14'; fs.mkdirSync(out,{recursive:true});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,24);
const testers=new Set(['essoussena@gmail.com',...(process.env.DEBUG_PRO_EMAILS||'').split(','),...(process.env.ANALYTICS_EXCLUDED_EMAILS||'').split(',')].map(x=>x.trim().toLowerCase()).filter(Boolean));
const cols={};
for(const c of ['analytics_test_identities','server_entitlements','ai_usage','upload_credits','admin_finance']) {
 const snap=await db.collection(c).get();cols[c]=snap.docs.map(d=>({id:d.id,...d.data()}));
}
fs.writeFileSync(out+'/collections.json',JSON.stringify(cols));
let events=[],cursor;
for(;;){let q=db.collection('analytics_events').where('createdAtIso','>=','2026-06-01T00:00:00.000Z').orderBy('createdAtIso').limit(2000);if(cursor)q=q.startAfter(cursor);const snap=await q.get();if(snap.empty)break;
 for(const d of snap.docs){const v=d.data();const e={id:d.id};for(const k of ['name','category','feature','screen','target','meta','hasInstallId','sessionId','installHash','subjectHash','emailHash','rcUserHash','tier','authSource','platform','appVersion','appBuild','environment','country','createdAtIso','path'])if(v[k]!==undefined)e[k]=v[k];e.knownInternal=testers.has(String(v.email||'').trim().toLowerCase());if(v.email)e.auditEmailHash=hash(v.email.trim().toLowerCase());events.push(e);}
 cursor=snap.docs.at(-1);if(snap.size<2000)break;
}
fs.writeFileSync(out+'/events.json',JSON.stringify(events));console.log(JSON.stringify({analyticsEvents:events.length,collections:Object.fromEntries(Object.entries(cols).map(([k,v])=>[k,v.length])),first:events[0]?.createdAtIso,last:events.at(-1)?.createdAtIso}));
// IDs observed on the RevenueCat production transactions page; no guessed users.
const ids=['$RCAnonymousID:0bf65975-ef4f-4c49-8c4f-7e9b836c74cc','$RCAnonymousID:0ec8a2c617244f488ba7e7f4fa970fb1','8MeUf6HHL7PWn1Gr7UrPWJILrv63','CFEiYsP0jKbz6ObrrQEAgsOv5o33','lgXhpsx8caXTc8jzToJ7olAr0s82','QxS5gGTryLT5ebmIPev3X1f9MzE2','M5Qskmm5CSZN9Hvt2Bw1cb5Fc3F2','9jJJ0uCxtEN0ooYOdxSI2x1qLmO2','sdDgQ9mffOSKJS1TVSkvbj4zEME3','$RCAnonymousID:170d504953e04071bdc9c4ea199c559b','jjQ2OXMFMUOQ9c8nsQm8x7qAU253','ItiXUqZzmtXc32qlJywnBE0lSBc2','gIWsXfMPVLchYSR9bjhyrRPoN8p1','SciISqaFXXMw98aTngktGlfhmHo2','$RCAnonymousID:867810c5b22c4693a625fef81221994e','$RCAnonymousID:1b59509ffeb04a91aeb171fb1f49abed','sk5NZi174VMYI6KIWmkfPpZTqoA2','$RCAnonymousID:8554addf078643bca00c40e6c79cdcc6'];
const subscribers=[];
for(const id of ids){const r=await fetch('https://api.revenuecat.com/v1/subscribers/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+process.env.REVENUECAT_SECRET_API_KEY}});const raw=await r.json(); if(!r.ok){console.log(JSON.stringify({subscriberStatus:r.status,message:raw.message}));continue;}const s=raw.subscriber; const email=s.subscriber_attributes?.$email?.value; subscribers.push({queriedId:id,knownInternal:testers.has(String(email||'').toLowerCase()),emailHash:email?hash(email.toLowerCase()):null,subscriber:{...s,subscriber_attributes:undefined}});}
fs.writeFileSync(out+'/subscribers.json',JSON.stringify(subscribers));
console.log(JSON.stringify({subscribers:subscribers.length,rows:subscribers.map((s,i)=>({label:'RC'+(i+1),internal:s.knownInternal,keys:Object.keys(s.subscriber),first:s.subscriber.first_seen,subs:s.subscriber.subscriptions,entitlements:s.subscriber.entitlements}))}));
await db.terminate();
