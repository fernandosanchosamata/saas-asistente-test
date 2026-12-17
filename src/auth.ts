import { HTTPException } from "hono/http-exception";
import { createMiddleware } from "hono/factory";
import { Config } from "./config";
import type { Bindings, Env } from "./types";
import { getCookie } from 'hono/cookie';

export async function hashKey(key: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export function localDemo(env: Env, url: string): boolean {
  return env.DEV_MODE === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
}
function bearer(header: string | undefined): string {
  if (!header?.startsWith("Bearer ") || header.length > 512) throw new HTTPException(401, { message: "Bearer key required" });
  return header.slice(7);
}
export const tenantAuth = createMiddleware<Bindings>(async (c, next) => {
  const authorization = c.req.header('Authorization');
  const session = getCookie(c, 'saas_session');
  if (!authorization && session) {
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('Origin') !== new URL(c.req.url).origin) throw new HTTPException(403, { message: 'Same-origin required for session writes' });
    const row = await c.env.DB.prepare(`SELECT t.id,t.config_json,t.config_version,u.id AS user_id,u.role,u.demo FROM sessions s
      JOIN users u ON u.id=s.user_id JOIN tenants t ON t.id=u.tenant_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.active=1 AND t.active=1`).bind(await hashKey(session), Date.now()).first<{ id: string; config_json: string; config_version: number; user_id: string; role: 'owner' | 'member' | 'viewer'; demo: number }>();
    if (!row || row.demo && !localDemo(c.env, c.req.url)) throw new HTTPException(401, { message: 'Invalid or expired session' });
    const config = Config.parse(JSON.parse(row.config_json));
    if (config.tenantId !== row.id) throw new HTTPException(500);
    c.set('tenant', { id: row.id, config, version: row.config_version });
    c.set('principal', { id: row.user_id, role: row.role, kind: 'session' });
    await next(); return;
  }
  const key = bearer(authorization);
  if (key.startsWith("demo-") && !localDemo(c.env, c.req.url)) throw new HTTPException(401);
  const row = await c.env.DB.prepare(`SELECT t.id,t.config_json,t.config_version FROM tenants t
    JOIN api_keys k ON k.tenant_id=t.id WHERE k.key_hash=? AND k.active=1 AND t.active=1`).bind(await hashKey(key)).first<{ id: string; config_json: string; config_version: number }>();
  if (!row) throw new HTTPException(401, { message: "Invalid or inactive tenant key" });
  const config = Config.parse(JSON.parse(row.config_json));
  if (config.tenantId !== row.id) throw new HTTPException(500, { message: "Invalid tenant configuration" });
  c.set("tenant", { id: row.id, config, version: row.config_version });
  c.set('principal', { id: 'key:' + (await hashKey(key)).slice(0, 12), role: 'owner', kind: 'key' });
  await next();
});
export const adminAuth = createMiddleware<Bindings>(async (c, next) => {
  const provided = bearer(c.req.header("Authorization"));
  const expected = c.env.ADMIN_API_KEY;
  if (!expected || expected.startsWith("demo-") && !localDemo(c.env, c.req.url)) throw new HTTPException(401);
  const a = await hashKey(provided), b = await hashKey(expected);
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  if (diff) throw new HTTPException(401);
  c.set('principal', { id: 'platform-admin', role: 'owner', kind: 'key' });
  await next();
});
