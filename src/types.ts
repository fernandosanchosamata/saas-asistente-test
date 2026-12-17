import type { TenantConfig } from "./config";
export interface Env extends Pick<Cloudflare.Env, 'DB'> {
 ASSETS?: { fetch(request: Request): Promise<Response> };
 DEV_MODE?: string; ADMIN_API_KEY?: string; AI_MODE?: string; OPENROUTER_API_KEY?: string;
 OPENAI_API_KEY?: string; OPENAI_MODEL?: string; AI_INPUT_RATE?: string; AI_OUTPUT_RATE?: string;
 ZERNIO_API_KEY?: string; ZERNIO_WEBHOOK_SECRET?: string; PUBLIC_URL?: string;
 CHANNEL_MODE?: string; BILLING_MODE?: string;
 JOBS?: { send(body: { provider: string; eventId: string }): Promise<void> };
}
export interface Tenant { id: string; config: TenantConfig; version: number }
export type Role = 'owner' | 'member' | 'viewer';
export interface Principal { id: string; role: Role; kind: 'session' | 'key' }
export type Bindings = { Bindings: Env; Variables: { tenant: Tenant; principal: Principal; requestId: string } };
