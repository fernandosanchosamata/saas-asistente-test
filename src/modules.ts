import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import { enabledTools, type Tool } from "./config";
import type { Env, Tenant } from "./types";
import { hours } from './schedules';

export const OfferingInput = z.object({ id: z.string().regex(/^[a-z0-9_-]{1,60}$/), name: z.string().min(1).max(120), kind: z.enum(["service", "product"]), priceCents: z.number().int().min(0).max(10000000), durationMinutes: z.number().int().min(15).max(180).default(30) }).strict();
export interface Offering { id: string; name: string; kind: string; price_cents: number; duration_minutes: number }
export const AvailabilityInput = z.object({ offeringId: z.string().min(1).max(60), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => { const d = new Date(v + "T00:00:00Z"); return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v; }, "Invalid date") }).strict();
export const AppointmentInput = z.object({ offeringId: z.string().min(1).max(60), customer: z.string().min(1).max(120), startAt: z.string().max(40).refine(v => /T.*(Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)), "ISO date with offset required") }).strict();
export const QuotationInput = z.object({ customer: z.string().min(1).max(120), items: z.array(z.object({ offeringId: z.string().min(1).max(60), quantity: z.number().int().min(1).max(100) }).strict()).min(1).max(20).refine(v => new Set(v.map(i => i.offeringId)).size === v.length, "Duplicate items") }).strict();
export function requireTool(tenant: Tenant, tool: Tool) {
  if (!enabledTools(tenant.config).includes(tool)) throw new HTTPException(403, { message: "Tool disabled for this tenant" });
}
export function requireFeature(tenant: Tenant, feature: keyof Tenant["config"]["features"]) {
  if (!tenant.config.features[feature]) throw new HTTPException(403, { message: "Module disabled for this tenant" });
}
export async function listOfferings(env: Env, tenant: Tenant, productsOnly = false): Promise<Offering[]> {
  const rows = await env.DB.prepare(`SELECT id,name,kind,price_cents,duration_minutes FROM offerings WHERE tenant_id=? AND active=1 ${productsOnly ? "AND kind='product'" : !tenant.config.features.productCatalog ? "AND kind='service'" : ""} ORDER BY name LIMIT 100`).bind(tenant.id).all<Offering>();
  return rows.results;
}
export async function getOffering(env: Env, tenant: Tenant, id: string): Promise<Offering> {
  const row = await env.DB.prepare("SELECT id,name,kind,price_cents,duration_minutes FROM offerings WHERE tenant_id=? AND id=? AND active=1").bind(tenant.id, id).first<Offering>();
  if (!row || row.kind === "product" && !tenant.config.features.productCatalog) throw new HTTPException(404, { message: "Offering not found" }); return row;
}

function localParts(date: Date, zone: string) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date).filter(p => p.type !== "literal").map(p => [p.type, p.value]));
}
function slotDate(day: string, minute: number, zone: string): Date {
  const target = Date.parse(day + "T00:00:00Z") + minute * 60000;
  let time = target;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(time), zone);
    const seen = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    if (seen === target) return new Date(time);
    time += target - seen;
  }
  throw new HTTPException(400, { message: "Invalid local slot" });
}
export async function availability(env: Env, tenant: Tenant, input: unknown) {
  const args = AvailabilityInput.parse(input); const offering = await getOffering(env, tenant, args.offeringId);
  if (offering.kind !== "service") throw new HTTPException(400, { message: "Appointments require a service" });
  const schedule = await hours(env, tenant.id, args.date);
  if (!schedule) return { offeringId: offering.id, date: args.date, timeZone: tenant.config.timeZone, slots: [] };
  const from = slotDate(args.date, schedule.start_minute, tenant.config.timeZone).toISOString();
  const until = slotDate(args.date, schedule.end_minute, tenant.config.timeZone).toISOString();
  const busy = (await env.DB.prepare("SELECT start_at,end_at FROM appointments WHERE tenant_id=? AND status='booked' AND start_at<? AND end_at>?").bind(tenant.id, until, from).all<{ start_at: string; end_at: string }>()).results;
  const slots = [];
  for (let minute = schedule.start_minute; minute + offering.duration_minutes <= schedule.end_minute; minute += 30) {
    const start = slotDate(args.date, minute, tenant.config.timeZone), end = new Date(start.getTime() + offering.duration_minutes * 60000);
    if (start.getTime() > Date.now() && !busy.some(b => b.start_at < end.toISOString() && b.end_at > start.toISOString())) slots.push(start.toISOString());
  }
  return { offeringId: offering.id, date: args.date, timeZone: tenant.config.timeZone, slots };
}
export type WriteGuard={conversationId:string;owner:string;fence:number;deadline:number};
function writeGuard(tenant:Tenant,guard?:WriteGuard){
 const now=Date.now();
 return {sql:` AND EXISTS(SELECT 1 FROM tenants WHERE id=? AND active=1 AND config_version=?)
 AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE tenant_id=? AND (status IN ('past_due','suspended') OR (period_end<=? AND (status='trial' OR cancel_at_period_end=1 OR provider!='mock'))))`+(guard?` AND ?>? AND EXISTS(SELECT 1 FROM conversations c WHERE c.tenant_id=? AND c.id=? AND c.lease_owner=? AND c.fence=? AND c.lease_until>? AND NOT EXISTS(SELECT 1 FROM contact_consents cs WHERE cs.tenant_id=c.tenant_id AND cs.contact_id=c.contact_id AND cs.purpose='attention' AND cs.state='withdrawn'))`:''),
 args:[tenant.id,tenant.version,tenant.id,now,...(guard?[guard.deadline,now,tenant.id,guard.conversationId,guard.owner,guard.fence,now]:[])]};
}
export async function createAppointment(env: Env, tenant: Tenant, input: unknown, operationId?: string,guard?:WriteGuard) {
  const args = AppointmentInput.parse(input); const service = await getOffering(env, tenant, args.offeringId);
  if (operationId) {
    const previous = await env.DB.prepare('SELECT id,offering_id AS offeringId,customer,start_at AS startAt,end_at AS endAt FROM appointments WHERE tenant_id=? AND id=?').bind(tenant.id, operationId).first();
    if (previous) return previous;
  }
  const start = new Date(args.startAt), parts = localParts(start, tenant.config.timeZone);
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const minute = Number(parts.hour) * 60 + Number(parts.minute);
  const schedule = await hours(env, tenant.id, day);
  if (!schedule || service.kind !== "service" || start.getTime() <= Date.now() || start.getUTCMilliseconds() || parts.second !== "00" || minute % 30 || minute < schedule.start_minute || minute + service.duration_minutes > schedule.end_minute) throw new HTTPException(400, { message: "Use a future available slot in business hours" });
  const id = operationId ?? crypto.randomUUID(), end = new Date(start.getTime() + service.duration_minutes * 60000).toISOString(), startAt = start.toISOString();
  // Atomic check+insert: two concurrent clients cannot reserve the same chair.
  const gate=writeGuard(tenant,guard);
  const row = await env.DB.prepare(`INSERT INTO appointments(tenant_id,id,offering_id,customer,start_at,end_at)
    SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM appointments WHERE tenant_id=? AND status='booked' AND start_at<? AND end_at>?) ${gate.sql} RETURNING id`).bind(tenant.id, id, args.offeringId, args.customer, startAt, end, tenant.id, end, startAt,...gate.args).first();
  if (!row) throw new HTTPException(409, { message: "Slot already booked" });
  return { id, offeringId: service.id, customer: args.customer, startAt, endAt: end, localDate: day };
}
export async function createQuotation(env: Env, tenant: Tenant, input: unknown, operationId?: string,guard?:WriteGuard) {
  const args = QuotationInput.parse(input);
  if (operationId) {
    const previous = await env.DB.prepare('SELECT id,total_cents AS totalCents,currency FROM quotations WHERE tenant_id=? AND id=?').bind(tenant.id, operationId).first();
    if (previous) return previous;
  }
  const lines = await Promise.all(args.items.map(async item => ({ ...item, offering: await getOffering(env, tenant, item.offeringId) })));
  const totalCents = lines.reduce((sum, line) => sum + line.offering.price_cents * line.quantity, 0), id = operationId ?? crypto.randomUUID();
  const gate=writeGuard(tenant,guard);
  const saved=await env.DB.batch([
    env.DB.prepare(`INSERT INTO quotations(tenant_id,id,customer,total_cents,currency,created_at) SELECT ?,?,?,?,?,? WHERE 1=1 ${gate.sql} RETURNING id`).bind(tenant.id, id, args.customer, totalCents, tenant.config.currency, new Date().toISOString(),...gate.args),
    ...lines.map(line => env.DB.prepare("INSERT INTO quotation_lines(tenant_id,quotation_id,offering_id,name,quantity,unit_price_cents) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM quotations WHERE tenant_id=? AND id=?)").bind(tenant.id, id, line.offeringId, line.offering.name, line.quantity, line.offering.price_cents,tenant.id,id)),
  ]);
  if(!saved[0].results.length)throw new HTTPException(409,{message:'Business permissions or configuration changed'});
  return { id, customer: args.customer, totalCents, currency: tenant.config.currency, items: lines.map(l => ({ offeringId: l.offeringId, name: l.offering.name, quantity: l.quantity, unitPriceCents: l.offering.price_cents })) };
}
export async function executeTool(env: Env, tenant: Tenant, tool: Tool, args: unknown, confirmed = false, operationId?: string,guard?:WriteGuard) {
  requireTool(tenant, tool);
  if (["createAppointment", "createQuotation"].includes(tool) && !confirmed) throw new HTTPException(400, { message: "Explicit confirmation required" });
  switch (tool) {
    case "getPrices": return { currency: tenant.config.currency, items: await listOfferings(env, tenant) };
    case "getCatalog": return { currency: tenant.config.currency, items: await listOfferings(env, tenant, true) };
    case "getAvailability": return availability(env, tenant, args);
    case "createAppointment": return createAppointment(env, tenant, args, operationId,guard);
    case "createQuotation": return createQuotation(env, tenant, args, operationId,guard);
  }
}
