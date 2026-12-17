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
