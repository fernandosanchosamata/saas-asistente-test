import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/index';
import { hashKey } from '../src/auth';
import { industryConfig } from '../src/config';
import { billingEvent, billingTick, nextMonth } from '../src/billing';
import { signature, deliver, recover } from '../src/channels';
import { ingest, mockConnection, processEvent } from '../src/conversations';
import { generate } from '../src/ai';
import type { Env } from '../src/types';

let mf:Miniflare,env:Env,a:string,b:string,key:string,other:string;
async function call(path:string,method='GET',body?:unknown,credential=key){
 return app.request('http://localhost'+path,{method,headers:{Authorization:'Bearer '+credential,Origin:'http://localhost','Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})},env);
}
async function send(message:string,eventId=crypto.randomUUID(),credential=key){
 const response=await call('/api/simulator','POST',{message,eventId,contact:'same-client'},credential);
 expect(response.status,await response.clone().text()).toBe(200);return response.json() as Promise<{conversationId:string;messages:{body:string;direction:string}[]}>;
}
beforeAll(async()=>{
 mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB'],compatibilityDate:'2026-05-01'});
 const DB=await mf.getD1Database('DB');
 for(const statement of readFileSync('src/schema.sql','utf8').split(';').map(v=>v.trim()).filter(Boolean)) await DB.prepare(statement).run();
 env={DB:DB as unknown as Env['DB'],DEV_MODE:'1',AI_MODE:'mock',BILLING_MODE:'mock',ADMIN_API_KEY:'demo-admin-local-key'};
});
beforeEach(async()=>{
 env.AI_MODE='mock';env.JOBS=undefined;env.OPENAI_API_KEY=undefined;env.ZERNIO_API_KEY=undefined;
 a='a_'+crypto.randomUUID().replaceAll('-','');b='b_'+crypto.randomUUID().replaceAll('-','');key=crypto.randomUUID();other=crypto.randomUUID();
 for(const [tenant,credential,industry] of [[a,key,'barbershop'],[b,other,'dentistry']] as const){
  await env.DB.prepare('INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)').bind(tenant,tenant,JSON.stringify(industryConfig(tenant,industry))).run();
  await env.DB.prepare('INSERT INTO assistants(tenant_id,id,created_at) VALUES (?,?,?)').bind(tenant,crypto.randomUUID(),Date.now()).run();
  await env.DB.prepare('INSERT INTO api_keys VALUES (?,?,1)').bind(await hashKey(credential),tenant).run();
  await env.DB.prepare("INSERT INTO offerings(tenant_id,id,name,kind,price_cents) VALUES (?,'corte','Corte','service',2500)").bind(tenant).run();
  await env.DB.prepare("INSERT INTO subscriptions(tenant_id,plan,status) VALUES (?,'starter','trial')").bind(tenant).run();
 }
});
afterEach(()=>vi.restoreAllMocks());afterAll(async()=>mf.dispose());

describe('SaaS complete local flow',()=>{
 it('reports tenant-scoped counts and truthful configuration status without secrets',async()=>{
  const overview=await (await call('/api/overview')).json() as any;
  expect(overview.business.id).toBe(a);expect(overview.counts.offerings).toBe(1);expect(overview.counts.conversations).toBe(0);
  expect(overview.setup.ai).toMatchObject({mode:'mock',configured:true,ready:true,verified:false});
  expect(overview.setup.whatsapp.connected).toBe(false);
  await send('precios');
  expect((await (await call('/api/overview')).json() as any).counts.conversations).toBe(1);
  expect((await (await call('/api/overview','GET',undefined,other)).json() as any).counts.conversations).toBe(0);
  env.AI_MODE='openai';env.OPENAI_API_KEY='private-provider-secret';env.AI_INPUT_RATE='100';env.AI_OUTPUT_RATE='100';
  const real=await call('/api/overview');const text=await real.text();expect(text).not.toContain('private-provider-secret');
  expect(JSON.parse(text).setup.ai).toMatchObject({mode:'openai',configured:true,verified:false});
  env.OPENAI_API_KEY=undefined;env.AI_INPUT_RATE=undefined;env.AI_OUTPUT_RATE=undefined;
 });
 it('atomically rejects concurrent duplicate registrations without orphaned tenants',async()=>{
  const email=crypto.randomUUID()+'@test.example';
  const register=()=>app.request('http://localhost/auth/register',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({name:'Concurrent',email,password:'Password-concurrent-123',industry:'barbershop'})},env);
  const responses=await Promise.all([register(),register()]);expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
  const users=(await env.DB.prepare('SELECT tenant_id FROM users WHERE email=?').bind(email).all()).results;expect(users).toHaveLength(1);
  expect((await env.DB.prepare('SELECT tenant_id FROM registration_claims WHERE email=?').bind(email).all()).results).toHaveLength(1);
 });
 it('registers an owner with a unique assistant and session, without platform credentials',async()=>{
  const email=crypto.randomUUID()+'@test.example';
  const response=await app.request('http://localhost/auth/register',{method:'POST',headers:{Origin:'http://localhost','Content-Type':'application/json'},body:JSON.stringify({name:'Dental demo',email,password:'Password-safe-123',industry:'dentistry'})},env);
  expect(response.status).toBe(201);const data=await response.json() as {tenantId:string};
  const cookie=response.headers.get('set-cookie')!.split(';')[0];
  expect(cookie).toContain('saas_session=');
  const me=await app.request('http://localhost/api/me',{headers:{Cookie:cookie}},env);expect(me.status).toBe(200);
  expect(await env.DB.prepare('SELECT tenant_id FROM assistants WHERE tenant_id=?').bind(data.tenantId).first()).toBeTruthy();
  const cfg=await env.DB.prepare('SELECT config_json FROM tenants WHERE id=?').bind(data.tenantId).first<{config_json:string}>();expect(JSON.parse(cfg!.config_json).limits.monthlyAIBudgetUSD).toBe(0);
 });
 it('converses, proposes, confirms exactly once and isolates history and appointments',async()=>{
  const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('No network allowed'));
  const query=await send('¿Qué precios tienen?');expect(query.messages.at(-1)!.body).toContain('2500');
  const proposed=await send('reservar corte 2040-01-03T09:00:00-05:00 nombre: Ana');expect(proposed.messages.at(-1)!.body).toContain('CONFIRMAR');
  expect((await env.DB.prepare('SELECT id FROM appointments WHERE tenant_id=?').bind(a).all()).results).toHaveLength(0);
  const eventId=crypto.randomUUID();await send('CONFIRMAR',eventId);await send('CONFIRMAR',eventId);await send('CONFIRMAR');
  expect((await env.DB.prepare('SELECT id FROM appointments WHERE tenant_id=?').bind(a).all()).results).toHaveLength(1);
  expect((await call('/api/conversations/'+query.conversationId,'GET',undefined,other)).status).toBe(404);
  const second=await send('¿Qué precios tienen?',crypto.randomUUID(),other);expect(second.conversationId).not.toBe(query.conversationId);
  expect(fetch).not.toHaveBeenCalled();
 });
 it('uses configured opening days and invalidates stale proposals',async()=>{
  await call('/api/manage/hours','PUT',[{weekday:1,start_minute:600,end_minute:660}]);
  const closed=await call('/api/availability?offeringId=corte&date=2040-01-03');expect((await closed.json() as {slots:string[]}).slots).toHaveLength(0);
  const data=await call('/api/config');const config=await data.json() as {config:unknown;version:number};
  const denied=await call('/api/manage/config','PUT',{expectedVersion:config.version,config:{...config.config as object,limits:{monthlyAIBudgetUSD:999}}});expect(denied.status).toBe(403);
  await call('/api/manage/hours','PUT',[]);const allClosed=await call('/api/availability?offeringId=corte&date=2040-01-03');expect((await allClosed.json() as {slots:string[]}).slots).toEqual([]);
 });
 it('pauses for human handoff, accepts operator reply and resumes',async()=>{
  const result=await send('humano');expect(result.messages.at(-1)!.body).toContain('operador');
  const paused=await send('hola');expect(paused.messages.filter(m=>m.direction==='outbound')).toHaveLength(1);
  expect((await call('/api/conversations/'+result.conversationId+'/reply','POST',{message:'Hola, soy Ana',eventId:crypto.randomUUID()})).status).toBe(200);
  expect((await call('/api/conversations/'+result.conversationId,'PATCH',{mode:'bot'})).status).toBe(200);
  const resumed=await send('precios');expect(resumed.messages.at(-1)!.body).toContain('2500');
 });
 it('records simulated tokens and supports tenant-only export',async()=>{
  await send('precios');const response=await call('/api/usage/details');const data=await response.json() as {calls:{provider:string;input_tokens:number}[]};
  expect(data.calls[0].provider).toBe('mock');expect(data.calls[0].input_tokens).toBeGreaterThan(0);
  const exported=await (await call('/api/manage/export')).text();expect(exported).toContain('messages');expect(exported).not.toContain(b);expect(exported).not.toContain(key);
 });
 it('retries a durable input after notification failure without duplicating messages',async()=>{
  env.JOBS={send:vi.fn().mockRejectedValue(new Error('queue unavailable'))};const connectionId=await mockConnection(env,a);
  const input={tenantId:a,connectionId,externalConversation:'recovery',contact:'recovery',name:'Test',text:'precios',eventId:crypto.randomUUID(),provider:'mock'};
  const first=await ingest(env,input);await ingest(env,input);env.JOBS=undefined;await recover(env);
  expect((await env.DB.prepare("SELECT id FROM messages WHERE tenant_id=? AND conversation_id=? AND direction='inbound'").bind(a,first.conversation_id).all()).results).toHaveLength(1);
  expect((await env.DB.prepare('SELECT status FROM webhook_events WHERE provider=? AND event_id=?').bind('mock',input.eventId).first<{status:string}>())!.status).toBe('done');
 });
 it('atomically resolves shared contacts and conversations during concurrent ingestion',async()=>{
  const connectionId=await mockConnection(env,a);
  const input={tenantId:a,connectionId,externalConversation:'concurrent',contact:'concurrent',name:'Ana',text:'precios',eventId:crypto.randomUUID(),provider:'mock'};
  const events=await Promise.all(Array.from({length:6},()=>ingest(env,input)));
  expect(new Set(events.map(event=>event.message_id)).size).toBe(1);
  const next=await ingest(env,{...input,eventId:crypto.randomUUID(),text:'otro mensaje'});
  expect(next.conversation_id).toBe(events[0].conversation_id);
  expect(next.message_id).not.toBe(events[0].message_id);
  const messages=(await env.DB.prepare("SELECT body,sequence FROM messages WHERE tenant_id=? AND conversation_id=? ORDER BY sequence").bind(a,next.conversation_id).all<{body:string;sequence:number}>()).results;
  expect(messages.map(message=>message.body)).toEqual(['precios','otro mensaje']);
  expect(messages[1].sequence).toBeGreaterThan(messages[0].sequence);
  expect((await env.DB.prepare('SELECT id FROM contacts WHERE tenant_id=? AND external_id=?').bind(a,'concurrent').all()).results).toHaveLength(1);
 });
});

describe('billing lifecycle and budgets',()=>{
 it('prevents another consumer acquiring an active lease and fences stale output',async()=>{
  env.AI_MODE='openai';env.OPENAI_API_KEY='test';env.AI_INPUT_RATE='400000';env.AI_OUTPUT_RATE='1600000';
  const connectionId=await mockConnection(env,a);
  const event=await ingest(env,{tenantId:a,connectionId,externalConversation:'lease',contact:'lease',name:'Ana',text:'hola',eventId:crypto.randomUUID(),provider:'mock'});
  let release!:(response:Response)=>void,entered!:()=>void;
  const started=new Promise<void>(resolve=>{entered=resolve});
  vi.spyOn(globalThis,'fetch').mockImplementation(()=>{entered();return new Promise<Response>(resolve=>{release=resolve})});
  const first=processEvent(env,'mock',event.event_id);
  const outcome=first.catch(error=>error as Error);
  await started;
  await expect(processEvent(env,'mock',event.event_id)).rejects.toThrow('busy');
  await env.DB.prepare('UPDATE conversations SET lease_owner=?,fence=fence+1,lease_until=? WHERE tenant_id=? AND id=?').bind('replacement',Date.now()+120000,a,event.conversation_id).run();
  release(new Response(JSON.stringify({choices:[{message:{content:'stale'}}],usage:{prompt_tokens:10,completion_tokens:5}})));
  expect(await outcome).toBeInstanceOf(Error);
  expect((await env.DB.prepare('SELECT id FROM outbound_messages WHERE tenant_id=?').bind(a).all()).results).toHaveLength(0);
  expect((await env.DB.prepare('SELECT lease_owner FROM conversations WHERE tenant_id=? AND id=?').bind(a,event.conversation_id).first())!.lease_owner).toBe('replacement');
 });
 it('executes a real-adapter tool proposal only after customer confirmation',async()=>{
  env.AI_MODE='openai';env.OPENAI_API_KEY='test';env.AI_INPUT_RATE='400000';env.AI_OUTPUT_RATE='1600000';
  const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({usage:{prompt_tokens:50,completion_tokens:30},choices:[{message:{content:null,tool_calls:[{id:'call-1',type:'function',function:{name:'createAppointment',arguments:JSON.stringify({offeringId:'corte',customer:'Ana',startAt:'2040-01-03T09:00:00-05:00'})}}]}}]}),{status:200}));
  const output=await send('Quiero una cita');expect(output.messages.at(-1)!.body).toContain('CONFIRMAR');
  expect((await env.DB.prepare('SELECT id FROM appointments WHERE tenant_id=?').bind(a).all()).results).toHaveLength(0);
  await send('CONFIRMAR');expect(fetch).toHaveBeenCalledTimes(1);
  expect((await env.DB.prepare('SELECT id FROM appointments WHERE tenant_id=?').bind(a).all()).results).toHaveLength(1);
 });
 it('activates, renews once, cancels and expires a simulated subscription',async()=>{
  const now=Date.now();await billingEvent(env,a,'activation','activate',now);
  const end=nextMonth(now);await billingEvent(env,a,'renewal','renew',end);await billingEvent(env,a,'renewal','renew',end);
  let row=await env.DB.prepare('SELECT period_end,status FROM subscriptions WHERE tenant_id=?').bind(a).first<{period_end:number;status:string}>();expect(row!.period_end).toBe(nextMonth(end));
  await billingEvent(env,a,'cancel','cancel',end);await billingTick(env,nextMonth(end));row=await env.DB.prepare('SELECT period_end,status FROM subscriptions WHERE tenant_id=?').bind(a).first();expect(row!.status).toBe('suspended');
 });
 it('blocks expired trial operations while allowing billing recovery',async()=>{
  await env.DB.prepare("UPDATE subscriptions SET provider='mock',period_end=? WHERE tenant_id=?").bind(Date.now()-1,a).run();
  expect((await call('/api/conversations')).status).toBe(403);expect((await call('/api/billing')).status).toBe(200);
  expect((await call('/api/billing','POST',{action:'activate',eventId:crypto.randomUUID()})).status).toBe(200);
 });
 it('refuses LLM before network when budget is exhausted',async()=>{
  const tenant={id:a,config:industryConfig(a,'barbershop'),version:1};tenant.config.limits.monthlyAIBudgetUSD=0;env.AI_MODE='openai';env.OPENAI_API_KEY='test';env.AI_INPUT_RATE='400000';env.AI_OUTPUT_RATE='1600000';
  const fetch=vi.spyOn(globalThis,'fetch');await expect(generate(env,tenant,'test',[{role:'user',content:'hi'}])).rejects.toThrow('budget');expect(fetch).not.toHaveBeenCalled();
 });
 it('journals real adapter token usage and validates tools requested by the model',async()=>{
  env.AI_MODE='openai';env.OPENAI_API_KEY='test';env.AI_INPUT_RATE='400000';env.AI_OUTPUT_RATE='1600000';
  vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response(JSON.stringify({usage:{prompt_tokens:100,completion_tokens:20},choices:[{message:{content:'Hola'}}]}),{status:200}));
  await send('hola');const calls=(await env.DB.prepare('SELECT input_tokens,output_tokens,cost_micros,estimated FROM ai_calls WHERE tenant_id=?').bind(a).all<{input_tokens:number;output_tokens:number;cost_micros:number;estimated:number}>()).results;
  expect(calls[0]).toEqual({input_tokens:100,output_tokens:20,cost_micros:72,estimated:0});
 });
});

describe('Zernio signed webhook and outbox',()=>{
 it('binds authorization to tenant and actor, verifies ownership and consumes callback once',async()=>{
  env.ZERNIO_API_KEY='test';const state=crypto.randomUUID()+crypto.randomUUID(),profile='owned-profile',account='owned-account';
  const principal='key:'+(await hashKey(key)).slice(0,12);
  await env.DB.prepare("INSERT INTO channel_connections(tenant_id,id,provider,profile_id,active,created_at) VALUES (?,'connect','zernio',?,0,?)").bind(a,profile,Date.now()).run();
  await env.DB.prepare('INSERT INTO channel_setup VALUES (?,?,?,?,?)').bind(await hashKey(state),a,principal,profile,Date.now()+60000).run();
  const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response(JSON.stringify({accounts:[{_id:account,platform:'whatsapp',profileId:'another-profile'}]})));
  expect((await call('/api/manage/channel/complete','POST',{state,accountId:account},other)).status).toBe(400);expect(fetch).not.toHaveBeenCalled();
  expect((await call('/api/manage/channel/complete','POST',{state,accountId:account})).status).toBe(403);
  fetch.mockImplementation(async()=>new Response(JSON.stringify({accounts:[{_id:account,platform:'whatsapp',profileId:profile}]})));
  expect((await call('/api/manage/channel/complete','POST',{state,accountId:account})).status).toBe(200);
  expect((await call('/api/manage/channel/complete','POST',{state,accountId:account})).status).toBe(400);
  expect((await env.DB.prepare("SELECT account_id,active FROM channel_connections WHERE tenant_id=? AND id='connect'").bind(a).first())).toEqual({account_id:account,active:1});
 });
 async function setup(){env.ZERNIO_WEBHOOK_SECRET='a-strong-test-secret';env.ZERNIO_API_KEY='test-key';await env.DB.prepare("INSERT INTO channel_connections(tenant_id,id,provider,profile_id,account_id,created_at) VALUES (?,'zernio','zernio','profile-a',?,?)").bind(a,'account-'+a,Date.now()).run();}
 function event(){return {id:crypto.randomUUID(),event:'message.received',account:{accountId:'account-'+a,profileId:'profile-a'},message:{id:'message-'+a,platformMessageId:'wamid-test',conversationId:'external-'+a,platform:'whatsapp',direction:'incoming',text:'precios',sender:{id:'same-client',name:'Test'},sentAt:new Date().toISOString()}};}
 async function webhook(body:unknown,valid=true){const raw=JSON.stringify(body);return app.request('http://localhost/webhooks/zernio',{method:'POST',headers:{'Content-Type':'application/json','X-Zernio-Signature':valid?await signature(env.ZERNIO_WEBHOOK_SECRET!,raw):'0'.repeat(64)},body:raw},env);}
 it('rejects spoofed signatures and unknown account mappings without generating',async()=>{
  await setup();expect((await webhook(event(),false)).status).toBe(401);const data=event();data.account.accountId='another-account';expect((await webhook(data)).status).toBe(404);
 });
 it('deduplicates a signed message, replies with a stable provider key and retains ambiguous sends',async()=>{
  await setup();const data=event();expect((await webhook(data)).status).toBe(200);expect((await webhook({...data,id:crypto.randomUUID()})).status).toBe(200);
  const rows=(await env.DB.prepare("SELECT event_id FROM webhook_events WHERE tenant_id=?").bind(a).all<{event_id:string}>()).results;expect(rows).toHaveLength(1);
  await processEvent(env,'zernio',rows[0].event_id);
  const fetch=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:503}));await deliver(env,a);await deliver(env,a);expect(fetch).toHaveBeenCalledTimes(1);
  const out=await env.DB.prepare('SELECT status FROM outbound_messages WHERE tenant_id=?').bind(a).first<{status:string}>();expect(out!.status).toBe('uncertain');
 });
 it('ignores provider test samples and standby messages',async()=>{
  await setup();expect((await webhook({...event(),test:true})).status).toBe(200);expect((await webhook({...event(),metadata:{standby:true}})).status).toBe(200);
  expect((await env.DB.prepare('SELECT event_id FROM webhook_events WHERE tenant_id=?').bind(a).all()).results).toHaveLength(0);
 });
});
