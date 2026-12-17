import { Hono } from 'hono';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { ingest, processEvent } from './conversations';
import type { Bindings, Env } from './types';
import { hashKey } from './auth';
import { deliveryPolicy, allowed } from './consent';
import { recoverAI } from './ai';

export async function zernio(env: Env, path: string, init: RequestInit = {}) {
 if (!env.ZERNIO_API_KEY) throw new HTTPException(503,{message:'Zernio API key missing'});
 return fetch('https://zernio.com/api/v1'+path, { ...init, signal:AbortSignal.timeout(10000), headers:{ Authorization:`Bearer ${env.ZERNIO_API_KEY}`,'Content-Type':'application/json',...init.headers } });
}
export async function signature(secret: string, raw: string) {
 const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw)))].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export const webhook = new Hono<Bindings>();
const inbound = z.object({
 id:z.string().min(1).max(200),event:z.literal('message.received'),test:z.boolean().optional(),
 account:z.object({accountId:z.string().min(1).max(200),profileId:z.string().min(1).max(200)}),
 message:z.object({id:z.string().min(1).max(200),conversationId:z.string().min(1).max(200),platform:z.literal('whatsapp'),direction:z.enum(['incoming','outgoing']),text:z.string().max(2000).nullable(),sender:z.object({id:z.string().min(1).max(200),name:z.string().max(120).optional()}),sentAt:z.iso.datetime({offset:true})}),
 metadata:z.object({standby:z.boolean().optional()}).nullable().optional(),
});
webhook.post('/',async c=>{
 if (!c.env.ZERNIO_WEBHOOK_SECRET) throw new HTTPException(503,{message:'Webhook disabled'});
 const raw = await c.req.text(), provided = c.req.header('X-Zernio-Signature') ?? '';
 if (!/^[a-f0-9]{64}$/.test(provided)) throw new HTTPException(401);
 const expected = await signature(c.env.ZERNIO_WEBHOOK_SECRET,raw);
 let diff = 0; for(let i=0;i<64;i++) diff |= expected.charCodeAt(i)^provided.charCodeAt(i);
 if(diff) throw new HTTPException(401);
 const parsed = JSON.parse(raw) as {event?:string};
 if(parsed.event!=='message.received') return c.json({accepted:true,ignored:true});
 const event = inbound.parse(parsed);
 if(event.test||event.metadata?.standby||event.message.direction!=='incoming'||!event.message.text) return c.json({accepted:true,ignored:true});
 const connection = await c.env.DB.prepare("SELECT tenant_id,id FROM channel_connections WHERE provider='zernio' AND account_id=? AND profile_id=? AND active=1").bind(event.account.accountId,event.account.profileId).first<{tenant_id:string;id:string}>();
 if(!connection) throw new HTTPException(404,{message:'Unknown channel account'});
 // Use platform identity as a second dedupe key: providers can emit another event
 // ID for the same message. The canonical account+message key is deterministic.
 const canonical = event.account.accountId+':'+event.message.id;
 if(await c.env.DB.prepare('SELECT event_hash FROM erased_event_receipts WHERE event_hash=? AND expires_at>?').bind(await hashKey('zernio:'+canonical),Date.now()).first())return c.json({accepted:true,ignored:true});
 await ingest(c.env,{tenantId:connection.tenant_id,connectionId:connection.id,externalConversation:event.message.conversationId,contact:event.message.sender.id,name:event.message.sender.name??'Cliente',text:event.message.text,eventId:canonical,provider:'zernio',sentAt:Math.min(Date.now(),Date.parse(event.message.sentAt))});
 return c.json({accepted:true});
});

export async function deliver(env: Env, tenantId?: string) {
 const rows = (await env.DB.prepare(`SELECT o.*,c.external_id,cc.account_id,cc.provider,cc.active FROM outbound_messages o JOIN conversations c ON c.tenant_id=o.tenant_id AND c.id=o.conversation_id JOIN channel_connections cc ON cc.tenant_id=c.tenant_id AND cc.id=c.connection_id WHERE o.status='pending' AND o.next_attempt_at<=? ${tenantId?'AND o.tenant_id=?':''} ORDER BY o.created_at LIMIT 25`).bind(...(tenantId?[Date.now(),tenantId]:[Date.now()])).all<{tenant_id:string;id:string;body:string;external_id:string;account_id:string;provider:string;active:number;conversation_id:string}>()).results;
 for(const row of rows){
  if(row.provider==='mock'){
   await env.DB.batch([
    env.DB.prepare(`UPDATE outbound_messages AS o SET status=CASE
      WHEN NOT EXISTS(SELECT 1 FROM conversations c JOIN channel_connections cc ON cc.tenant_id=c.tenant_id AND cc.id=c.connection_id WHERE c.tenant_id=o.tenant_id AND c.id=o.conversation_id AND cc.active=1) THEN 'failed'
      WHEN EXISTS(SELECT 1 FROM conversations c WHERE c.tenant_id=o.tenant_id AND c.id=o.conversation_id AND ${deliveryPolicy}) THEN 'sent' ELSE 'blocked' END,attempts=attempts+1 WHERE tenant_id=? AND id=? AND status='pending'`).bind(Date.now()-86400000,row.tenant_id,row.id),
    env.DB.prepare('UPDATE messages SET status=(SELECT status FROM outbound_messages WHERE tenant_id=? AND id=?) WHERE tenant_id=? AND id=?').bind(row.tenant_id,row.id,row.tenant_id,row.id),
   ]);continue;
  }
  const claimed = await env.DB.prepare(`UPDATE outbound_messages AS o SET status='sending',attempts=attempts+1,next_attempt_at=? WHERE tenant_id=? AND id=? AND status='pending' AND EXISTS(SELECT 1 FROM conversations c WHERE c.tenant_id=o.tenant_id AND c.id=o.conversation_id AND ${deliveryPolicy}) RETURNING id`).bind(Date.now()+120000,row.tenant_id,row.id,Date.now()-86400000).first();
  if(!claimed){
   await env.DB.batch([
    env.DB.prepare(`UPDATE outbound_messages AS o SET status='blocked' WHERE tenant_id=? AND id=? AND status='pending' AND NOT EXISTS(SELECT 1 FROM conversations c WHERE c.tenant_id=o.tenant_id AND c.id=o.conversation_id AND ${deliveryPolicy})`).bind(row.tenant_id,row.id,Date.now()-86400000),
    env.DB.prepare("UPDATE messages SET status='blocked' WHERE tenant_id=? AND id=? AND EXISTS(SELECT 1 FROM outbound_messages WHERE tenant_id=? AND id=? AND status='blocked')").bind(row.tenant_id,row.id,row.tenant_id,row.id),
   ]);continue;
  }
  let status='sent',providerId:string|null=null;
  if(!await allowed(env,row.tenant_id,row.id))status='blocked';
  else if(!row.active) status='failed';
  else if(row.provider==='zernio'){
   const recent = await env.DB.prepare("SELECT created_at FROM messages WHERE tenant_id=? AND conversation_id=? AND direction='inbound' ORDER BY sequence DESC LIMIT 1").bind(row.tenant_id,row.conversation_id).first<{created_at:number}>();
   if(!recent||recent.created_at<Date.now()-24*3600000) status='failed';
   else try {
    const response = await zernio(env,`/inbox/conversations/${encodeURIComponent(row.external_id)}/messages`,{method:'POST',headers:{'Idempotency-Key':row.id},body:JSON.stringify({accountId:row.account_id,message:row.body})});
    if(response.status===429||response.status===409) status='pending';
    else if(response.status>=500) status='uncertain';
    else if(!response.ok) status='failed';
    else { const body=await response.json() as {success?:boolean;data?:{messageId?:string}}; status=body.success===false?'uncertain':'sent';providerId=body.data?.messageId??null; }
   } catch { status='uncertain'; }
  }
  await env.DB.batch([
   env.DB.prepare('UPDATE outbound_messages SET status=?,provider_id=?,next_attempt_at=? WHERE tenant_id=? AND id=?').bind(status,providerId,Date.now()+60000,row.tenant_id,row.id),
   env.DB.prepare('UPDATE messages SET status=? WHERE tenant_id=? AND id=?').bind(status,row.tenant_id,row.id),
  ]);
 }
}

export async function recover(env: Env){
 await recoverAI(env);
 // A process may have died after provider acceptance. Never blindly resend.
 await env.DB.prepare("UPDATE outbound_messages SET status='uncertain' WHERE status='sending' AND next_attempt_at<?").bind(Date.now()).run();
 await env.DB.prepare("UPDATE messages SET status='uncertain' WHERE status='queued' AND EXISTS(SELECT 1 FROM outbound_messages o WHERE o.tenant_id=messages.tenant_id AND o.id=messages.id AND o.status='uncertain')").run();
 const events=(await env.DB.prepare("SELECT provider,event_id FROM webhook_events WHERE status='pending' AND next_attempt_at<=? ORDER BY created_at LIMIT 25").bind(Date.now()).all<{provider:string;event_id:string}>()).results;
 for(const row of events){
  try { if(env.JOBS) await env.JOBS.send({provider:row.provider,eventId:row.event_id}); else await processEvent(env,row.provider,row.event_id); }
  catch { /* next run retries durable state; failed events remain visible */ }
 }
 await deliver(env);
}
