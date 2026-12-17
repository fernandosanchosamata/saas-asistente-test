import { describe, expect, it } from "vitest";
import { Config, enabledTools, industryConfig } from "../src/config";
import { page } from "../src/legacy-ui";

describe("industry configuration", () => {
  it("provides two independent templates", () => {
    const barber = industryConfig("barberia_001", "barbershop"), store = industryConfig("tienda_001", "retail");
    expect(barber.features.appointments).toBe(true); expect(store.features.productCatalog).toBe(true);
    barber.features.appointments = false;
    expect(industryConfig("barberia_002", "barbershop").features.appointments).toBe(true);
  });
  it("rejects unknown features, tools and invalid identifiers", () => {
    const cfg = industryConfig("barberia_001", "barbershop");
    expect(Config.safeParse({ ...cfg, tenantId: "../other" }).success).toBe(false);
    expect(Config.safeParse({ ...cfg, features: { ...cfg.features, arbitrary: true } }).success).toBe(false);
    expect(Config.safeParse({ ...cfg, tools: ["executeSQL"] }).success).toBe(false);
  });
  it("requires both module and tool and validates budgets", () => {
    const cfg = industryConfig("barberia_001", "barbershop"); cfg.features.appointments = false;
    expect(Config.safeParse(cfg).success).toBe(false);
    cfg.tools = ["getPrices"]; expect(enabledTools(Config.parse(cfg))).toEqual(["getPrices"]);
    expect(Config.safeParse({ ...cfg, limits: { monthlyAIBudgetUSD: -1 } }).success).toBe(false);
  });
  it("renders demo credentials only for local mode", () => {
    expect(page(true)).toContain('id="demo"'); expect(page(false)).not.toContain('id="demo"');
    expect(page(false)).toContain('const demo=false');
    expect(page(false)).toContain('textContent');
  });
});
