import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import { z, ZodError } from "zod";
import { Config, Industry, industryConfig } from "./config";
import { adminAuth, tenantAuth, hashKey, localDemo } from "./auth";
import { executeTool, listOfferings, OfferingInput, requireFeature, getOffering, requireTool } from "./modules";
import { chat } from "./chat";
import type { Bindings } from "./types";
import { page } from "./ui";
import { page as legacyPage } from './legacy-ui';
import { authRoutes, accountRoutes, platformAccounts } from './accounts';
import { controls, idempotency, subscription, cleanup, throttle } from './operations';
import { saas } from './saas';
import { webhook, recover, deliver } from './channels';
import { processEvent } from './conversations';
import { billingTick } from './billing';
import type { Env } from './types';
import { retain } from './privacy';
import { businessRoutes } from './business';
import { consentRoutes } from './consent';
import { recoveryRoutes } from './recovery';

export const app = new Hono<Bindings>();
app.use("*", bodyLimit({ maxSize: 32768, onError: c => c.json({ error: "Request too large" }, 413) }));
app.use("*", async (c, next) => {
  const requestId = crypto.randomUUID(); c.set('requestId', requestId); c.header('X-Request-Id', requestId);
  c.header("Cache-Control", "no-store"); c.header("X-Content-Type-Options", "nosniff");
  c.header('Referrer-Policy', 'no-referrer'); c.header('X-Frame-Options', 'DENY');
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000');
  const origin = c.req.header("Origin");
  if (!["GET", "HEAD"].includes(c.req.method) && origin && origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-origin request denied" }, 403);
  if (c.req.path.startsWith('/api/')) await throttle(c.env, 'ingress:' + await hashKey(c.req.header('CF-Connecting-IP') ?? 'local'), 300);
  await next();
  if (c.res.status === 429) c.header('Retry-After', '60');
  if ((c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/')) && !['GET', 'HEAD'].includes(c.req.method)) {
    const actor = c.get('principal')?.id ?? 'anonymous', tenantId = c.get('tenant')?.id ?? c.req.param('id') ?? null;
    const action = c.req.method + ' ' + c.req.routePath;
    try {
      await c.env.DB.prepare('INSERT INTO audit_log(id,tenant_id,actor,action,status,request_id,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(), tenantId, actor, action, c.res.status, requestId, Date.now()).run();
    } catch { console.error(JSON.stringify({ event: 'audit_write_failed', requestId })); }
    console.log(JSON.stringify({ event: 'api_write', requestId, tenantId, actor, action, status: c.res.status }));
  }
});
app.onError((error, c) => {
  if (error instanceof ZodError) return c.json({ error: "Invalid request", issues: error.issues.map(i => ({ path: i.path, message: i.message })) }, 400);
  if (error instanceof HTTPException) return c.json({ error: error.message || "Request rejected" }, error.status);
  if (error instanceof SyntaxError) return c.json({ error: "Invalid JSON" }, 400);
  console.error("request failed", { type: error.name });
  return c.json({ error: "Internal error" }, 500);
});
app.get("/health", c => c.json({ status: "ok" }));
app.get('/ready', async c => { try { await c.env.DB.prepare('SELECT 1 FROM tenants LIMIT 1').first(); return c.json({ status: 'ready' }); } catch { return c.json({ status: 'unavailable' }, 503); } });
app.get("/", c => {
  c.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return c.html(page(localDemo(c.env, c.req.url)));
});
app.get('/assets/*', c => c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.notFound());
app.get('/legacy', c => {
 const nonce=crypto.randomUUID();
 c.header('Content-Security-Policy',`default-src 'self'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
 return c.html(legacyPage(localDemo(c.env,c.req.url),nonce));
});
app.route('/auth', authRoutes);
app.route('/auth', recoveryRoutes);
app.route('/webhooks/zernio', webhook);

app.use("/api/admin/*", adminAuth);
app.route('/api/admin', platformAccounts);
app.get("/api/admin/tenants", async c => c.json((await c.env.DB.prepare("SELECT id,name,config_version,active FROM tenants ORDER BY id").all()).results));
app.post("/api/admin/tenants", async c => {
  const input = z.object({ tenantId: z.string(), name: z.string().min(1).max(100), industry: Industry, config: z.unknown().optional() }).strict().parse(await c.req.json());
  const config = input.config ? Config.parse(input.config) : industryConfig(input.tenantId, input.industry);
  if (config.tenantId !== input.tenantId || config.industry !== input.industry) return c.json({ error: "Tenant/industry mismatch" }, 400);
  const exists = await c.env.DB.prepare("SELECT id FROM tenants WHERE id=?").bind(input.tenantId).first();
  if (exists) return c.json({ error: "Tenant exists" }, 409);
  const apiKey = `tenant-${crypto.randomUUID()}-${crypto.randomUUID()}`;
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO tenants(id,name,config_json) VALUES (?,?,?)").bind(input.tenantId, input.name, JSON.stringify(config)),
    c.env.DB.prepare("INSERT INTO api_keys(key_hash,tenant_id) VALUES (?,?)").bind(await hashKey(apiKey), input.tenantId),
    c.env.DB.prepare('INSERT INTO assistants(tenant_id,id,created_at) VALUES (?,?,?)').bind(input.tenantId, crypto.randomUUID(), Date.now()),
  ]);
  return c.json({ tenantId: input.tenantId, apiKey, config, version: 1 }, 201);
});
app.put("/api/admin/tenants/:id/config", async c => {
  const input = z.object({ expectedVersion: z.number().int().positive(), config: Config }).strict().parse(await c.req.json());
  if (input.config.tenantId !== c.req.param("id")) return c.json({ error: "Tenant mismatch" }, 400);
  const row = await c.env.DB.prepare("UPDATE tenants SET config_json=?,config_version=config_version+1 WHERE id=? AND config_version=? RETURNING config_version").bind(JSON.stringify(input.config), c.req.param("id"), input.expectedVersion).first();
  if (!row) return c.json({ error: "Tenant missing or stale config version" }, 409);
  return c.json({ version: (row as any).config_version });
});
app.patch("/api/admin/tenants/:id/status", async c => {
  const input = z.object({ active: z.boolean() }).strict().parse(await c.req.json());
  const row = await c.env.DB.prepare("UPDATE tenants SET active=? WHERE id=? RETURNING id").bind(input.active ? 1 : 0, c.req.param("id")).first();
  return row ? c.json({ ok: true }) : c.json({ error: "Tenant not found" }, 404);
});

// No tenantId supplied by the client is ever used to select operational data.
const api = new Hono<Bindings>(); api.use("*", tenantAuth); api.use('*', controls); api.use('*', idempotency);
api.route('/', accountRoutes);
api.route('/', saas);
api.route('/', businessRoutes);
api.route('/', consentRoutes);
api.get("/config", c => c.json({ config: c.get("tenant").config, version: c.get("tenant").version }));
api.get("/usage", async c => {
  const month = new Date().toISOString().slice(0, 7);
  const usage = await c.env.DB.prepare("SELECT month,spent_micros,reserved_micros,calls FROM ai_usage WHERE tenant_id=? AND month=?").bind(c.get("tenant").id, month).first();
  return c.json({ budgetUSD: c.get("tenant").config.limits.monthlyAIBudgetUSD, usage: usage ?? { month, spent_micros: 0, reserved_micros: 0, calls: 0 } });
});
api.get("/prices", async c => c.json(await executeTool(c.env, c.get("tenant"), "getPrices", {})));
api.get("/catalog", async c => c.json(await executeTool(c.env, c.get("tenant"), "getCatalog", {})));
api.get("/offerings", async c => c.json(await listOfferings(c.env, c.get("tenant"))));
api.post("/offerings", async c => {
  const input = OfferingInput.parse(await c.req.json()), tenant = c.get("tenant");
  if (input.kind === "product") requireFeature(tenant, "productCatalog");
  const limits = (await subscription(c.env, tenant.id)).limits;
  const saved = await c.env.DB.batch([c.env.DB.prepare(`INSERT INTO offerings(tenant_id,id,name,kind,price_cents,duration_minutes)
    SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM offerings WHERE tenant_id=? AND active=1)<?
    OR EXISTS(SELECT 1 FROM offerings WHERE tenant_id=? AND id=? AND active=1)
    ON CONFLICT(tenant_id,id) DO UPDATE SET name=excluded.name,kind=excluded.kind,price_cents=excluded.price_cents,duration_minutes=excluded.duration_minutes,active=1 RETURNING id`).bind(tenant.id, input.id, input.name, input.kind, input.priceCents, input.durationMinutes, tenant.id, limits.offerings, tenant.id, input.id),
    c.env.DB.prepare('UPDATE tenants SET config_version=config_version+1 WHERE id=? AND changes()>0').bind(tenant.id)]);
  if (!saved[0].results.length) return c.json({ error: 'Offering quota reached' }, 409);
  return c.json({ id: input.id }, 201);
});
api.delete("/offerings/:id", async c => {
  const result = await c.env.DB.batch([c.env.DB.prepare("UPDATE offerings SET active=0 WHERE tenant_id=? AND id=? AND active=1 RETURNING id").bind(c.get("tenant").id, c.req.param("id")),c.env.DB.prepare('UPDATE tenants SET config_version=config_version+1 WHERE id=? AND changes()>0').bind(c.get('tenant').id)]);
  const row=result[0].results[0];
  return row ? c.json({ ok: true }) : c.json({ error: "Offering not found" }, 404);
});
api.get("/availability", async c => c.json(await executeTool(c.env, c.get("tenant"), "getAvailability", { offeringId: c.req.query("offeringId"), date: c.req.query("date") })));
api.get("/appointments", async c => {
  requireFeature(c.get("tenant"), "appointments");
  return c.json((await c.env.DB.prepare("SELECT id,offering_id,customer,start_at,end_at,status FROM appointments WHERE tenant_id=? ORDER BY start_at DESC LIMIT 100").bind(c.get("tenant").id).all()).results);
});
api.post("/appointments", async c => c.json(await executeTool(c.env, c.get("tenant"), "createAppointment", await c.req.json(), true), 201));
api.delete("/appointments/:id", async c => {
  requireFeature(c.get("tenant"), "appointments"); requireTool(c.get("tenant"), "createAppointment");
  const row = await c.env.DB.prepare("UPDATE appointments SET status='cancelled' WHERE tenant_id=? AND id=? AND status='booked' RETURNING id").bind(c.get("tenant").id, c.req.param("id")).first();
  return row ? c.json({ ok: true }) : c.json({ error: "Appointment not found" }, 404);
});
api.get("/quotations", async c => {
  requireFeature(c.get("tenant"), "quotations");
  return c.json((await c.env.DB.prepare("SELECT id,customer,total_cents,currency,created_at FROM quotations WHERE tenant_id=? ORDER BY created_at DESC LIMIT 100").bind(c.get("tenant").id).all()).results);
});
api.post("/quotations", async c => c.json(await executeTool(c.env, c.get("tenant"), "createQuotation", await c.req.json(), true), 201));
api.get("/quotations/:id", async c => {
  requireFeature(c.get("tenant"), "quotations");
  const tenant = c.get("tenant"), id = c.req.param("id");
  const quote = await c.env.DB.prepare("SELECT id,customer,total_cents,currency,created_at FROM quotations WHERE tenant_id=? AND id=?").bind(tenant.id, id).first();
  if (!quote) return c.json({ error: "Quotation not found" }, 404);
  const lines = (await c.env.DB.prepare("SELECT offering_id,name,quantity,unit_price_cents FROM quotation_lines WHERE tenant_id=? AND quotation_id=?").bind(tenant.id, id).all()).results;
  return c.json({ ...quote, items: lines });
});
api.post("/chat", async c => c.json(await chat(c.env, c.get("tenant"), await c.req.json())));
app.route("/api", api);
export default {
 fetch: app.fetch,
 scheduled: async (_event: ScheduledController, env: Env) => { await billingTick(env); await recover(env); await cleanup(env); await retain(env); },
 queue: async (batch: MessageBatch<{provider:string;eventId:string}>, env: Env) => {
  for (const message of batch.messages) {
   try { await processEvent(env,message.body.provider,message.body.eventId); message.ack(); }
   catch { message.retry({delaySeconds:60}); }
  }
  await deliver(env);
 },
};
