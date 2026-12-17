import { HTTPException } from 'hono/http-exception';
import type { Env } from './types';
export function nextMonth(now: number) {
 const date = new Date(now), day = date.getUTCDate(); date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth()+1);
 const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate(); date.setUTCDate(Math.min(day,last)); return date.getTime();
}
export async function billingEvent(env: Env, tenant: string, eventId: string, action: 'activate'|'renew'|'fail'|'cancel', now = Date.now()) {
 const current = await env.DB.prepare('SELECT * FROM subscriptions WHERE tenant_id=?').bind(tenant).first<{period_end:number;status:string;provider:string}>();
 if (!current) throw new HTTPException(404);
 const previous = await env.DB.prepare('SELECT type FROM payment_events WHERE tenant_id=? AND event_id=?').bind(tenant,eventId).first<{type:string}>();
 if (previous) { if (previous.type !== action) throw new HTTPException(409); return; }
 if (action==='renew' && (current.status!=='active' || current.provider!=='mock' || current.period_end>now)) throw new HTTPException(409,{message:'Renewal is not due'});
 if (action==='activate' && current.status==='active' && current.period_end>now) throw new HTTPException(409,{message:'Plan already active'});
 const start = action==='renew' ? current.period_end : now, end = nextMonth(start);
 const change = action==='cancel' ? 'cancel_at_period_end=1' : action==='fail' ? "status='past_due'" : "status='active',provider='mock',period_start=?,period_end=?,cancel_at_period_end=0";
 await env.DB.batch([
  env.DB.prepare('INSERT OR IGNORE INTO payment_events(tenant_id,event_id,type,created_at) VALUES (?,?,?,?)').bind(tenant,eventId,action,now),
  env.DB.prepare(`UPDATE subscriptions SET ${change} WHERE tenant_id=? AND changes()>0`).bind(...(action==='cancel'||action==='fail' ? [tenant] : [start,end,tenant])),
 ]);
}
export async function billingTick(env: Env, now = Date.now()) {
 const due = (await env.DB.prepare("SELECT tenant_id,status,cancel_at_period_end,period_end,provider FROM subscriptions WHERE period_end IS NOT NULL AND period_end<=? AND status IN ('trial','active') LIMIT 100").bind(now).all<{tenant_id:string;status:string;cancel_at_period_end:number;period_end:number;provider:string}>()).results;
 for (const row of due) {
  if (row.status==='trial'||row.cancel_at_period_end||row.provider!=='mock') await env.DB.prepare("UPDATE subscriptions SET status='suspended' WHERE tenant_id=? AND period_end<=?").bind(row.tenant_id,now).run();
  else await billingEvent(env,row.tenant_id,'renew:'+row.period_end,'renew',now);
 }
}
