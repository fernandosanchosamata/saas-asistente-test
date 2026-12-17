import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import { enabledTools, ToolName } from "./config";
import { generate, recordMock } from "./ai";
import { executeTool } from "./modules";
import type { Env, Tenant } from "./types";

export const ChatInput = z.object({
  message: z.string().min(1).max(2000),
  action: z.object({ tool: ToolName, args: z.unknown().default({}), confirm: z.boolean().default(false) }).strict().optional(),
}).strict();
export async function chat(env: Env, tenant: Tenant, input: unknown) {
 const args=ChatInput.parse(input),tools=enabledTools(tenant.config);
 if(args.action){const result=await executeTool(env,tenant,args.action.tool,args.action.args,args.action.confirm);return {mode:'tool',reply:'Operacion completada. Revisa el resultado.',tools,result};}
 const prices=tools.includes('getPrices')?await executeTool(env,tenant,'getPrices',{}):null;
 const id=crypto.randomUUID();
 if(!['openai','openrouter'].includes(env.AI_MODE??'mock')){
  const reply=tenant.config.assistant.name+': '+(prices?'Consulta los precios disponibles y prepara una reserva en el simulador.':'Consulta las capacidades habilitadas.');
  await recordMock(env,tenant,id,args.message,reply);
  return {mode:'mock',reply,tools,result:prices,estimatedCostUSD:0};
 }
 const message=await generate(env,tenant,id,[{role:'system',content:tenant.config.assistant.instructions+' Answer for this business only. Never claim to execute actions. Server data: '+JSON.stringify(prices).slice(0,12000)},{role:'user',content:args.message}],{allowTools:false,deadline:Date.now()+60000});
 if(!message.content)throw new HTTPException(502,{message:'Empty provider response'});
 const call=await env.DB.prepare('SELECT cost_micros FROM ai_calls WHERE tenant_id=? AND message_id=? ORDER BY created_at DESC LIMIT 1').bind(tenant.id,id).first<{cost_micros:number}>();
 return {mode:env.AI_MODE,reply:message.content.slice(0,6000),tools,estimatedCostUSD:(call?.cost_micros??0)/1e6};
}
