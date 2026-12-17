import type { Env } from './types';
export async function hours(env: Env, tenantId: string, day: string) {
  const configured = await env.DB.prepare('SELECT tenant_id FROM schedule_settings WHERE tenant_id=?').bind(tenantId).first();
  if (!configured) return { start_minute: 540, end_minute: 1020 };
  return env.DB.prepare('SELECT start_minute,end_minute FROM business_hours WHERE tenant_id=? AND weekday=?')
    .bind(tenantId, new Date(day + 'T12:00:00Z').getUTCDay()).first<{ start_minute: number; end_minute: number }>();
}
