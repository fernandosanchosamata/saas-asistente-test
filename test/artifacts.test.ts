import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { page } from "../src/ui";
import { page as legacyPage } from '../src/legacy-ui';

describe("local delivery artifacts", () => {
  it('keeps the initial migration aligned with the reference schema', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    expect((read('../migrations/0001_initial.sql') + read('../migrations/0002_saas.sql') + read('../migrations/0003_registration.sql') + read('../migrations/0004_erasure_receipts.sql') + read('../migrations/0005_product.sql') + read('../migrations/0006_reconciliation.sql')).trim().replace(/^\uFEFF/, '')).toBe(read('../src/schema.sql').trim().replace(/^\uFEFF/, ''));
  });
  it("renders executable browser scripts in both modes", () => {
    for (const demo of [true, false]) {
      const script = legacyPage(demo).match(/<script>([\s\S]*?)<\/script>/)?.[1];
      expect(script).toBeTruthy();
      expect(() => new Function(script!)).not.toThrow();
    }
  });
  it('loads the React application from same-origin built assets',()=>{
    expect(page(true)).toContain('data-demo="true"');
    expect(page(false)).toContain('data-demo="false"');
    expect(page(false)).toContain('src="/assets/app.js"');
    expect(page(false)).toContain('href="/assets/app.css"');
  });
  it("provides a valid Postman collection with local defaults", () => {
    const collection = JSON.parse(readFileSync(new URL("../postman/saas-asistente.postman_collection.json", import.meta.url), "utf8"));
    expect(collection.info.schema).toContain("collection/v2.1.0");
    expect(collection.variable.find((v: any) => v.key === "baseUrl").value).toBe("http://127.0.0.1:8790");
    let requests = 0;
    function visit(items: any[]) {
      for (const item of items) {
        if (item.item) visit(item.item);
        if (item.request) {
          requests++;
          const url = typeof item.request.url === "string" ? item.request.url : item.request.url.raw;
          expect(url).toMatch(/^\{\{baseUrl\}\}\/(api|auth)\//);
        }
      }
    }
    visit(collection.item);
    expect(requests).toBeGreaterThan(10);
  });
});
