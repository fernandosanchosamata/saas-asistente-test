import { Hono } from 'hono';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import type { Bindings } from './types';

const text=(length:number)=>z.string().trim().max(length);
export const BusinessInput=z.object({
 expectedVersion:z.number().int().positive(),name:z.string().trim().min(1).max(100),
 legalName:text(160),taxId:text(40),phone:text(30).refine(v=>!v||/^\+?[\d ()-]{6,30}$/.test(v),'Invalid business phone'),
 email:z.union([z.literal(''),z.email().max(254)]),website:z.union([z.literal(''),z.url().max(300).refine(v=>/^https?:\/\//.test(v),'HTTP(S) URL required')]),
 address:text(240),city:text(100),country:text(80),description:text(1000),consentNotice:text(1200),
}).strict();
export const businessRoutes=new Hono<Bindings>();
businessRoutes.get('/business',async c=>{
 const tenant=c.get('tenant');
 const row=await c.env.DB.prepare('SELECT t.name,p.* FROM tenants t LEFT JOIN business_profiles p ON p.tenant_id=t.id WHERE t.id=?').bind(tenant.id).first();
 return c.json({version:tenant.version,business:{name:row?.name,legalName:row?.legal_name??'',taxId:row?.tax_id??'',phone:row?.phone??'',email:row?.email??'',website:row?.website??'',address:row?.address??'',city:row?.city??'',country:row?.country??'',description:row?.description??'',consentNotice:row?.consent_notice??'',noticeVersion:row?.notice_version??'demo-v1'}});
});
businessRoutes.put('/manage/business',async c=>{
 const input=BusinessInput.parse(await c.req.json()),tenant=c.get('tenant').id;
 const result=await c.env.DB.batch([
  c.env.DB.prepare('UPDATE tenants SET name=?,config_version=config_version+1 WHERE id=? AND config_version=? RETURNING config_version').bind(input.name,tenant,input.expectedVersion),
  c.env.DB.prepare(`INSERT INTO business_profiles(tenant_id,legal_name,tax_id,phone,email,website,address,city,country,description,consent_notice,notice_version,updated_at)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()>0
   ON CONFLICT(tenant_id) DO UPDATE SET legal_name=excluded.legal_name,tax_id=excluded.tax_id,phone=excluded.phone,email=excluded.email,website=excluded.website,address=excluded.address,city=excluded.city,country=excluded.country,description=excluded.description,
   notice_version=CASE WHEN business_profiles.consent_notice=excluded.consent_notice THEN business_profiles.notice_version ELSE excluded.notice_version END,consent_notice=excluded.consent_notice,updated_at=excluded.updated_at`)
   .bind(tenant,input.legalName,input.taxId,input.phone,input.email,input.website,input.address,input.city,input.country,input.description,input.consentNotice,'notice-'+crypto.randomUUID(),Date.now()),
 ]);
 if(!result[0].results.length)throw new HTTPException(409,{message:'El negocio cambió. Recarga antes de guardar.'});
 return c.json({saved:true,version:input.expectedVersion+1});
});
