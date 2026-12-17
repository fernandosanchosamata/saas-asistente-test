import { Hono } from 'hono';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { Config } from './config';
import { localDemo, hashKey } from './auth';
import { conversation, history, mockConnection, ingest, processEvent } from './conversations';
import { deliver, zernio } from './channels';
import { billingEvent } from './billing';
import { subscription } from './operations';
import type { Bindings } from './types';
import { redactConversation, eraseBusiness } from './privacy';
import { Purpose } from './consent';

export const saas = new Hono<Bindings>();
saas.get('/manage/operations',async c=>{
 const tenant=c.get('tenant').id;
 const data=await c.env.DB.batch([
  c.env.DB.prepare("SELECT id,conversation_id,status,purpose,attempts,created_at FROM outbound_messages WHERE tenant_id=? AND status IN ('pending','sending','uncertain','failed','blocked') ORDER BY created_at DESC LIMIT 100").bind(tenant),
  c.env.DB.prepare("SELECT provider,event_id,conversation_id,status,attempts,created_at FROM webhook_events WHERE tenant_id=? AND status IN ('pending','failed') ORDER BY created_at DESC LIMIT 100").bind(tenant),
  c.env.DB.prepare("SELECT id,provider,model,status,cost_micros,reserved_micros,created_at FROM ai_calls WHERE tenant_id=? AND status IN ('pending','uncertain') ORDER BY created_at DESC LIMIT 100").bind(tenant),
 ]);
 return c.json({outbox:data[0].results,inbox:data[1].results,ai:data[2].results});
});
saas.post('/manage/events/retry',async c=>{
 const input=z.object({provider:z.enum(['mock','zernio']),eventId:z.string().min(1).max(450)}).strict().parse(await c.req.json()),tenant=c.get('tenant').id;
 const result=await c.env.DB.prepare("UPDATE webhook_events SET status='pending',attempts=0,next_attempt_at=0 WHERE tenant_id=? AND provider=? AND event_id=? AND status='failed' AND NOT EXISTS(SELECT 1 FROM conversations c WHERE c.tenant_id=webhook_events.tenant_id AND c.id=webhook_events.conversation_id AND c.lease_until>?) RETURNING event_id").bind(tenant,input.provider,input.eventId,Date.now()).first();
 if(!result)throw new HTTPException(409,{message:'El evento no está fallido o aún está en procesamiento.'});
 return c.json({queued:true,message:'El siguiente ciclo de recuperación procesará el evento; se conservan los IDs de las operaciones.'});
});
saas.get('/overview', async c => {
 const tenant = c.get('tenant'), mode = c.env.AI_MODE ?? 'mock';
 const rows = await c.env.DB.batch<{name?:string;total?:number}>([
  c.env.DB.prepare('SELECT name FROM tenants WHERE id=?').bind(tenant.id),
  c.env.DB.prepare('SELECT COUNT(*) AS total FROM conversations WHERE tenant_id=?').bind(tenant.id),
  c.env.DB.prepare("SELECT COUNT(*) AS total FROM conversations WHERE tenant_id=? AND mode='human'").bind(tenant.id),
  c.env.DB.prepare('SELECT COUNT(*) AS total FROM offerings WHERE tenant_id=? AND active=1').bind(tenant.id),
  c.env.DB.prepare("SELECT COUNT(*) AS total FROM appointments WHERE tenant_id=? AND status='booked'").bind(tenant.id),
  c.env.DB.prepare('SELECT tenant_id FROM schedule_settings WHERE tenant_id=?').bind(tenant.id),
  c.env.DB.prepare("SELECT id FROM channel_connections WHERE tenant_id=? AND provider='zernio' AND active=1 AND account_id IS NOT NULL").bind(tenant.id),
 ]);
 const rates = [Number(c.env.AI_INPUT_RATE), Number(c.env.AI_OUTPUT_RATE)].every(v => Number.isSafeInteger(v) && v > 0 && v <= 1e9);
 const credentials = !!(mode === 'openrouter' ? c.env.OPENROUTER_API_KEY : mode === 'openai' ? c.env.OPENAI_API_KEY : false);
 const configured = mode === 'mock' || credentials && rates;
 return c.json({business:{id:tenant.id,name:rows[0].results[0]?.name},config:tenant.config,version:tenant.version,
  principal:c.get('principal'),subscription:await subscription(c.env,tenant.id),demo:localDemo(c.env,c.req.url),
  counts:{conversations:rows[1].results[0]?.total??0,human:rows[2].results[0]?.total??0,offerings:rows[3].results[0]?.total??0,appointments:rows[4].results[0]?.total??0},
  setup:{hours:rows[5].results.length>0,whatsapp:{connected:rows[6].results.length>0,configured:!!c.env.ZERNIO_API_KEY&&!!c.env.ZERNIO_WEBHOOK_SECRET,mode:c.env.CHANNEL_MODE??'mock'},
   ai:{mode,configured,ready:configured&&(mode==='mock'||tenant.config.limits.monthlyAIBudgetUSD>0),verified:false}},
 });
});
saas.delete('/manage/business',async c=>{
 const input=z.object({confirmTenantId:z.string()}).strict().parse(await c.req.json());
 if(input.confirmTenantId!==c.get('tenant').id)throw new HTTPException(400,{message:'Confirm the business identifier to delete'});
 await eraseBusiness(c.env,c.get('tenant').id);
 c.header('Set-Cookie','saas_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0');
 return c.json({deleted:true});
});
saas.delete('/manage/conversations/:id/content',async c=>{
 await redactConversation(c.env,c.get('tenant').id,c.req.param('id'));
 return c.json({redacted:true,receiptsRetained:true});
});
const Id=z.string().min(1).max(200);
const owner = (role:string) => { if(role!=='owner') throw new HTTPException(403,{message:'Owner required'}); };
saas.get('/assistant',async c=>c.json(await c.env.DB.prepare('SELECT id,active,created_at FROM assistants WHERE tenant_id=?').bind(c.get('tenant').id).first()));
saas.put('/manage/config',async c=>{
 const input=z.object({expectedVersion:z.number().int().positive(),name:z.string().trim().min(1).max(100).optional(),config:Config}).strict().parse(await c.req.json());
 const tenant=c.get('tenant');
 if(input.config.tenantId!==tenant.id||input.config.limits.monthlyAIBudgetUSD!==tenant.config.limits.monthlyAIBudgetUSD) throw new HTTPException(403,{message:'Business ID and AI budget are platform controlled'});
 const result=await c.env.DB.prepare('UPDATE tenants SET config_json=?,config_version=config_version+1,name=COALESCE(?,name) WHERE id=? AND config_version=? RETURNING config_version').bind(JSON.stringify(input.config),input.name??null,tenant.id,input.expectedVersion).first();
 if(!result) throw new HTTPException(409,{message:'Configuration changed; reload'});
 return c.json(result);
});
saas.get('/hours',async c=>{
 const tenant=c.get('tenant').id, configured=!!await c.env.DB.prepare('SELECT tenant_id FROM schedule_settings WHERE tenant_id=?').bind(tenant).first();
 const rows=(await c.env.DB.prepare('SELECT weekday,start_minute,end_minute FROM business_hours WHERE tenant_id=? ORDER BY weekday').bind(tenant).all()).results;
 return c.json({configured,days:configured?rows:Array.from({length:7},(_,weekday)=>({weekday,start_minute:540,end_minute:1020}))});
});
saas.put('/manage/hours',async c=>{
 const day=z.object({weekday:z.number().int().min(0).max(6),start_minute:z.number().int().min(0).max(1410).multipleOf(30),end_minute:z.number().int().min(30).max(1440).multipleOf(30)}).strict().refine(v=>v.start_minute<v.end_minute);
 const input=z.array(day).max(7).refine(v=>new Set(v.map(d=>d.weekday)).size===v.length).parse(await c.req.json()), tenant=c.get('tenant').id;
 await c.env.DB.batch([
  c.env.DB.prepare('INSERT OR IGNORE INTO schedule_settings(tenant_id) VALUES (?)').bind(tenant),
  c.env.DB.prepare('DELETE FROM business_hours WHERE tenant_id=?').bind(tenant),
  ...input.map(d=>c.env.DB.prepare('INSERT INTO business_hours VALUES (?,?,?,?)').bind(tenant,d.weekday,d.start_minute,d.end_minute)),
  c.env.DB.prepare('UPDATE tenants SET config_version=config_version+1 WHERE id=?').bind(tenant),
 ]);
 return c.json({saved:true});
});
saas.get('/conversations',async c=>{
 const before=z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER).parse(c.req.query('before'));
 const beforeId=z.string().max(200).default('').parse(c.req.query('beforeId'));
 return c.json((await c.env.DB.prepare('SELECT c.id,c.mode,c.updated_at,p.name FROM conversations c JOIN contacts p ON p.tenant_id=c.tenant_id AND p.id=c.contact_id WHERE c.tenant_id=? AND (c.updated_at<? OR (c.updated_at=? AND c.id>?)) ORDER BY c.updated_at DESC,c.id LIMIT 50').bind(c.get('tenant').id,before,before,beforeId||'\uffff').all()).results);
});
saas.get('/conversations/:id',async c=>c.json({conversation:await conversation(c.env,c.get('tenant').id,c.req.param('id')),messages:await history(c.env,c.get('tenant').id,c.req.param('id'),z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER).parse(c.req.query('before')))}));
saas.post('/simulator',async c=>{
 const input=z.object({message:z.string().trim().min(1).max(2000),contact:z.string().min(1).max(100).default('demo-customer'),eventId:z.string().uuid()}).strict().parse(await c.req.json()), tenant=c.get('tenant');
 const connectionId=await mockConnection(c.env,tenant.id);
 const event=await ingest(c.env,{tenantId:tenant.id,connectionId,externalConversation:input.contact,contact:input.contact,name:input.contact,text:input.message,eventId:tenant.id+':'+input.eventId,provider:'mock'});
 await processEvent(c.env,event.provider,event.event_id,event); await deliver(c.env,tenant.id);
 return c.json({mode:c.env.AI_MODE??'mock',channel:'mock',conversationId:event.conversation_id,messages:await history(c.env,tenant.id,event.conversation_id,Number.MAX_SAFE_INTEGER,true)});
});
saas.patch('/conversations/:id',async c=>{
 const input=z.object({mode:z.enum(['bot','human'])}).strict().parse(await c.req.json());
 await conversation(c.env,c.get('tenant').id,c.req.param('id'));
 await c.env.DB.prepare('UPDATE conversations SET mode=?,updated_at=? WHERE tenant_id=? AND id=?').bind(input.mode,Date.now(),c.get('tenant').id,c.req.param('id')).run(); return c.json(input);
});
saas.post('/conversations/:id/reply',async c=>{
 const input=z.object({message:z.string().trim().min(1).max(2000),eventId:z.string().uuid(),purpose:Purpose.default('attention')}).strict().parse(await c.req.json()), tenant=c.get('tenant').id;
 const conv=await conversation(c.env,tenant,c.req.param('id'));
 if(conv.mode!=='human') throw new HTTPException(409,{message:'Pause the bot before replying'});
 const id=input.eventId;
 await c.env.DB.batch([
  c.env.DB.prepare('INSERT OR IGNORE INTO outbound_messages(tenant_id,id,conversation_id,inbound_id,body,created_at,purpose) VALUES (?,?,?,?,?,?,?)').bind(tenant,id,conv.id,'human:'+id,input.message,Date.now(),input.purpose),
  c.env.DB.prepare("INSERT INTO messages(tenant_id,id,conversation_id,direction,body,status,created_at) SELECT ?,?,?,'outbound',?,'queued',? WHERE changes()>0").bind(tenant,id,conv.id,input.message,Date.now()),
 ]);
 await deliver(c.env,tenant);
 const row=await c.env.DB.prepare('SELECT status FROM outbound_messages WHERE tenant_id=? AND id=?').bind(tenant,id).first<{status:string}>();
 return c.json({sent:row?.status==='sent',status:row?.status});
});
saas.get('/usage/details',async c=>{
 const tenant=c.get('tenant'), month=new Date().toISOString().slice(0,7);
 const aggregate=await c.env.DB.prepare('SELECT spent_micros,reserved_micros,calls FROM ai_usage WHERE tenant_id=? AND month=?').bind(tenant.id,month).first<{spent_micros:number;reserved_micros:number;calls:number}>();
 const budget=tenant.config.limits.monthlyAIBudgetUSD*1e6, percent=budget?Math.round(100*((aggregate?.spent_micros??0)+(aggregate?.reserved_micros??0))/budget):0;
 const calls=(await c.env.DB.prepare('SELECT provider,model,input_tokens,output_tokens,cost_micros,estimated,status,created_at FROM ai_calls WHERE tenant_id=? ORDER BY created_at DESC LIMIT 100').bind(tenant.id).all()).results;
 return c.json({mode:c.env.AI_MODE??'mock',budgetUSD:budget/1e6,aggregate,percent,alert:percent>=100?'exhausted':percent>=80?'warning':null,calls,costs:{channel:'pendiente de facturación Zernio',cloudflare:'pendiente de métricas de cuenta',payments:'simulado'}});
});
saas.get('/billing',async c=>c.json({...(await subscription(c.env,c.get('tenant').id)),mode:c.env.BILLING_MODE??'manual',events:(await c.env.DB.prepare('SELECT event_id,type,created_at FROM payment_events WHERE tenant_id=? ORDER BY created_at DESC LIMIT 50').bind(c.get('tenant').id).all()).results}));
saas.post('/billing',async c=>{
 owner(c.get('principal').role);
 if(c.env.BILLING_MODE!=='mock'&&!localDemo(c.env,c.req.url)) throw new HTTPException(403,{message:'Mock billing is disabled'});
 const input=z.object({action:z.enum(['activate','renew','fail','cancel']),eventId:z.string().uuid()}).strict().parse(await c.req.json());
 await billingEvent(c.env,c.get('tenant').id,input.eventId,input.action);return c.json({mock:true,...await subscription(c.env,c.get('tenant').id)});
});
saas.get('/manage/channel',async c=>c.json({provider:'zernio',configured:!!c.env.ZERNIO_API_KEY,webhookConfigured:!!c.env.ZERNIO_WEBHOOK_SECRET,connections:(await c.env.DB.prepare('SELECT id,provider,profile_id,account_id,active FROM channel_connections WHERE tenant_id=?').bind(c.get('tenant').id).all()).results,failures:(await c.env.DB.prepare("SELECT id,status,created_at FROM outbound_messages WHERE tenant_id=? AND status IN ('failed','uncertain') ORDER BY created_at DESC LIMIT 50").bind(c.get('tenant').id).all()).results}));
saas.post('/manage/channel/connect',async c=>{
 const base=c.env.PUBLIC_URL;
 if(!base||!base.startsWith('https://')) throw new HTTPException(503,{message:'Configure HTTPS PUBLIC_URL before connecting Zernio'});
 const tenant=c.get('tenant').id;
 let connection=await c.env.DB.prepare("SELECT id,profile_id FROM channel_connections WHERE tenant_id=? AND provider='zernio'").bind(tenant).first<{id:string;profile_id:string}>();
 if(!connection){
  const response=await zernio(c.env,'/profiles',{method:'POST',headers:{'Idempotency-Key':'profile-'+tenant},body:JSON.stringify({name:tenant,externalId:tenant})});
  if(!response.ok) throw new HTTPException(502,{message:'Zernio profile creation failed; reconcile profile before retrying'});
  const data=await response.json() as {profile:{_id:string}};
  const profileId=Id.parse(data.profile?._id),id=crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO channel_connections(tenant_id,id,provider,profile_id,active,created_at) VALUES (?,?,'zernio',?,0,?)").bind(tenant,id,profileId,Date.now()).run();connection={id,profile_id:profileId};
 }
 const state=crypto.randomUUID()+crypto.randomUUID(), redirect=new URL('/',base);redirect.searchParams.set('zernio_state',state);
 await c.env.DB.prepare('INSERT INTO channel_setup VALUES (?,?,?,?,?)').bind(await hashKey(state),tenant,c.get('principal').id,connection.profile_id,Date.now()+3600000).run();
 const response=await zernio(c.env,'/connect/whatsapp?'+new URLSearchParams({profileId:connection.profile_id,redirect_url:redirect.toString(),onboarding:'api',signup:'hosted'}));
 if(!response.ok) throw new HTTPException(502,{message:'Zernio authorization URL unavailable'});
 const data=await response.json() as {authUrl:string};const url=new URL(data.authUrl);
 if(url.protocol!=='https:'||!['zernio.com','www.facebook.com'].includes(url.hostname)) throw new HTTPException(502);
 return c.json({authUrl:url.toString()});
});
saas.post('/manage/channel/complete',async c=>{
 const input=z.object({state:z.string().min(32).max(150),accountId:Id}).strict().parse(await c.req.json()), tenant=c.get('tenant').id;
 const attempt=await c.env.DB.prepare('SELECT profile_id FROM channel_setup WHERE token_hash=? AND tenant_id=? AND user_id=? AND expires_at>?').bind(await hashKey(input.state),tenant,c.get('principal').id,Date.now()).first<{profile_id:string}>();
 if(!attempt) throw new HTTPException(400,{message:'Invalid or expired connection attempt'});
 const response=await zernio(c.env,'/accounts?'+new URLSearchParams({profileId:attempt.profile_id,platform:'whatsapp',search:input.accountId}));
 if(!response.ok) throw new HTTPException(502);
 const data=await response.json() as {accounts:{_id:string;platform:string;profileId:string|{_id:string}}[]};
 const account=data.accounts?.find(a=>a._id===input.accountId&&a.platform==='whatsapp'&&(typeof a.profileId==='string'?a.profileId:a.profileId?._id)===attempt.profile_id);
 if(!account) throw new HTTPException(403,{message:'WhatsApp account does not belong to this business profile'});
 const result=await c.env.DB.batch([
  c.env.DB.prepare('DELETE FROM channel_setup WHERE token_hash=? RETURNING token_hash').bind(await hashKey(input.state)),
  c.env.DB.prepare("UPDATE channel_connections SET account_id=?,active=1 WHERE tenant_id=? AND provider='zernio' AND profile_id=? AND changes()>0 RETURNING id").bind(input.accountId,tenant,attempt.profile_id),
 ]);
 if(!result[1].results.length) throw new HTTPException(409);
 return c.json({connected:true});
});
saas.post('/manage/outbox/:id/reconcile',async c=>{
 const input=z.object({outcome:z.enum(['sent','failed'])}).strict().parse(await c.req.json()), tenant=c.get('tenant').id;
 const result=await c.env.DB.prepare("UPDATE outbound_messages SET status=? WHERE tenant_id=? AND id=? AND status='uncertain' RETURNING id").bind(input.outcome,tenant,c.req.param('id')).first();
 if(!result) throw new HTTPException(404);
 await c.env.DB.prepare('UPDATE messages SET status=? WHERE tenant_id=? AND id=?').bind(input.outcome,tenant,c.req.param('id')).run();
 return c.json({reconciled:true});
});
