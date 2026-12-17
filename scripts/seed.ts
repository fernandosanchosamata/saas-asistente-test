import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { industryConfig } from "../src/config";
import { hashKey } from "../src/auth";
import { passwordHash } from "../src/passwords";

// Local-only seed: idempotent; does not overwrite edited configs or prices.
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;
let sql = "";
for (const [id, industry, key, name] of [
  ["barberia_001", "barbershop", "demo-barber-local-key", "Barbería demo"],
  ["tienda_001", "retail", "demo-retail-local-key", "Tienda demo"],
  ["clinica_001", "dentistry", "demo-dental-local-key", "Clínica demo"],
] as const) {
  sql += `INSERT OR IGNORE INTO tenants(id,name,config_json) VALUES (${quote(id)},${quote(name)},${quote(JSON.stringify(industryConfig(id, industry)))});\n`;
  sql += `INSERT OR IGNORE INTO api_keys(key_hash,tenant_id) VALUES (${quote(await hashKey(key))},${quote(id)});\n`;
  sql += `INSERT OR IGNORE INTO assistants(tenant_id,id,created_at) VALUES (${quote(id)},${quote(crypto.randomUUID())},${Date.now()});\n`;
}
sql += "INSERT OR IGNORE INTO offerings(tenant_id,id,name,kind,price_cents,duration_minutes) VALUES ('barberia_001','corte','Corte clásico','service',2500,30),('barberia_001','barba','Arreglo de barba','service',1500,30),('tienda_001','cuaderno','Cuaderno','product',1200,30),('tienda_001','lapicero','Lapicero','product',350,30);\n";
sql += "INSERT OR IGNORE INTO offerings(tenant_id,id,name,kind,price_cents,duration_minutes) VALUES ('clinica_001','consulta','Consulta dental','service',8000,30);\n";
// Demo identity is rejected by authentication outside DEV_MODE + localhost.
// Re-running setup never resets an existing user's password.
sql += `INSERT OR IGNORE INTO users(id,tenant_id,email,role,password_hash,demo) VALUES ('local-demo-owner','barberia_001','admin@demo.local','owner',${quote(await passwordHash('admin'))},1);\n`;
mkdirSync(".wrangler", { recursive: true }); writeFileSync(".wrangler/seed.sql", sql);
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const persist = process.argv[2];
execFileSync(process.execPath, [wrangler, "d1", "execute", "DB", "--local", "--file=.wrangler/seed.sql", ...(persist ? ['--persist-to', persist] : [])], { stdio: "inherit" });
