import { Hono } from 'hono';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { hashKey } from './auth';
import type { Bindings, Env } from './types';

export const Purpose=z.enum(['attention','reminders','marketing']);
type Purpose=z.infer<typeof Purpose>;
type Command={tenant:string;contact:string;id:string;fingerprint:string;source:'inbound'|'manual';actor:string;version:string;evidence:string;response:string|null;states?:{purpose:Purpose;state:'granted'|'withdrawn'}[];request?:{text:string;version:string};consume?:boolean};
const defaultNotice='Texto de prueba: podemos atender tus consultas, enviarte recordatorios o comunicaciones comerciales solo según las finalidades que autorices. Puedes retirar tu autorización con BAJA.';
export async function notice(env:Env,tenant:string){
 const row=await env.DB.prepare('SELECT consent_notice,notice_version FROM business_profiles WHERE tenant_id=?').bind(tenant).first<{consent_notice:string;notice_version:string}>();
 return {text:row?.consent_notice||defaultNotice,version:row?.notice_version??'demo-v1',demo:!row?.consent_notice};
}
async function save(env:Env,input:Command){
 const previous=await env.DB.prepare('SELECT fingerprint,response FROM consent_commands WHERE tenant_id=? AND id=?').bind(input.tenant,input.id).first<{fingerprint:string;response:string|null}>();
 if(previous){if(previous.fingerprint!==input.fingerprint)throw new HTTPException(409,{message:'Consent event reused with different input'});return previous.response;}
 const nonce=crypto.randomUUID(),now=Date.now();
 const own="EXISTS(SELECT 1 FROM consent_commands WHERE tenant_id=? AND id=? AND nonce=?)";
 const stmts=[];
 // schema has seven columns; explicit columns keep this receipt independent of
 // future migrations. Every following write is fenced by this command's nonce.
 stmts.push(env.DB.prepare('INSERT OR IGNORE INTO consent_commands(tenant_id,id,contact_id,fingerprint,response,nonce,created_at) VALUES (?,?,?,?,?,?,?)').bind(input.tenant,input.id,input.contact,input.fingerprint,input.response,nonce,now));
 for(const state of input.states??[]){
  const id=input.id+':'+state.purpose;
  stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO consent_events(tenant_id,id,contact_id,purpose,state,source,actor,notice_version,evidence,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${own}`).bind(input.tenant,id,input.contact,state.purpose,state.state,input.source,input.actor,input.version,input.evidence,now,input.tenant,input.id,nonce));
  stmts.push(env.DB.prepare(`INSERT INTO contact_consents(tenant_id,contact_id,purpose,state,sequence,updated_at) SELECT tenant_id,contact_id,purpose,state,sequence,created_at FROM consent_events WHERE tenant_id=? AND id=? AND ${own} ON CONFLICT(tenant_id,contact_id,purpose) DO UPDATE SET state=excluded.state,sequence=excluded.sequence,updated_at=excluded.updated_at WHERE excluded.sequence>contact_consents.sequence`).bind(input.tenant,id,input.tenant,input.id,nonce));
  if(state.state==='withdrawn'){
   stmts.push(env.DB.prepare(`UPDATE outbound_messages SET status='blocked' WHERE tenant_id=? AND purpose=? AND status='pending' AND conversation_id IN (SELECT id FROM conversations WHERE tenant_id=? AND contact_id=?) AND ${own}`).bind(input.tenant,state.purpose,input.tenant,input.contact,input.tenant,input.id,nonce));
  }
 }
 if(input.request)stmts.push(env.DB.prepare(`INSERT INTO consent_requests SELECT ?,?,?,?,? WHERE ${own} ON CONFLICT(tenant_id,contact_id) DO UPDATE SET notice_version=excluded.notice_version,notice_text=excluded.notice_text,expires_at=excluded.expires_at`).bind(input.tenant,input.contact,input.request.version,input.request.text,now+15*60000,input.tenant,input.id,nonce));
 if(input.consume)stmts.push(env.DB.prepare(`DELETE FROM consent_requests WHERE tenant_id=? AND contact_id=? AND ${own}`).bind(input.tenant,input.contact,input.tenant,input.id,nonce));
 stmts.push(env.DB.prepare(`UPDATE messages SET status='blocked' WHERE tenant_id=? AND direction='outbound' AND id IN (SELECT id FROM outbound_messages WHERE tenant_id=? AND status='blocked') AND ${own}`).bind(input.tenant,input.tenant,input.tenant,input.id,nonce));
 await env.DB.batch(stmts);
 const result=await env.DB.prepare('SELECT fingerprint,response FROM consent_commands WHERE tenant_id=? AND id=?').bind(input.tenant,input.id).first<{fingerprint:string;response:string|null}>();
 if(result?.fingerprint!==input.fingerprint)throw new HTTPException(409,{message:'Consent event conflict'});
 return result.response;
}
function normalized(text:string){return text.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[.!]+$/,'').trim();}
export function isConsentControl(text:string){return /^(CONSENTIMIENTO|ACEPTO (ATENCION|RECORDATORIOS|MARKETING)|STOP|BAJA(?: (ATENCION|RECORDATORIOS|MARKETING))?|NO ME ESCRIBAS|NO CONTACTAR)$/.test(normalized(text));}
export async function handleConsent(env:Env,tenant:string,contact:string,messageId:string,text:string):Promise<{response:string|null}|null>{
 const n=normalized(text),id='inbound:'+messageId;
 if(!isConsentControl(text))return null;
 const previous=await env.DB.prepare('SELECT response FROM consent_commands WHERE tenant_id=? AND id=?').bind(tenant,id).first<{response:string|null}>();
 if(previous)return previous;
 const policy=await notice(env,tenant),fingerprint=await hashKey(text);
 const args:Command={tenant,contact,id,fingerprint,source:'inbound',actor:'contact:'+contact,version:policy.version,evidence:'message:'+messageId,response:null};
 if(n==='CONSENTIMIENTO'){
  args.response=policy.text+`\nAviso ${policy.version}. Responde ACEPTO ATENCION, ACEPTO RECORDATORIOS o ACEPTO MARKETING para autorizar esa finalidad. Envía CONSENTIMIENTO de nuevo para otra finalidad. BAJA retira todas. Este aviso caduca en 15 minutos.`;
  args.request={text:policy.text,version:policy.version};
 }else if(n.startsWith('ACEPTO ')){
  const request=await env.DB.prepare('SELECT notice_version FROM consent_requests WHERE tenant_id=? AND contact_id=? AND expires_at>?').bind(tenant,contact,Date.now()).first<{notice_version:string}>();
  if(!request||request.notice_version!==policy.version){args.response='Primero envía CONSENTIMIENTO para leer el aviso vigente. No se registró una autorización.';}
  else{
   const purpose:Purpose=n.endsWith('ATENCION')?'attention':n.endsWith('RECORDATORIOS')?'reminders':'marketing';
   args.states=[{purpose,state:'granted'}];args.consume=true;args.evidence=JSON.stringify({messageId,text,noticeVersion:policy.version,noticeText:policy.text});args.response='Autorización registrada para '+purpose+'. Puedes retirarla con BAJA.';
  }
 }else{
  const purpose:Purpose|null=n.endsWith('ATENCION')?'attention':n.endsWith('RECORDATORIOS')?'reminders':n.endsWith('MARKETING')?'marketing':null;
  args.states=(purpose?[purpose]:Purpose.options).map(p=>({purpose:p,state:'withdrawn'}));args.consume=true;
 }
 return {response:await save(env,args)};
}

// Called in the atomic pending->sending claim, then rechecked immediately before
// network I/O. A withdrawal cannot recall a delivery already started remotely.
export const deliveryPolicy=`(
 (o.purpose='attention' AND NOT EXISTS(SELECT 1 FROM contact_consents cs WHERE cs.tenant_id=c.tenant_id AND cs.contact_id=c.contact_id AND cs.purpose='attention' AND cs.state='withdrawn')
 AND EXISTS(SELECT 1 FROM messages im WHERE im.tenant_id=c.tenant_id AND im.conversation_id=c.id AND im.direction='inbound' AND im.created_at>=?))
 OR (o.purpose IN ('reminders','marketing') AND EXISTS(SELECT 1 FROM contact_consents cs WHERE cs.tenant_id=c.tenant_id AND cs.contact_id=c.contact_id AND cs.purpose=o.purpose AND cs.state='granted'))
 OR (o.purpose='consent' AND EXISTS(SELECT 1 FROM consent_commands cmd WHERE cmd.tenant_id=o.tenant_id AND cmd.id='inbound:'||o.inbound_id AND cmd.response=o.body))
)`;
export async function allowed(env:Env,tenant:string,id:string){return !!await env.DB.prepare(`SELECT o.id FROM outbound_messages o JOIN conversations c ON c.tenant_id=o.tenant_id AND c.id=o.conversation_id WHERE o.tenant_id=? AND o.id=? AND ${deliveryPolicy}`).bind(tenant,id,Date.now()-86400000).first();}
export async function attentionWithdrawn(env:Env,tenant:string,contact:string){return !!await env.DB.prepare("SELECT 1 FROM contact_consents WHERE tenant_id=? AND contact_id=? AND purpose='attention' AND state='withdrawn'").bind(tenant,contact).first();}

export const consentRoutes=new Hono<Bindings>();
consentRoutes.get('/contacts',async c=>{
 const rows=(await c.env.DB.prepare(`SELECT p.id,p.name,p.connection_id,cc.provider,p.created_at FROM contacts p JOIN channel_connections cc ON cc.tenant_id=p.tenant_id AND cc.id=p.connection_id WHERE p.tenant_id=? ORDER BY p.created_at DESC,p.id LIMIT 100`).bind(c.get('tenant').id).all()).results;
 return c.json(rows);
});
consentRoutes.get('/contacts/:id/consents',async c=>{
 const tenant=c.get('tenant').id,contact=c.req.param('id');
 if(!await c.env.DB.prepare('SELECT id FROM contacts WHERE tenant_id=? AND id=?').bind(tenant,contact).first())throw new HTTPException(404);
 const data=await c.env.DB.batch([
  c.env.DB.prepare('SELECT purpose,state,sequence,updated_at FROM contact_consents WHERE tenant_id=? AND contact_id=?').bind(tenant,contact),
  c.env.DB.prepare('SELECT id,purpose,state,source,actor,notice_version,evidence,created_at FROM consent_events WHERE tenant_id=? AND contact_id=? ORDER BY sequence DESC LIMIT 100').bind(tenant,contact),
  c.env.DB.prepare("SELECT COUNT(*) AS total FROM outbound_messages o JOIN conversations c ON c.tenant_id=o.tenant_id AND c.id=o.conversation_id WHERE c.tenant_id=? AND c.contact_id=? AND o.status IN ('sending','uncertain')").bind(tenant,contact),
 ]);
 return c.json({states:data[0].results,events:data[1].results,inFlight:data[2].results[0],notice:await notice(c.env,tenant)});
});
consentRoutes.post('/manage/contacts/:id/consents',async c=>{
 const input=z.object({eventId:z.string().uuid(),purpose:Purpose,state:z.enum(['granted','withdrawn']),evidence:z.string().trim().min(12).max(500),noticeVersion:z.string().max(100)}).strict().parse(await c.req.json());
 const tenant=c.get('tenant').id,contact=c.req.param('id'),policy=await notice(c.env,tenant);
 if(!await c.env.DB.prepare('SELECT id FROM contacts WHERE tenant_id=? AND id=?').bind(tenant,contact).first())throw new HTTPException(404);
 if(input.state==='granted'&&input.noticeVersion!==policy.version)throw new HTTPException(409,{message:'El aviso cambió. Revisa la evidencia y la versión vigente.'});
 await save(c.env,{tenant,contact,id:'manual:'+input.eventId,fingerprint:await hashKey(JSON.stringify(input)),source:'manual',actor:c.get('principal').id,version:input.noticeVersion,evidence:input.evidence,response:null,states:[{purpose:input.purpose,state:input.state}]});
 return c.json({recorded:true,warning:'Los envíos ya iniciados o inciertos requieren conciliación y no pueden retirarse del proveedor.'});
});
