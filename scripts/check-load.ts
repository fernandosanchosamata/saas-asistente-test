import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { app } from '../src/index';
import { industryConfig } from '../src/config';
import { hashKey } from '../src/auth';
import type { Env } from '../src/types';
import { resolve } from 'node:path';

// Synthetic data, isolated ephemeral D1 and mock AI only. Host CPU measurements
// are diagnostic; they are NOT Cloudflare Worker CPU billing measurements.
const worker=process.argv.includes('--worker');
const mf=new Miniflare({modules:true,...(worker?{scriptPath:resolve('.wrangler/build/index.js')}:{script:'export default {fetch(){return new Response("ok")}}'}),d1Databases:['DB'],compatibilityDate:'2026-05-01',compatibilityFlags:['nodejs_compat'],bindings:{AI_MODE:'mock',DEV_MODE:'1',BILLING_MODE:'mock',CHANNEL_MODE:'mock'}});
try {
 const DB=await mf.getD1Database('DB');
 for(const sql of readFileSync('src/schema.sql','utf8').split(';').map(v=>v.trim()).filter(Boolean))await DB.prepare(sql).run();
 const env:Env={DB:DB as unknown as Env['DB'],DEV_MODE:'1',AI_MODE:'mock'};
 const keys=['load-key-a','load-key-b'];
 for(const [i,industry] of ['barbershop','dentistry'].entries()){
  const tenant='load_'+i;
  await DB.prepare('INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)').bind(tenant,tenant,JSON.stringify(industryConfig(tenant,industry as 'barbershop'|'dentistry'))).run();
  await DB.prepare('INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,?)').bind(await hashKey(keys[i]),tenant).run();
  await DB.prepare("INSERT INTO offerings(tenant_id,id,name,kind,price_cents) VALUES (?,'service',?,'service',?)").bind(tenant,'Service '+i,1000+i).run();
 }
 const cpu=process.cpuUsage(),started=performance.now();
 const results=await Promise.all(Array.from({length:10},async(_,i)=>{
  const before=performance.now(),tenant=i%2;
  const url='http://localhost/api/simulator',init={method:'POST',headers:{Authorization:'Bearer '+keys[tenant],Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({message:'precios',contact:'contact-'+i,eventId:crypto.randomUUID()})};
  const response=worker?await mf.dispatchFetch(url,init):await app.request(url,init,env);
  const text=await response.text();
  if(response.status!==200)throw new Error('Load request failed: '+response.status);
  if(!text.includes('Service '+tenant)||text.includes('Service '+(1-tenant)))throw new Error('Cross-tenant response under load');
  return performance.now()-before;
 }));
 const wallMs=performance.now()-started,hostCPU=process.cpuUsage(cpu);
 const sorted=[...results].sort((a,b)=>a-b),p95=sorted[Math.ceil(sorted.length*.95)-1];
 const apiTimes=await Promise.all(Array.from({length:10},async(_,i)=>{const t=performance.now(),url='http://localhost/api/overview',init={headers:{Authorization:'Bearer '+keys[i%2]}};const r=worker?await mf.dispatchFetch(url,init):await app.request(url,init,env);if(r.status!==200)throw Error('Overview load failed');await r.text();return performance.now()-t;}));
 const apiP95=Math.max(...apiTimes);
 const report={timestamp:new Date().toISOString(),scope:worker?'local workerd executes bundled Worker + Miniflare D1; mock AI; no external calls':'local Miniflare D1; app invoked in Node; mock AI; no external calls',tenants:2,concurrentConversations:10,requests:results.length,failures:0,wallMs:Math.round(wallMs),p95Ms:Math.round(p95),apiP95Ms:Math.round(apiP95),apiTargetMet:apiP95<500,initialMockTargetMs:2000,targetMet:p95<2000,hostCpuMs:Math.round((hostCPU.user+hostCPU.system)/1000),workerCpuMeasured:false};
 mkdirSync('.wrangler',{recursive:true});writeFileSync(worker?'.wrangler/load-worker-report.json':'.wrangler/load-report.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await mf.dispose();}
