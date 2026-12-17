import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { enabledTools } from './config';
import { AppointmentInput, AvailabilityInput, QuotationInput } from './modules';
import type { Env, Tenant } from './types';

export const schemas = {
 getPrices: z.object({}).strict(), getCatalog: z.object({}).strict(),
 getAvailability: AvailabilityInput, createAppointment: AppointmentInput, createQuotation: QuotationInput,
};
export type Turn = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export function toolDefinitions(tenant: Tenant) {
 return enabledTools(tenant.config).map(name => ({ type: 'function' as const, function: {
  name, description: name.startsWith('create') ? 'Prepare a proposal. Backend requires separate customer confirmation before writing.' : 'Read current business data.',
  parameters: z.toJSONSchema(schemas[name]),
 } }));
}

// Every generation is journaled before network I/O. Bounds include full UTF-8 payload,
// schema overhead and maximum output; prices are administrative configuration.
export async function generate(env: Env, tenant: Tenant, messageId: string, turns: Turn[], options:{deadline?:number;allowTools?:boolean}={}) {
 const remaining=(options.deadline??Date.now()+60000)-Date.now();
 if(remaining<=0)throw new HTTPException(504,{message:'Conversation deadline exceeded'});
 const provider = env.AI_MODE === 'openrouter' ? 'openrouter' : 'openai';
 const key = provider === 'openrouter' ? env.OPENROUTER_API_KEY : env.OPENAI_API_KEY;
 if (!key) throw new HTTPException(503, { message: 'LLM credentials missing' });
 const inputRate = Number(env.AI_INPUT_RATE), outputRate = Number(env.AI_OUTPUT_RATE);
 if (![inputRate, outputRate].every(v => Number.isSafeInteger(v) && v > 0 && v <= 1000000000)) throw new HTTPException(503, { message: 'Configure model token rates in microUSD per million tokens' });
 const model = env.OPENAI_MODEL ?? (provider === 'openrouter' ? 'openai/gpt-4.1-mini' : 'gpt-4.1-mini');
 const payload = { model, max_tokens: 512, messages: turns, ...(options.allowTools===false?{}:{tools: toolDefinitions(tenant)}) };
 const serialized = JSON.stringify(payload), bytes = new TextEncoder().encode(serialized).length;
 if (bytes > 48000) throw new HTTPException(400, { message: 'Conversation context too large' });
 const reservation = Math.ceil(((bytes + 2048) * inputRate + 512 * outputRate) / 1e6);
 const id = crypto.randomUUID(), month = new Date().toISOString().slice(0, 7);
 await env.DB.prepare('INSERT OR IGNORE INTO ai_usage(tenant_id,month) VALUES (?,?)').bind(tenant.id, month).run();
 const batch = await env.DB.batch([
  env.DB.prepare('UPDATE ai_usage SET reserved_micros=reserved_micros+? WHERE tenant_id=? AND month=? AND spent_micros+reserved_micros+?<=? RETURNING month').bind(reservation, tenant.id, month, reservation, Math.floor(tenant.config.limits.monthlyAIBudgetUSD * 1e6)),
  env.DB.prepare("INSERT INTO ai_calls(tenant_id,id,message_id,provider,model,input_rate,output_rate,reserved_micros,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE changes()>0").bind(tenant.id,id,messageId,provider,model,inputRate,outputRate,reservation,Date.now()),
 ]);
 if (!batch[0].results.length) throw new HTTPException(402, { message: 'AI budget exhausted' });
 let charged = reservation, input = 0, output = 0, estimated = 1, status = 'uncertain';
 try {
  const response = await fetch(provider === 'openrouter' ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions', {
   method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: serialized, signal: AbortSignal.timeout(Math.min(15000,remaining)),
  });
  if (!response.ok) {
   if (response.status >= 400 && response.status < 500) { charged = 0; status = 'rejected'; }
   await response.body?.cancel(); throw new HTTPException(502, { message: 'LLM provider unavailable' });
  }
  const body = await response.json() as { usage?: { prompt_tokens: number; completion_tokens: number }; choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[] };
  if (body.usage && [body.usage.prompt_tokens, body.usage.completion_tokens].every(v => Number.isSafeInteger(v) && v >= 0)) {
   input = body.usage.prompt_tokens; output = body.usage.completion_tokens;
   charged = Math.ceil((input * inputRate + output * outputRate) / 1e6); estimated = 0;
  }
  const message = body.choices?.[0]?.message;
  if (!message || (!message.content && !message.tool_calls?.length)) throw new HTTPException(502, { message: 'Empty LLM response' });
  if (message.tool_calls && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 5)) throw new HTTPException(502, { message: 'Invalid tool calls' });
  status = 'complete'; return message;
 } catch (error) {
  if (error instanceof HTTPException) throw error;
  throw new HTTPException(502, { message: 'LLM timeout or invalid response; estimated charge retained' });
 } finally {
  await env.DB.batch([
   env.DB.prepare("UPDATE ai_calls SET input_tokens=?,output_tokens=?,cost_micros=?,estimated=?,status=? WHERE tenant_id=? AND id=? AND status='pending' RETURNING id").bind(input,output,charged,estimated,status,tenant.id,id),
   env.DB.prepare('UPDATE ai_usage SET reserved_micros=MAX(0,reserved_micros-?),spent_micros=spent_micros+?,calls=calls+1 WHERE tenant_id=? AND month=? AND changes()>0').bind(reservation,charged,tenant.id,month),
  ]);
 }
}

export async function recordMock(env: Env, tenant: Tenant, messageId: string, input: string, output: string) {
 await env.DB.batch([
  env.DB.prepare("INSERT INTO ai_calls(tenant_id,id,message_id,provider,model,input_tokens,output_tokens,input_rate,output_rate,reserved_micros,status,created_at) VALUES (?,?,?,'mock','deterministic',?,?,0,0,0,'complete',?)").bind(tenant.id,crypto.randomUUID(),messageId,Math.ceil(input.length/4),Math.ceil(output.length/4),Date.now()),
  env.DB.prepare('INSERT INTO ai_usage(tenant_id,month,calls) VALUES (?,?,1) ON CONFLICT(tenant_id,month) DO UPDATE SET calls=calls+1').bind(tenant.id,new Date().toISOString().slice(0,7)),
 ]);
}

export async function recoverAI(env:Env,now=Date.now()){
 const rows=(await env.DB.prepare("SELECT tenant_id,id,reserved_micros,created_at FROM ai_calls WHERE status='pending' AND created_at<? LIMIT 100").bind(now-120000).all<{tenant_id:string;id:string;reserved_micros:number;created_at:number}>()).results;
 for(const row of rows)await env.DB.batch([
  env.DB.prepare("UPDATE ai_calls SET status='uncertain',estimated=1,cost_micros=reserved_micros WHERE tenant_id=? AND id=? AND status='pending' RETURNING id").bind(row.tenant_id,row.id),
  env.DB.prepare('UPDATE ai_usage SET reserved_micros=MAX(0,reserved_micros-?),spent_micros=spent_micros+?,calls=calls+1 WHERE tenant_id=? AND month=? AND changes()>0').bind(row.reserved_micros,row.reserved_micros,row.tenant_id,new Date(row.created_at).toISOString().slice(0,7)),
 ]);
}
