import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { hashKey, localDemo } from './auth';
import { passwordHash, verifyPassword } from './passwords';
import { plans, subscription, throttle } from './operations';
import type { Bindings, Env, Role } from './types';
import { Industry, industryConfig } from './config';

const Email = z.email().max(254).transform(v => v.toLowerCase());
const Password = z.string().min(12).max(128);
const role = z.enum(['owner', 'member', 'viewer']);
const token = () => crypto.randomUUID() + crypto.randomUUID();
export async function invite(env: Env, tenantId: string, email: string, userRole: Role) {
  const sub = await subscription(env, tenantId), id = crypto.randomUUID(), raw = token();
  const row = await env.DB.prepare(`INSERT INTO users(id,tenant_id,email,role)
    SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM users WHERE tenant_id=? AND active=1)<?
    ON CONFLICT(tenant_id,email) DO NOTHING RETURNING id`).bind(id, tenantId, email, userRole, tenantId, sub.limits.users).first();
  if (!row) throw new HTTPException(409, { message: 'Email exists or user quota reached' });
  await env.DB.prepare('INSERT INTO invitations(token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await hashKey(raw), id, Date.now() + 30 * 60000).run();
  return { userId: id, activationToken: raw, expiresInSeconds: 1800 };
}

export const authRoutes = new Hono<Bindings>();
authRoutes.use('*', async (c, next) => {
  // CF-Connecting-IP is supplied by Cloudflare in production, not by the browser.
  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  await throttle(c.env, 'auth-ip:' + await hashKey(ip), 30);
  await next();
});
authRoutes.post('/register', async c => {
  if (c.req.header('Origin') !== new URL(c.req.url).origin) throw new HTTPException(403);
  const input = z.object({ name: z.string().trim().min(1).max(100), email: Email, password: Password, industry: Industry }).strict().parse(await c.req.json());
  await throttle(c.env, 'signup:' + await hashKey(c.req.header('CF-Connecting-IP') ?? 'local'), 5, 3600);
  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE email=? LIMIT 1').bind(input.email).first();
  if (existing) throw new HTTPException(409, { message: 'Email already registered. Use your business ID to log in.' });
  const tenantId = 'biz_' + crypto.randomUUID().replaceAll('-', ''), userId = crypto.randomUUID(), raw = token();
  const config = industryConfig(tenantId, input.industry), now = Date.now();
  // Batch rollback prevents orphaned tenants. Real AI is disabled for unverified public trials.
  config.limits.monthlyAIBudgetUSD = 0;
  try { await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)').bind(tenantId, input.name, JSON.stringify(config)),
    c.env.DB.prepare('INSERT INTO registration_claims(email,tenant_id) VALUES (?,?)').bind(input.email,tenantId),
    c.env.DB.prepare('INSERT INTO assistants(tenant_id,id,created_at) VALUES (?,?,?)').bind(tenantId, crypto.randomUUID(), now),
    c.env.DB.prepare('INSERT INTO users(id,tenant_id,email,role,password_hash) VALUES (?,?,?,?,?)').bind(userId, tenantId, input.email, 'owner', await passwordHash(input.password)),
    c.env.DB.prepare("INSERT INTO subscriptions(tenant_id,plan,status,provider,period_start,period_end) VALUES (?,'starter','trial','mock',?,?)").bind(tenantId, now, now + 14 * 86400000),
    c.env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await hashKey(raw), userId, now + 8 * 3600000),
  ]); } catch(error) {
    const claimed=await c.env.DB.prepare('SELECT tenant_id FROM registration_claims WHERE email=?').bind(input.email).first();
    if(claimed) throw new HTTPException(409,{message:'Email already registered. Use your business ID to log in.'});
    throw error;
  }
  setCookie(c, 'saas_session', raw, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/', maxAge: 8 * 3600 });
  return c.json({ tenantId, industry: input.industry, onboarding: true }, 201);
});

authRoutes.post('/login', async c => {
  const input = z.object({ tenantId: z.string().min(1).max(80).optional(), email: z.union([Email, z.literal('admin')]), password: z.string().min(1).max(128) }).strict().parse(await c.req.json());
  // The short demo username only resolves on a local development host. Password
  // verification and session checks remain the same as for every other account.
  if (input.email === 'admin') {
    if (!localDemo(c.env, c.req.url)) throw new HTTPException(401, { message: 'Invalid credentials' });
    input.email = 'admin@demo.local'; input.tenantId = 'barberia_001';
  }
  if (!input.tenantId) {
    const matches = (await c.env.DB.prepare(`SELECT u.tenant_id FROM users u JOIN tenants t ON t.id=u.tenant_id
      WHERE u.email=? AND u.active=1 AND t.active=1 LIMIT 2`).bind(input.email).all<{tenant_id:string}>()).results;
    if (matches.length > 1) throw new HTTPException(409, { message: 'Indica el ID de negocio para esta cuenta.' });
    input.tenantId = matches[0]?.tenant_id ?? '__missing__';
  }
  await throttle(c.env, 'login:' + await hashKey(input.tenantId + ':' + input.email), 10, 900);
  const user = await c.env.DB.prepare(`SELECT u.id,u.password_hash,u.demo FROM users u JOIN tenants t ON t.id=u.tenant_id
    WHERE u.tenant_id=? AND u.email=? AND u.active=1 AND t.active=1`).bind(input.tenantId, input.email).first<{ id: string; password_hash: string | null; demo: number }>();
  const verified = await verifyPassword(input.password, user?.password_hash ?? null);
  if (!verified || !user || user.demo && !localDemo(c.env, c.req.url)) throw new HTTPException(401, { message: 'Invalid credentials' });
  if(user.password_hash?.startsWith('pbkdf2$')){
    const migrated=await passwordHash(input.password);
    const result=await c.env.DB.prepare('UPDATE users SET password_hash=? WHERE id=? AND password_hash=? RETURNING id').bind(migrated,user.id,user.password_hash).first();
    if(!result)throw new HTTPException(409,{message:'Credentials changed; log in again'});
    user.password_hash=migrated;
  }
  const raw = token(), previous = getCookie(c, 'saas_session');
  const created = await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=? OR expires_at<?').bind(await hashKey(previous ?? ''), Date.now()),
    c.env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) SELECT ?,id,? FROM users WHERE id=? AND password_hash=? AND active=1 RETURNING token_hash').bind(await hashKey(raw), Date.now() + 8 * 3600000, user.id, user.password_hash),
  ]);
  if (!created[1].results.length) throw new HTTPException(401, { message: 'Credentials changed; log in again' });
  setCookie(c, 'saas_session', raw, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Strict', path: '/', maxAge: 8 * 3600 });
  return c.json({ ok: true });
});
authRoutes.post('/activate', async c => {
  const input = z.object({ token: z.string().min(32).max(150), password: Password }).strict().parse(await c.req.json());
  const hashed = await hashKey(input.token);
  const invitation = await c.env.DB.prepare(`SELECT i.user_id FROM invitations i JOIN users u ON u.id=i.user_id
    JOIN tenants t ON t.id=u.tenant_id WHERE i.token_hash=? AND i.expires_at>? AND u.active=1 AND t.active=1`).bind(hashed, Date.now()).first<{ user_id: string }>();
  if (!invitation) throw new HTTPException(400, { message: 'Invalid or expired activation token' });
  const password = await passwordHash(input.password);
  // One atomic batch: only the transaction that consumes the token can update the password.
  const results = await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET password_hash=? WHERE id=? AND EXISTS(SELECT 1 FROM invitations WHERE token_hash=? AND expires_at>?) RETURNING id`).bind(password, invitation.user_id, hashed, Date.now()),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM invitations WHERE token_hash=?)').bind(invitation.user_id, hashed),
    c.env.DB.prepare('DELETE FROM invitations WHERE user_id=? AND EXISTS(SELECT 1 FROM invitations WHERE token_hash=?)').bind(invitation.user_id, hashed),
  ]);
  if (!results[0].results.length) throw new HTTPException(400, { message: 'Activation token already used' });
  return c.json({ ok: true });
});
authRoutes.post('/logout', async c => {
  if (c.req.header('Origin') !== new URL(c.req.url).origin) throw new HTTPException(403);
  const raw = getCookie(c, 'saas_session');
  if (raw) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hashKey(raw)).run();
  deleteCookie(c, 'saas_session', { path: '/' }); return c.json({ ok: true });
});

export const accountRoutes = new Hono<Bindings>();
accountRoutes.get('/me', async c => c.json({ tenantId: c.get('tenant').id, principal: c.get('principal'), subscription: await subscription(c.env, c.get('tenant').id) }));
accountRoutes.post('/password', async c => {
  const p = c.get('principal');
  if (p.kind !== 'session') throw new HTTPException(403, { message: 'User session required' });
  const input = z.object({ currentPassword: z.string().max(128), newPassword: Password }).strict().parse(await c.req.json());
  await throttle(c.env, 'password:' + p.id, 5, 900);
  const user = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(p.id).first<{ password_hash: string }>();
  if (!await verifyPassword(input.currentPassword, user?.password_hash ?? null)) throw new HTTPException(401);
  const nextHash = await passwordHash(input.newPassword);
  const changed = await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash=? WHERE id=? AND password_hash=? AND active=1 RETURNING id').bind(nextHash, p.id, user!.password_hash),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(p.id, p.id, nextHash),
    c.env.DB.prepare('DELETE FROM invitations WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND password_hash=?)').bind(p.id, p.id, nextHash),
  ]);
  if (!changed[0].results.length) throw new HTTPException(409, { message: 'Credentials changed; request a new session' });
  deleteCookie(c, 'saas_session', { path: '/' }); return c.json({ ok: true, loginRequired: true });
});
accountRoutes.get('/manage/users', async c => c.json((await c.env.DB.prepare('SELECT id,email,role,active FROM users WHERE tenant_id=? ORDER BY email').bind(c.get('tenant').id).all()).results));
accountRoutes.post('/manage/users', async c => {
  const input = z.object({ email: Email, role }).strict().parse(await c.req.json());
  return c.json(await invite(c.env, c.get('tenant').id, input.email, input.role), 201);
});
accountRoutes.patch('/manage/users/:id', async c => {
  const input = z.object({ active: z.boolean() }).strict().parse(await c.req.json());
  const id = c.req.param('id');
  const limits = (await subscription(c.env, c.get('tenant').id)).limits;
  if (id === c.get('principal').id) throw new HTTPException(409, { message: 'Cannot deactivate yourself' });
  const result = await c.env.DB.prepare(`UPDATE users SET active=? WHERE tenant_id=? AND id=? AND
    (?=1 OR role!='owner' OR (SELECT COUNT(*) FROM users WHERE tenant_id=? AND role='owner' AND active=1)>1)
    AND (?=0 OR active=1 OR (SELECT COUNT(*) FROM users WHERE tenant_id=? AND active=1)<?) RETURNING id`).bind(Number(input.active), c.get('tenant').id, id, Number(input.active), c.get('tenant').id, Number(input.active), c.get('tenant').id, limits.users).first();
  if (!result) throw new HTTPException(409, { message: 'User missing or last owner' });
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND user_id IN (SELECT id FROM users WHERE tenant_id=?)').bind(id, c.get('tenant').id),
    c.env.DB.prepare('DELETE FROM invitations WHERE user_id=? AND user_id IN (SELECT id FROM users WHERE tenant_id=?)').bind(id, c.get('tenant').id),
  ]);
  return c.json({ ok: true });
});
accountRoutes.get('/manage/keys', async c => c.json((await c.env.DB.prepare('SELECT key_hash,active FROM api_keys WHERE tenant_id=?').bind(c.get('tenant').id).all()).results));
accountRoutes.post('/manage/keys', async c => {
  const key = 'tenant-' + token(), tenant = c.get('tenant').id;
  const row = await c.env.DB.prepare(`INSERT INTO api_keys(key_hash,tenant_id) SELECT ?,? WHERE (SELECT COUNT(*) FROM api_keys WHERE tenant_id=? AND active=1)<5 RETURNING key_hash`).bind(await hashKey(key), tenant, tenant).first();
  if (!row) throw new HTTPException(409, { message: 'Maximum 5 active API keys' });
  return c.json({ apiKey: key, keyId: row.key_hash }, 201);
});
accountRoutes.delete('/manage/keys/:id', async c => {
  const row = await c.env.DB.prepare('UPDATE api_keys SET active=0 WHERE tenant_id=? AND key_hash=? RETURNING key_hash').bind(c.get('tenant').id, c.req.param('id')).first();
  return row ? c.json({ ok: true }) : c.json({ error: 'Key not found' }, 404);
});
accountRoutes.get('/manage/audit', async c => c.json((await c.env.DB.prepare('SELECT actor,action,status,request_id,created_at FROM audit_log WHERE tenant_id=? ORDER BY created_at DESC LIMIT 100').bind(c.get('tenant').id).all()).results));
accountRoutes.get('/manage/export', async c => {
  const tenant = c.get('tenant'), data: Record<string, unknown> = { formatVersion: 1, exportedAt: new Date().toISOString(), config: tenant.config };
  // Fixed table list, no dynamic user-controlled SQL. No credentials/session hashes.
  for (const table of ['offerings', 'appointments', 'quotations', 'quotation_lines', 'ai_usage', 'assistants', 'business_hours', 'conversations', 'contacts', 'messages', 'ai_calls', 'payment_events','business_profiles','contact_consents','consent_events','consent_requests','ai_reconciliations']) data[table] = (await c.env.DB.prepare(`SELECT * FROM ${table} WHERE tenant_id=? LIMIT 10001`).bind(tenant.id).all()).results;
  if (Object.values(data).some(v => Array.isArray(v) && v.length > 10000)) throw new HTTPException(413, { message: 'Export too large; use operator D1 export' });
  c.header('Content-Disposition', `attachment; filename="${tenant.id}-export.json"`);
  return c.json(data);
});

export const platformAccounts = new Hono<Bindings>();
platformAccounts.get('/tenants/:id',async c=>{
 const row=await c.env.DB.prepare('SELECT id,name,config_json,config_version,active FROM tenants WHERE id=?').bind(c.req.param('id')).first<{id:string;name:string;config_json:string;config_version:number;active:number}>();
 if(!row)throw new HTTPException(404);
 return c.json({id:row.id,name:row.name,config:JSON.parse(row.config_json),version:row.config_version,active:row.active,subscription:await subscription(c.env,row.id)});
});
platformAccounts.post('/tenants/:id/ai/:call/reconcile',async c=>{
 const input=z.object({eventId:z.string().uuid(),costMicros:z.number().int().min(0).max(1e12),evidence:z.string().trim().min(12).max(500)}).strict().parse(await c.req.json());
 const tenant=c.req.param('id'),call=c.req.param('call');
 const previous=await c.env.DB.prepare('SELECT call_id,cost_micros,evidence FROM ai_reconciliations WHERE tenant_id=? AND event_id=?').bind(tenant,input.eventId).first<{call_id:string;cost_micros:number;evidence:string}>();
 if(previous){if(previous.call_id!==call||previous.cost_micros!==input.costMicros||previous.evidence!==input.evidence)throw new HTTPException(409);return c.json({reconciled:true,replayed:true});}
 const row=await c.env.DB.prepare("SELECT cost_micros,created_at FROM ai_calls WHERE tenant_id=? AND id=? AND status='uncertain'").bind(tenant,call).first<{cost_micros:number;created_at:number}>();
 if(!row)throw new HTTPException(409,{message:'Solo se ajustan llamadas inciertas pendientes de conciliación.'});
 const result=await c.env.DB.batch([
  c.env.DB.prepare("UPDATE ai_calls SET cost_micros=?,estimated=0,status='reconciled' WHERE tenant_id=? AND id=? AND status='uncertain' AND cost_micros=? RETURNING id").bind(input.costMicros,tenant,call,row.cost_micros),
  c.env.DB.prepare('INSERT INTO ai_reconciliations SELECT ?,?,?,?,?,?,?,? WHERE changes()>0').bind(tenant,input.eventId,call,row.cost_micros,input.costMicros,input.evidence,c.get('principal').id,Date.now()),
  c.env.DB.prepare('UPDATE ai_usage SET spent_micros=MAX(0,spent_micros+?) WHERE tenant_id=? AND month=? AND changes()>0').bind(input.costMicros-row.cost_micros,tenant,new Date(row.created_at).toISOString().slice(0,7)),
 ]);
 if(!result[0].results.length)throw new HTTPException(409,{message:'La llamada ya fue conciliada.'});
 return c.json({reconciled:true});
});
platformAccounts.post('/tenants/:id/users', async c => {
  const input = z.object({ email: Email, role }).strict().parse(await c.req.json());
  if (!await c.env.DB.prepare('SELECT id FROM tenants WHERE id=?').bind(c.req.param('id')).first()) throw new HTTPException(404);
  return c.json(await invite(c.env, c.req.param('id'), input.email, input.role), 201);
});
platformAccounts.post('/tenants/:id/users/:user/reset', async c => {
  const user = await c.env.DB.prepare('SELECT id FROM users WHERE tenant_id=? AND id=? AND active=1').bind(c.req.param('id'), c.req.param('user')).first();
  if (!user) throw new HTTPException(404);
  const raw = token(), id = c.req.param('user');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM invitations WHERE user_id=?').bind(id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
    c.env.DB.prepare('UPDATE users SET password_hash=NULL WHERE id=?').bind(id),
    c.env.DB.prepare('INSERT INTO invitations(token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await hashKey(raw), id, Date.now() + 1800000),
  ]);
  return c.json({ activationToken: raw, expiresInSeconds: 1800 });
});
platformAccounts.put('/tenants/:id/subscription', async c => {
  const input = z.object({ plan: z.enum(['starter', 'pro']), status: z.enum(['trial', 'active', 'past_due', 'suspended']) }).strict().parse(await c.req.json());
  if (!await c.env.DB.prepare('SELECT id FROM tenants WHERE id=?').bind(c.req.param('id')).first()) throw new HTTPException(404);
  await c.env.DB.prepare('INSERT INTO subscriptions(tenant_id,plan,status) VALUES (?,?,?) ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,status=excluded.status').bind(c.req.param('id'), input.plan, input.status).run();
  return c.json({ ...input, limits: plans[input.plan] });
});
