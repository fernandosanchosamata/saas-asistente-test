import { HTTPException } from 'hono/http-exception';
import type { Env } from './types';
import { hashKey } from './auth';

export async function eraseBusiness(env:Env,tenant:string){
 const busy=await env.DB.prepare('SELECT id FROM conversations WHERE tenant_id=? AND lease_until>? LIMIT 1').bind(tenant,Date.now()).first();
 if(busy)throw new HTTPException(409,{message:'Wait for active processing before deleting the business'});
 const uncertain=await env.DB.prepare("SELECT id FROM outbound_messages WHERE tenant_id=? AND status IN ('sending','uncertain') LIMIT 1").bind(tenant).first();
 if(uncertain)throw new HTTPException(409,{message:'Reconcile uncertain deliveries before deletion'});
 const events=(await env.DB.prepare('SELECT provider,event_id FROM webhook_events WHERE tenant_id=?').bind(tenant).all<{provider:string;event_id:string}>()).results;
 const receipts=await Promise.all(events.map(async e=>env.DB.prepare('INSERT OR IGNORE INTO erased_event_receipts VALUES (?,?)').bind(await hashKey(e.provider+':'+e.event_id),Date.now()+60*86400000)));
 await env.DB.batch([
  ...receipts,
  env.DB.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id=?)').bind(tenant),
  env.DB.prepare('DELETE FROM invitations WHERE user_id IN (SELECT id FROM users WHERE tenant_id=?)').bind(tenant),
  ...['users','quotation_lines','quotations','appointments','offerings','subscriptions','ai_usage','api_keys','idempotency','audit_log'].map(table=>env.DB.prepare(`DELETE FROM ${table} WHERE tenant_id=?`).bind(tenant)),
  env.DB.prepare('DELETE FROM tenants WHERE id=?').bind(tenant),
 ]);
}

// Redaction preserves identities used for deduplication and action receipts.
// Physical deletion of these receipts could replay an old reservation.
export async function redactConversation(env: Env, tenant: string, id: string) {
 const row=await env.DB.prepare('SELECT contact_id,lease_until FROM conversations WHERE tenant_id=? AND id=?').bind(tenant,id).first<{contact_id:string;lease_until:number}>();
 if(!row) throw new HTTPException(404);
 if(row.lease_until>Date.now()) throw new HTTPException(409,{message:'Conversation is processing'});
 const pending=await env.DB.prepare("SELECT id FROM outbound_messages WHERE tenant_id=? AND conversation_id=? AND status IN ('pending','sending','uncertain') LIMIT 1").bind(tenant,id).first();
 if(pending) throw new HTTPException(409,{message:'Resolve pending delivery before redaction'});
 await env.DB.batch([
  env.DB.prepare("UPDATE messages SET body='[eliminado]' WHERE tenant_id=? AND conversation_id=?").bind(tenant,id),
  env.DB.prepare("UPDATE outbound_messages SET body='[eliminado]' WHERE tenant_id=? AND conversation_id=?").bind(tenant,id),
  env.DB.prepare("UPDATE confirmations SET args_json='{}',result_json=NULL,status='expired' WHERE tenant_id=? AND conversation_id=?").bind(tenant,id),
  env.DB.prepare("UPDATE contacts SET name='Contacto eliminado' WHERE tenant_id=? AND id=?").bind(tenant,row.contact_id),
  env.DB.prepare("UPDATE conversations SET mode='human' WHERE tenant_id=? AND id=?").bind(tenant,id),
  env.DB.prepare("UPDATE consent_commands SET response=NULL WHERE tenant_id=? AND contact_id=?").bind(tenant,row.contact_id),
  env.DB.prepare("UPDATE consent_events SET evidence='[eliminado]' WHERE tenant_id=? AND contact_id=?").bind(tenant,row.contact_id),
  env.DB.prepare('DELETE FROM consent_requests WHERE tenant_id=? AND contact_id=?').bind(tenant,row.contact_id),
 ]);
}
export async function retain(env: Env, now=Date.now()) {
 const rows=(await env.DB.prepare("SELECT tenant_id,id FROM conversations WHERE updated_at<? AND lease_until<? AND EXISTS (SELECT 1 FROM messages m WHERE m.tenant_id=conversations.tenant_id AND m.conversation_id=conversations.id AND m.body<>'[eliminado]') LIMIT 25").bind(now-30*86400000,now).all<{tenant_id:string;id:string}>()).results;
 for(const row of rows) try {await redactConversation(env,row.tenant_id,row.id);} catch(error){if(!(error instanceof HTTPException&&error.status===409))throw error;}
 await env.DB.prepare('DELETE FROM channel_setup WHERE expires_at<?').bind(now).run();
 await env.DB.prepare('DELETE FROM erased_event_receipts WHERE expires_at<?').bind(now).run();
 await env.DB.prepare('DELETE FROM consent_events WHERE created_at<? AND sequence NOT IN (SELECT sequence FROM contact_consents)').bind(now-365*86400000).run();
 await env.DB.prepare('DELETE FROM consent_commands WHERE created_at<?').bind(now-60*86400000).run();
}
