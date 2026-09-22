import fs from 'node:fs';
import dotenv from 'dotenv';
import { Firestore } from '@google-cloud/firestore';
import { loadProductionSecrets } from './production-secrets.mjs';
for (const f of ['.env','.env.local','.env.production','.env.production.local']) if(fs.existsSync(f)) Object.assign(process.env,dotenv.parse(fs.readFileSync(f)));
loadProductionSecrets();
const db=new Firestore({projectId:process.env.GOOGLE_CLOUD_PROJECT||'ai-studio-applet-webapp-b5618',databaseId:'smartschedule'});
for(const col of ['analytics_events','analytics_test_identities','server_entitlements','ai_usage','upload_credits','partner_revenue_ledger']) {
 try {const [count,sample]=await Promise.all([db.collection(col).count().get(),db.collection(col).limit(1).get()]); console.log(JSON.stringify({collection:col,count:count.data().count,fields:sample.docs[0]?Object.keys(sample.docs[0].data()):[]}));} catch(e){console.log(JSON.stringify({collection:col,error:e.message}));}
}
const pid=process.env.REVENUECAT_PROJECT_ID;
for(const path of [`/projects/${pid}/metrics/overview`,`/projects/${pid}/customers?limit=5`]) {
 const r=await fetch('https://api.revenuecat.com/v2'+path,{headers:{Authorization:'Bearer '+process.env.REVENUECAT_V2_SECRET_API_KEY}});
 const data=await r.json();
 console.log(JSON.stringify({path,status:r.status,data:path.includes('customers')?{keys:Object.keys(data),next_page:data.next_page,sample:data.items?.map(x=>({keys:Object.keys(x),id:x.id,first_seen_at:x.first_seen_at,last_seen_at:x.last_seen_at,active_entitlements:x.active_entitlements}))}:data}));
}
await db.terminate();
