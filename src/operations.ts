import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { hashKey } from './auth';
import type { Bindings, Env } from './types';

export const plans = {
  starter: { requestsPerMinute: 60, users: 3, offerings: 100 },
  pro: { requestsPerMinute: 240, users: 20, offerings: 1000 },
} as const;
export type SubscriptionRow={plan:keyof typeof plans;status:string;provider:string;period_end:number|null;cancel_at_period_end:number};
export function effectiveSubscription(row:SubscriptionRow|null){
  const status = row?.period_end && row.period_end<=Date.now() && (row.status==='trial'||row.cancel_at_period_end||row.provider!=='mock') ? 'suspended' : row?.status ?? 'trial';
  return { plan: row?.plan ?? 'starter', status, provider:row?.provider ?? 'manual', periodEnd:row?.period_end ?? null, cancelAtPeriodEnd:!!row?.cancel_at_period_end, limits: plans[row?.plan ?? 'starter'] };
}
export async function subscription(env: Env, tenantId: string) {
 return effectiveSubscription(await env.DB.prepare('SELECT plan,status,provider,period_end,cancel_at_period_end FROM subscriptions WHERE tenant_id=?').bind(tenantId).first<SubscriptionRow>());
}
// SQLite UPSERT is atomic across Worker instances. A bucket lasts one minute.
export async function throttle(env: Env, scope: string, limit: number, seconds = 60) {
  const window = Math.floor(Date.now() / 1000 / seconds) * seconds;
  const result = await env.DB.prepare(`INSERT INTO rate_buckets(scope,window,count) VALUES (?,?,1)
    ON CONFLICT(scope,window) DO UPDATE SET count=count+1 WHERE count<? RETURNING count`).bind(scope, window, limit).first();
  if (!result) throw new HTTPException(429, { message: 'Rate limit exceeded; retry later' });
}
export const controls = createMiddleware<Bindings>(async (c, next) => {
  const tenant = c.get('tenant'), principal = c.get('principal');
  const sub = await subscription(c.env, tenant.id);
  const recovery = ['/api/me','/api/overview','/api/password','/api/manage/export','/api/billing'].includes(c.req.path);
  if (sub.status === 'suspended' && !recovery) throw new HTTPException(403, { message: 'Subscription suspended' });
  const writes = !['GET', 'HEAD'].includes(c.req.method);
  const ownPassword = c.req.path === '/api/password';
  if (writes && !recovery && !ownPassword && sub.status === 'past_due') throw new HTTPException(403, { message: 'Subscription is read-only' });
  if (writes && !ownPassword && principal.role === 'viewer') throw new HTTPException(403, { message: 'Viewer is read-only' });
  if (c.req.path.startsWith('/api/manage/') && principal.role !== 'owner') throw new HTTPException(403, { message: 'Owner role required' });
  await throttle(c.env, 'tenant:' + tenant.id, sub.limits.requestsPerMinute);
  await next();
});

export const idempotency = createMiddleware<Bindings>(async (c, next) => {
  if (c.req.method !== 'POST' || !['/api/appointments', '/api/quotations', '/api/chat'].includes(c.req.path)) return next();
  const key = c.req.header('Idempotency-Key');
  if (!key) return next(); // API compatibility; UI always sends a unique key.
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw new HTTPException(400, { message: 'Invalid Idempotency-Key' });
  const tenant = c.get('tenant').id;
  const fingerprint = await hashKey(c.req.path + '\n' + await c.req.text());
  const claimed = await c.env.DB.prepare(`INSERT OR IGNORE INTO idempotency(tenant_id,key,fingerprint,created_at) VALUES (?,?,?,?) RETURNING key`).bind(tenant, key, fingerprint, Date.now()).first();
  if (!claimed) {
    const row = await c.env.DB.prepare('SELECT fingerprint,state,status,response FROM idempotency WHERE tenant_id=? AND key=?').bind(tenant, key).first<{ fingerprint: string; state: string; status: number; response: string }>();
    if (!row || row.fingerprint !== fingerprint) throw new HTTPException(409, { message: 'Idempotency key reused with different input' });
    if (row.state !== 'complete') throw new HTTPException(409, { message: 'Operation pending or outcome uncertain; inspect records before retrying' });
    c.res = c.newResponse(row.response, row.status as ContentfulStatusCode, { 'Content-Type': 'application/json', 'Idempotency-Replayed': 'true' });
    return;
  }
  await next();
  // A crash/5xx retains the pending claim, preventing an unsafe repeated write.
  if (c.res.status < 500) {
    const response = await c.res.clone().text();
    await c.env.DB.prepare("UPDATE idempotency SET state='complete',status=?,response=? WHERE tenant_id=? AND key=?").bind(c.res.status, response, tenant, key).run();
  }
});

export async function cleanup(env: Env) {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM invitations WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM recovery_tokens WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM local_mailbox WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM consent_requests WHERE expires_at<?').bind(now),
    env.DB.prepare('DELETE FROM rate_buckets WHERE window<?').bind(Math.floor(now / 1000) - 86400),
    env.DB.prepare('DELETE FROM idempotency WHERE created_at<?').bind(now - 7 * 86400000),
    env.DB.prepare('DELETE FROM audit_log WHERE created_at<?').bind(now - 90 * 86400000),
  ]);
}
