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
