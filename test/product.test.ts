import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { beforeAll,beforeEach,afterAll,afterEach,it,expect,vi } from 'vitest';
import { app } from '../src/index';
import { industryConfig } from '../src/config';
import { hashKey } from '../src/auth';
import { passwordHash } from '../src/passwords';
import { ingest,mockConnection,processEvent,loadTenant } from '../src/conversations';
import { executeTool } from '../src/modules';
import { deliver } from '../src/channels';
import { recoverAI,generate } from '../src/ai';
import type { Env } from '../src/types';

let mf:Miniflare,env:Env,tenant:string,other:string,key:string,contact:string,cid:string;
async function request(path:string,method='GET',body?:unknown,credential=key){return app.request('http://localhost'+path,{method,headers:{Origin:'http://localhost','Content-Type':'application/json',...(path.startsWith('/api/')?{Authorization:'Bearer '+credential}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})},env);}
async function send(text:string,eventId=crypto.randomUUID(),process=true){
 const connection=await mockConnection(env,tenant);
 const event=await ingest(env,{tenantId:tenant,connectionId:connection,externalConversation:'customer',contact:'customer',name:'Ana',text,eventId,provider:'mock'});
 cid=event.conversation_id;
 const row=await env.DB.prepare('SELECT contact_id FROM conversations WHERE tenant_id=? AND id=?').bind(tenant,cid).first<{contact_id:string}>();contact=row!.contact_id;
 if(process){await processEvent(env,'mock',eventId);await deliver(env,tenant);}
 return event;
}
async function state(purpose='marketing'){
 return env.DB.prepare('SELECT state FROM contact_consents WHERE tenant_id=? AND contact_id=? AND purpose=?').bind(tenant,contact,purpose).first<{state:string}>();
}
beforeAll(async()=>{mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB'],compatibilityDate:'2026-05-01'});const db=await mf.getD1Database('DB');for(const s of readFileSync('src/schema.sql','utf8').split(';').map(v=>v.trim()).filter(Boolean))await db.prepare(s).run();env={DB:db as unknown as Env['DB'],DEV_MODE:'1',AI_MODE:'mock',BILLING_MODE:'mock'};});
beforeEach(async()=>{
 env.AI_MODE='mock';env.OPENAI_API_KEY=undefined;env.ZERNIO_API_KEY=undefined;
 tenant='test_'+crypto.randomUUID().replaceAll('-','');other='other_'+crypto.randomUUID().replaceAll('-','');key=crypto.randomUUID();
 await env.DB.prepare('DELETE FROM rate_buckets').run();
 for(const id of [tenant,other]){
  await env.DB.prepare('INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)').bind(id,'Demo',JSON.stringify(industryConfig(id,'barbershop'))).run();
  await env.DB.prepare('INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,?)').bind(await hashKey(id===tenant?key:other),id).run();
  await env.DB.prepare("INSERT INTO offerings(tenant_id,id,name,kind,price_cents) VALUES (?,'corte','Corte','service',2500)").bind(id).run();
 }
});
afterEach(()=>vi.restoreAllMocks());afterAll(()=>mf.dispose());

it('stores the complete business profile, rejects stale edits, cross-tenant reads and budget changes',async()=>{
 const input={expectedVersion:1,name:'Comercial',legalName:'Empresa SAC',taxId:'RUC-TEST',phone:'+51 999 888 777',email:'info@test.example',website:'https://test.example',address:'Calle 1',city:'Lima',country:'Perú',description:'Negocio de prueba',consentNotice:'Autorizas las finalidades indicadas. Envía BAJA para retirar.'};
 expect((await request('/api/manage/business','PUT',input)).status).toBe(200);
 const saved=await (await request('/api/business')).json() as any;expect(saved.business).toMatchObject({name:'Comercial',address:'Calle 1',phone:'+51 999 888 777'});
 expect((await request('/api/manage/business','PUT',{...input,name:'Stale'})).status).toBe(409);
 expect((await (await request('/api/business','GET',undefined,other)).json() as any).business.address).toBe('');
 expect((await request('/api/manage/business','PUT',{...input,expectedVersion:2,website:'javascript:alert(1)'})).status).toBe(400);
 const config=industryConfig(tenant,'barbershop');config.limits.monthlyAIBudgetUSD+=1;
 expect((await request('/api/manage/config','PUT',{expectedVersion:2,config})).status).toBe(403);
});
it('applies capability changes at backend even when a caller requests a disabled tool',async()=>{
 const config=industryConfig(tenant,'barbershop');config.features.appointments=false;config.tools=config.tools.filter(t=>!['createAppointment','getAvailability'].includes(t));
 expect((await request('/api/manage/config','PUT',{expectedVersion:1,config})).status).toBe(200);
 expect((await request('/api/availability?offeringId=corte&date=2040-01-03')).status).toBe(403);
 expect((await request('/api/appointments','POST',{offeringId:'corte',customer:'Ana',startAt:'2040-01-03T09:00:00-05:00'})).status).toBe(403);
});
it('requires a shown notice, records versioned opt-in and never infers marketing from an inquiry',async()=>{
 await send('precios');expect(await state()).toBeNull();
 await send('ACEPTO MARKETING');expect(await state()).toBeNull();
 await send('CONSENTIMIENTO');const event=crypto.randomUUID();await send('ACEPTO MARKETING',event);expect((await state())?.state).toBe('granted');
 await send('ACEPTO MARKETING',event);
 const rows=(await env.DB.prepare('SELECT evidence,notice_version FROM consent_events WHERE tenant_id=?').bind(tenant).all()).results;
 expect(rows).toHaveLength(1);expect(rows[0].notice_version).toBe('demo-v1');expect(String(rows[0].evidence)).toContain('noticeText');
 expect((await request('/api/contacts/'+contact+'/consents','GET',undefined,other)).status).toBe(404);
});
it('blocks unauthorised operator marketing, cancels pending deliveries on immediate opt-out and keeps care separate',async()=>{
 await send('precios');await request('/api/conversations/'+cid,'PATCH',{mode:'human'});
 const denied=await request('/api/conversations/'+cid+'/reply','POST',{message:'Oferta',eventId:crypto.randomUUID(),purpose:'marketing'});expect((await denied.json() as any).status).toBe('blocked');
 await send('CONSENTIMIENTO');await send('ACEPTO MARKETING');
 const pending=crypto.randomUUID();await env.DB.prepare("INSERT INTO outbound_messages(tenant_id,id,conversation_id,inbound_id,body,created_at,purpose) VALUES (?,?,?,'campaign','Pendiente',?,'marketing')").bind(tenant,pending,cid,Date.now()).run();
 await send('BAJA MARKETING',crypto.randomUUID(),false);
 expect((await env.DB.prepare('SELECT status FROM outbound_messages WHERE tenant_id=? AND id=?').bind(tenant,pending).first())!.status).toBe('blocked');
 await deliver(env,tenant);expect((await state())?.state).toBe('withdrawn');expect(await state('attention')).toBeNull();
 const care=await request('/api/conversations/'+cid+'/reply','POST',{message:'Respuesta a tu consulta',eventId:crypto.randomUUID()});expect((await care.json() as any).status).toBe('sent');
});
it('processes global BAJA without LLM, blocks further care, and requires explicit reauthorization',async()=>{
 await send('precios');await send('BAJA');const before=(await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_calls WHERE tenant_id=?').bind(tenant).first())!.n;
 await send('precios');expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_calls WHERE tenant_id=?').bind(tenant).first())!.n).toBe(before);
 for(const p of ['attention','marketing','reminders'])expect((await state(p))?.state).toBe('withdrawn');
 await send('CONSENTIMIENTO');await send('ACEPTO ATENCION');expect((await state('attention'))?.state).toBe('granted');expect((await state())?.state).toBe('withdrawn');
 await send('precios');expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_calls WHERE tenant_id=?').bind(tenant).first())!.n).toBe(Number(before)+1);
});
it('deduplicates manual evidence and rejects reuse with a different intent',async()=>{
 await send('precios');const input={eventId:crypto.randomUUID(),purpose:'reminders',state:'granted',evidence:'Formulario externo referencia 123',noticeVersion:'demo-v1'};
 const url='/api/manage/contacts/'+contact+'/consents';expect((await request(url,'POST',input)).status).toBe(200);expect((await request(url,'POST',input)).status).toBe(200);
 expect((await request(url,'POST',{...input,state:'withdrawn'})).status).toBe(409);
 expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM consent_events WHERE tenant_id=?').bind(tenant).first())!.n).toBe(1);
});
it('recovers access once, revokes existing sessions and never exposes its test mailbox remotely',async()=>{
 const user=crypto.randomUUID(),email=user+'@test.example';await env.DB.prepare("INSERT INTO users(id,tenant_id,email,role,password_hash) VALUES (?,?,?,'owner',?)").bind(user,tenant,email,await passwordHash('Password-before-123')).run();
 const oldSession='old-session-token';await env.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await hashKey(oldSession),user,Date.now()+999999).run();
 expect((await request('/auth/recover','POST',{email})).status).toBe(200);
 const mailbox=await (await request('/auth/local-mailbox')).json() as any[];const token=mailbox.find(m=>m.email===email).body.split('token=')[1];
 const results=await Promise.all([request('/auth/reset','POST',{token,password:'Password-after-123'}),request('/auth/reset','POST',{token,password:'Password-after-456'})]);expect(results.filter(r=>r.status===200)).toHaveLength(1);
 expect((await env.DB.prepare('SELECT * FROM sessions WHERE user_id=?').bind(user).all()).results).toHaveLength(0);
 expect((await request('/auth/reset','POST',{token,password:'Password-third-123'})).status).toBe(400);
 expect((await app.request('https://app.example/auth/local-mailbox',{},env)).status).toBe(404);
 expect((await app.request('http://localhost/auth/local-mailbox',{}, {...env,DEV_MODE:'0'})).status).toBe(404);
});
it('settles stale AI reservations conservatively exactly once',async()=>{
 const now=Date.now(),id=crypto.randomUUID(),month=new Date(now).toISOString().slice(0,7);
 await env.DB.prepare('INSERT INTO ai_usage(tenant_id,month,reserved_micros) VALUES (?,?,9000)').bind(tenant,month).run();
 await env.DB.prepare("INSERT INTO ai_calls(tenant_id,id,message_id,provider,model,input_rate,output_rate,reserved_micros,created_at) VALUES (?,?,'crash','openai','test',1,1,9000,?)").bind(tenant,id,now-180000).run();
 await recoverAI(env,now);await recoverAI(env,now);
 expect(await env.DB.prepare('SELECT reserved_micros,spent_micros,calls FROM ai_usage WHERE tenant_id=?').bind(tenant).first()).toMatchObject({reserved_micros:0,spent_micros:9000,calls:1});
 expect(await env.DB.prepare('SELECT status,cost_micros FROM ai_calls WHERE tenant_id=?').bind(tenant).first()).toMatchObject({status:'uncertain',cost_micros:9000});
});
it('uses the same usage ledger in chat and conversational mock paths',async()=>{
 await request('/api/chat','POST',{message:'precios'});await send('precios');
 expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM ai_calls WHERE tenant_id=?').bind(tenant).first())!.n).toBe(2);
 expect((await env.DB.prepare('SELECT calls FROM ai_usage WHERE tenant_id=?').bind(tenant).first())!.calls).toBe(2);
});
it('recovers a committed confirmation after a crash without writing a duplicate operation',async()=>{
 await send('reservar corte 2040-01-03T09:00:00-05:00 nombre: Ana');
 const proposal=await env.DB.prepare("SELECT id,args_json FROM confirmations WHERE tenant_id=? AND status='pending'").bind(tenant).first<{id:string;args_json:string}>();
 expect(proposal).toBeTruthy();
 await executeTool(env,await loadTenant(env,tenant),'createAppointment',JSON.parse(proposal!.args_json).input,true,proposal!.id);
 await env.DB.prepare("UPDATE confirmations SET status='processing',expires_at=0 WHERE tenant_id=? AND id=?").bind(tenant,proposal!.id).run();
 await send('CONFIRMAR');
 expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM appointments WHERE tenant_id=?').bind(tenant).first())!.n).toBe(1);
 expect((await env.DB.prepare('SELECT status FROM confirmations WHERE tenant_id=?').bind(tenant).first())!.status).toBe('done');
});
it('rejects a stale lease at the actual appointment write',async()=>{
 await send('precios');
 const t=await loadTenant(env,tenant);
 await expect(executeTool(env,t,'createAppointment',{offeringId:'corte',customer:'Ana',startAt:'2040-01-03T09:00:00-05:00'},true,crypto.randomUUID(),{conversationId:cid,owner:'lost',fence:0,deadline:Date.now()+60000})).rejects.toThrow();
 expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM appointments WHERE tenant_id=?').bind(tenant).first())!.n).toBe(0);
});
it('migrates an existing PBKDF2 identity on successful login without changing its tenant',async()=>{
 const password='Legacy-password-123',salt=new Uint8Array(16).fill(7),hex=(v:ArrayBuffer|Uint8Array)=>[...new Uint8Array(v)].map(b=>b.toString(16).padStart(2,'0')).join('');
 const cryptoKey=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const hash='pbkdf2$100000$'+hex(salt)+'$'+hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt},cryptoKey,256));
 const id=crypto.randomUUID(),email=id+'@test.example';await env.DB.prepare("INSERT INTO users(id,tenant_id,email,role,password_hash) VALUES (?,?,?,'owner',?)").bind(id,tenant,email,hash).run();
 expect((await request('/auth/login','POST',{email,password})).status).toBe(200);
 const user=await env.DB.prepare('SELECT tenant_id,password_hash FROM users WHERE id=?').bind(id).first<{tenant_id:string;password_hash:string}>();expect(user?.tenant_id).toBe(tenant);expect(user?.password_hash.startsWith('scrypt$')).toBe(true);
});
it('does not resend a delivery already in flight when a withdrawal arrives during the provider request',async()=>{
 await env.DB.prepare('INSERT INTO assistants VALUES (?,?,1,?)').bind(tenant,crypto.randomUUID(),Date.now()).run();
 await env.DB.prepare("INSERT INTO channel_connections(tenant_id,id,provider,profile_id,account_id,created_at) VALUES (?,'z','zernio','p',?,?)").bind(tenant,tenant,Date.now()).run();
 const event=await ingest(env,{tenantId:tenant,connectionId:'z',externalConversation:'external',contact:'phone',name:'Cliente',text:'precios',eventId:crypto.randomUUID(),provider:'zernio'});
 await processEvent(env,event.provider,event.event_id);env.ZERNIO_API_KEY='test';
 const fetch=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>{
  await ingest(env,{tenantId:tenant,connectionId:'z',externalConversation:'external',contact:'phone',name:'Cliente',text:'BAJA',eventId:crypto.randomUUID(),provider:'zernio'});
  return Response.json({success:true,data:{messageId:'provider-id'}});
 });
 await deliver(env,tenant);await deliver(env,tenant);expect(fetch).toHaveBeenCalledTimes(1);
 expect((await env.DB.prepare("SELECT state FROM contact_consents WHERE tenant_id=? AND purpose='attention'").bind(tenant).first())!.state).toBe('withdrawn');
 expect((await env.DB.prepare('SELECT status FROM outbound_messages WHERE tenant_id=?').bind(tenant).first())!.status).toBe('sent');
});
