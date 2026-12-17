import { z } from "zod";
import barbershop from "./industries/barbershop.json";
import retail from "./industries/retail.json";

export const Industry = z.enum(["barbershop", "retail", "dentistry"]);
export const ToolName = z.enum(["getPrices", "getCatalog", "getAvailability", "createAppointment", "createQuotation"]);
export type Tool = z.infer<typeof ToolName>;
export const featureForTool: Partial<Record<Tool, "appointments" | "productCatalog" | "quotations">> = {
  getCatalog: "productCatalog", getAvailability: "appointments", createAppointment: "appointments", createQuotation: "quotations",
};
export const Config = z.object({
  tenantId: z.string().regex(/^[a-z0-9_-]{3,60}$/), industry: Industry,
  assistant: z.object({ name: z.string().min(1).max(80), language: z.enum(["es-PE", "es", "en"]), instructions: z.string().max(1000) }).strict(),
  features: z.object({ appointments: z.boolean(), productCatalog: z.boolean(), quotations: z.boolean() }).strict(),
  tools: z.array(ToolName).max(5).refine(v => new Set(v).size === v.length, "Duplicate tools"),
  limits: z.object({ monthlyAIBudgetUSD: z.number().min(0).max(1000) }).strict(),
  timeZone: z.string().refine(v => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }),
  currency: z.enum(["PEN", "USD"]),
}).strict().superRefine((cfg, ctx) => {
  for (const tool of cfg.tools) {
    const feature = featureForTool[tool];
    if (feature && !cfg.features[feature]) ctx.addIssue({ code: "custom", path: ["tools"], message: `${tool} requires ${feature}` });
  }
});
export type TenantConfig = z.infer<typeof Config>;
export function industryConfig(tenantId: string, industry: z.infer<typeof Industry>): TenantConfig {
  return Config.parse({ ...(industry === "retail" ? retail : barbershop), tenantId, industry,
    ...(industry === 'dentistry' ? { assistant: { name: 'Asistente dental', language: 'es-PE', instructions: 'Informa sobre servicios y agenda citas. No proporciones diagnósticos ni solicites información clínica.' } } : {}) });
}
export function enabledTools(config: TenantConfig): Tool[] {
  return config.tools.filter(tool => !featureForTool[tool] || config.features[featureForTool[tool]!]);
}
