PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS tenants (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, config_json TEXT NOT NULL CHECK(json_valid(config_json)),
 config_version INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS api_keys (
 key_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS offerings (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('service','product')), price_cents INTEGER NOT NULL CHECK(price_cents>=0),
 duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK(duration_minutes BETWEEN 15 AND 180), active INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS appointments (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, offering_id TEXT NOT NULL, customer TEXT NOT NULL,
 start_at TEXT NOT NULL, end_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'booked',
 PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,offering_id) REFERENCES offerings(tenant_id,id)
);
CREATE INDEX IF NOT EXISTS appointments_slots ON appointments(tenant_id,status,start_at,end_at);
CREATE TABLE IF NOT EXISTS quotations (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, customer TEXT NOT NULL,
 total_cents INTEGER NOT NULL, currency TEXT NOT NULL, created_at TEXT NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS quotation_lines (
 tenant_id TEXT NOT NULL, quotation_id TEXT NOT NULL, offering_id TEXT NOT NULL,
 name TEXT NOT NULL, quantity INTEGER NOT NULL, unit_price_cents INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,quotation_id,offering_id),
 FOREIGN KEY(tenant_id,quotation_id) REFERENCES quotations(tenant_id,id),
 FOREIGN KEY(tenant_id,offering_id) REFERENCES offerings(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS ai_usage (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), month TEXT NOT NULL,
 spent_micros INTEGER NOT NULL DEFAULT 0, reserved_micros INTEGER NOT NULL DEFAULT 0,
 calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tenant_id,month)
);
CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), email TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('owner','member','viewer')), password_hash TEXT,
 active INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0,
 UNIQUE(tenant_id,email), UNIQUE(tenant_id,id)
);
CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS invitations (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS subscriptions (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id), plan TEXT NOT NULL CHECK(plan IN ('starter','pro')),
 status TEXT NOT NULL CHECK(status IN ('trial','active','past_due','suspended'))
);
CREATE TABLE IF NOT EXISTS rate_buckets (
 scope TEXT NOT NULL, window INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 1,
 PRIMARY KEY(scope,window)
);
CREATE TABLE IF NOT EXISTS idempotency (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), key TEXT NOT NULL, fingerprint TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending', status INTEGER, response TEXT, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,key)
);
CREATE TABLE IF NOT EXISTS audit_log (
 id TEXT PRIMARY KEY, tenant_id TEXT, actor TEXT NOT NULL, action TEXT NOT NULL,
 status INTEGER NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_tenant_time ON audit_log(tenant_id,created_at);
