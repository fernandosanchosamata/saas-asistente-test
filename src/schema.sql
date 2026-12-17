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
CREATE TABLE assistants (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 id TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1 CHECK(active=1),
 created_at INTEGER NOT NULL
);
INSERT INTO assistants SELECT id,lower(hex(randomblob(16))),1,unixepoch()*1000 FROM tenants;
CREATE TABLE business_hours (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
 start_minute INTEGER NOT NULL CHECK(start_minute>=0 AND start_minute%30=0),
 end_minute INTEGER NOT NULL CHECK(end_minute<=1440 AND end_minute%30=0 AND end_minute>start_minute),
 PRIMARY KEY(tenant_id,weekday)
);
CREATE TABLE schedule_settings (tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE);
CREATE TABLE channel_connections (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, id TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('mock','zernio')), profile_id TEXT, account_id TEXT,
 active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(provider,account_id)
);
CREATE UNIQUE INDEX one_active_channel ON channel_connections(tenant_id,provider) WHERE active=1;
CREATE TABLE channel_setup (
 token_hash TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL, profile_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE contacts (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, connection_id TEXT NOT NULL, external_id TEXT NOT NULL, name TEXT NOT NULL,
 created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,connection_id,external_id),
 FOREIGN KEY(tenant_id,connection_id) REFERENCES channel_connections(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE conversations (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, contact_id TEXT NOT NULL, connection_id TEXT NOT NULL,
 external_id TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'bot' CHECK(mode IN ('bot','human')),
 lease_owner TEXT, lease_until INTEGER NOT NULL DEFAULT 0, fence INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,connection_id,external_id),
 FOREIGN KEY(tenant_id) REFERENCES assistants(tenant_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,connection_id) REFERENCES channel_connections(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX conversations_recent ON conversations(tenant_id,updated_at);
CREATE TABLE messages (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, id TEXT NOT NULL,
 conversation_id TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')),
 body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
 UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX messages_history ON messages(tenant_id,conversation_id,sequence);
CREATE TABLE confirmations (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, conversation_id TEXT NOT NULL,
 tool TEXT NOT NULL, args_json TEXT NOT NULL, expires_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', result_json TEXT,
 PRIMARY KEY(tenant_id,id), FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_proposal ON confirmations(tenant_id,conversation_id) WHERE status='pending';
CREATE TABLE webhook_events (
 provider TEXT NOT NULL, event_id TEXT NOT NULL, tenant_id TEXT NOT NULL,
 conversation_id TEXT NOT NULL, message_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
 PRIMARY KEY(provider,event_id), FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX pending_events ON webhook_events(status,next_attempt_at);
CREATE TABLE outbound_messages (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, conversation_id TEXT NOT NULL,
 inbound_id TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
 attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, provider_id TEXT,
 created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,inbound_id),
 FOREIGN KEY(tenant_id,conversation_id) REFERENCES conversations(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX outbound_pending ON outbound_messages(status,next_attempt_at);
CREATE TABLE ai_calls (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, id TEXT NOT NULL,
 message_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
 input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
 input_rate INTEGER NOT NULL, output_rate INTEGER NOT NULL, reserved_micros INTEGER NOT NULL,
 cost_micros INTEGER NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id)
);
CREATE INDEX ai_calls_recent ON ai_calls(tenant_id,created_at);
ALTER TABLE subscriptions ADD COLUMN provider TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE subscriptions ADD COLUMN period_start INTEGER;
ALTER TABLE subscriptions ADD COLUMN period_end INTEGER;
ALTER TABLE subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0;
CREATE TABLE payment_events (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, event_id TEXT NOT NULL,
 type TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,event_id)
);
CREATE TABLE registration_claims (
 email TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE TABLE erased_event_receipts (
 event_hash TEXT PRIMARY KEY,
 expires_at INTEGER NOT NULL
);
CREATE TABLE business_profiles (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 legal_name TEXT NOT NULL DEFAULT '', tax_id TEXT NOT NULL DEFAULT '',
 phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '',
 address TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
 description TEXT NOT NULL DEFAULT '', consent_notice TEXT NOT NULL DEFAULT '',
 notice_version TEXT NOT NULL DEFAULT 'demo-v1', updated_at INTEGER NOT NULL
);
CREATE TABLE consent_commands (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, contact_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
 response TEXT, nonce TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE consent_events (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, id TEXT NOT NULL,
 contact_id TEXT NOT NULL, purpose TEXT NOT NULL CHECK(purpose IN ('attention','reminders','marketing')),
 state TEXT NOT NULL CHECK(state IN ('granted','withdrawn')),
 source TEXT NOT NULL CHECK(source IN ('inbound','manual')), actor TEXT NOT NULL,
 notice_version TEXT NOT NULL, evidence TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(tenant_id,id),
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX consent_history ON consent_events(tenant_id,contact_id,sequence);
CREATE TABLE contact_consents (
 tenant_id TEXT NOT NULL, contact_id TEXT NOT NULL, purpose TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('granted','withdrawn')), sequence INTEGER NOT NULL REFERENCES consent_events(sequence),
 updated_at INTEGER NOT NULL, PRIMARY KEY(tenant_id,contact_id,purpose),
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE consent_requests (
 tenant_id TEXT NOT NULL, contact_id TEXT NOT NULL, notice_version TEXT NOT NULL,
 notice_text TEXT NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,contact_id),
 FOREIGN KEY(tenant_id,contact_id) REFERENCES contacts(tenant_id,id) ON DELETE CASCADE
);
ALTER TABLE outbound_messages ADD COLUMN purpose TEXT NOT NULL DEFAULT 'attention';
CREATE TABLE recovery_tokens (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX recovery_user ON recovery_tokens(user_id);
CREATE TABLE local_mailbox (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 body TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX recent_outbound ON outbound_messages(tenant_id,created_at);
CREATE INDEX pending_ai_calls ON ai_calls(status,created_at);
CREATE TABLE ai_reconciliations (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, event_id TEXT NOT NULL,
 call_id TEXT NOT NULL, previous_cost_micros INTEGER NOT NULL, cost_micros INTEGER NOT NULL,
 evidence TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,event_id),
 FOREIGN KEY(tenant_id,call_id) REFERENCES ai_calls(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX pending_inbound_messages ON messages(tenant_id,conversation_id,sequence) WHERE direction='inbound' AND status='pending';
