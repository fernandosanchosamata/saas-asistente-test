import { Hono } from 'hono';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { hashKey, localDemo } from './auth';
import { passwordHash } from './passwords';
import { throttle } from './operations';
import type { Bindings } from './types';

export const recoveryRoutes=new Hono<Bindings>();
recoveryRoutes.post('/recover',async c=>{
 if(c.req.header('Origin')!==new URL(c.req.url).origin)throw new HTTPException(403);
 const input=z.object({email:z.email().max(254).transform(v=>v.toLowerCase()),tenantId:z.string().max(80).optional()}).strict().parse(await c.req.json());
 await throttle(c.env,'recover:'+await hashKey(input.email),3,900);
 // This version exposes delivery only through the local test mailbox. Do not
 // silently claim delivery in production without an email adapter.
 if(!localDemo(c.env,c.req.url))throw new HTTPException(503,{message:'La recuperación por email todavía no está habilitada. Contacta al administrador.'});
 const users=(await c.env.DB.prepare(`SELECT u.id FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.email=? AND u.active=1 AND t.active=1 ${input.tenantId?'AND u.tenant_id=?':''} LIMIT 2`).bind(...(input.tenantId?[input.email,input.tenantId]:[input.email])).all<{id:string}>()).results;
 if(users.length===1){
  const raw=crypto.randomUUID()+crypto.randomUUID(),now=Date.now(),expires=now+1800000;
  await c.env.DB.batch([
   c.env.DB.prepare('DELETE FROM recovery_tokens WHERE user_id=?').bind(users[0].id),
   c.env.DB.prepare('DELETE FROM local_mailbox WHERE user_id=?').bind(users[0].id),
   c.env.DB.prepare('INSERT INTO recovery_tokens VALUES (?,?,?,?)').bind(await hashKey(raw),users[0].id,expires,now),
   c.env.DB.prepare('INSERT INTO local_mailbox VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),users[0].id,'/#/reset?token='+raw,expires,now),
  ]);
 }
 return c.json({accepted:true,message:'Si la cuenta es única y existe, se generó una recuperación en el buzón local.'});
});
recoveryRoutes.get('/local-mailbox',async c=>{
 if(!localDemo(c.env,c.req.url))throw new HTTPException(404);
 const rows=(await c.env.DB.prepare('SELECT m.id,u.email,m.body,m.created_at,m.expires_at FROM local_mailbox m JOIN users u ON u.id=m.user_id WHERE m.expires_at>? ORDER BY m.created_at DESC LIMIT 20').bind(Date.now()).all()).results;
 c.header('Cache-Control','no-store');return c.json(rows);
});
recoveryRoutes.post('/reset',async c=>{
 if(c.req.header('Origin')!==new URL(c.req.url).origin)throw new HTTPException(403);
 const input=z.object({token:z.string().min(32).max(150),password:z.string().min(12).max(128)}).strict().parse(await c.req.json());
 await throttle(c.env,'reset:'+await hashKey(c.req.header('CF-Connecting-IP')??'local'),10,900);
 const hashed=await hashKey(input.token),now=Date.now();
 const row=await c.env.DB.prepare('SELECT r.user_id,u.password_hash FROM recovery_tokens r JOIN users u ON u.id=r.user_id JOIN tenants t ON t.id=u.tenant_id WHERE r.token_hash=? AND r.expires_at>? AND u.active=1 AND t.active=1').bind(hashed,now).first<{user_id:string;password_hash:string}>();
 if(!row)throw new HTTPException(400,{message:'El enlace caducó o ya fue utilizado.'});
 const next=await passwordHash(input.password);
 const result=await c.env.DB.batch([
  c.env.DB.prepare('DELETE FROM recovery_tokens WHERE token_hash=? AND expires_at>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND active=1 AND password_hash=?) RETURNING user_id').bind(hashed,now,row.user_id,row.password_hash),
  c.env.DB.prepare('UPDATE users SET password_hash=? WHERE id=? AND changes()>0 RETURNING id').bind(next,row.user_id),
  c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(row.user_id,row.user_id,next),
  c.env.DB.prepare('DELETE FROM invitations WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(row.user_id,row.user_id,next),
  c.env.DB.prepare('DELETE FROM local_mailbox WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(row.user_id,row.user_id,next),
  c.env.DB.prepare('DELETE FROM recovery_tokens WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(row.user_id,row.user_id,next),
 ]);
 if(!result[1].results.length)throw new HTTPException(409,{message:'El enlace ya fue consumido o cambiaron las credenciales.'});
 return c.json({reset:true,loginRequired:true});
});
