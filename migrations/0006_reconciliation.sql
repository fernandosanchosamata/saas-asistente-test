CREATE TABLE ai_reconciliations (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, event_id TEXT NOT NULL,
 call_id TEXT NOT NULL, previous_cost_micros INTEGER NOT NULL, cost_micros INTEGER NOT NULL,
 evidence TEXT NOT NULL, actor TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,event_id),
 FOREIGN KEY(tenant_id,call_id) REFERENCES ai_calls(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX pending_inbound_messages ON messages(tenant_id,conversation_id,sequence) WHERE direction='inbound' AND status='pending';
