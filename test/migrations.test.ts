import { readFileSync } from 'node:fs';
import { Miniflare } from 'miniflare';
import { expect,it } from 'vitest';
import { industryConfig } from '../src/config';
import { redactConversation, retain, eraseBusiness } from '../src/privacy';
import { mockConnection,ingest,processEvent } from '../src/conversations';
import { deliver } from '../src/channels';
import type { Env } from '../src/types';

it('upgrades populated 0001 without losing data and redacts content without replaying actions',async()=>{
 const mf=new Miniflare({modules:true,script:'export default {fetch(){return new Response("ok")}}',d1Databases:['DB'],compatibilityDate:'2026-05-01'});
 try{
 const db=await mf.getD1Database('DB');
 const apply=async(path:string)=>{for(const sql of readFileSync(path,'utf8').split(';').map(s=>s.trim()).filter(Boolean))await db.prepare(sql).run();};
 await apply('migrations/0001_initial.sql');
 await db.prepare('INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)').bind('upgrade','Upgrade',JSON.stringify(industryConfig('upgrade','barbershop'))).run();
 await db.prepare("INSERT INTO offerings(tenant_id,id,name,kind,price_cents) VALUES ('upgrade','corte','Corte','service',2500)").run();
 await apply('migrations/0002_saas.sql');await apply('migrations/0003_registration.sql');await apply('migrations/0004_erasure_receipts.sql');await apply('migrations/0005_product.sql');await apply('migrations/0006_reconciliation.sql');
 expect(await db.prepare("SELECT id FROM assistants WHERE tenant_id='upgrade'").first()).toBeTruthy();
 expect((await db.prepare("SELECT price_cents FROM offerings WHERE tenant_id='upgrade'").first())!.price_cents).toBe(2500);
 const env:Env={DB:db as unknown as Env['DB'],AI_MODE:'mock'};
 await mockConnection(env,'upgrade');
 const event=await ingest(env,{tenantId:'upgrade',connectionId:'mock',externalConversation:'test',contact:'test',name:'Ana',text:'precios',eventId:'stable',provider:'mock'});
 await processEvent(env,'mock','stable');await deliver(env);
 await redactConversation(env,'upgrade',event.conversation_id);
 await processEvent(env,'mock','stable');
 const messages=(await db.prepare("SELECT body FROM messages WHERE tenant_id='upgrade'").all()).results;
 expect(messages).toHaveLength(2);expect(messages.every((m:{body:unknown})=>m.body==='[eliminado]')).toBe(true);
 await retain(env,Date.now()+31*86400000);
 expect(await db.prepare("SELECT event_id FROM webhook_events WHERE event_id='stable'").first()).toBeTruthy();
 await eraseBusiness(env,'upgrade');
 expect(await db.prepare("SELECT id FROM tenants WHERE id='upgrade'").first()).toBeNull();
 expect((await db.prepare('SELECT id FROM messages').all()).results).toHaveLength(0);
 expect((await db.prepare('SELECT external_id FROM contacts').all()).results).toHaveLength(0);
 expect((await db.prepare('SELECT event_hash FROM erased_event_receipts').all()).results).toHaveLength(1);
 }finally{await mf.dispose();}
});
