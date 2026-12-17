import type { TenantConfig } from '../src/config';
export type Overview={
 business:{id:string;name:string};config:TenantConfig;version:number;demo:boolean;
 principal:{id:string;role:'owner'|'member'|'viewer';kind:string};
 subscription:{plan:string;status:string;provider:string;periodEnd:number|null;cancelAtPeriodEnd:boolean};
 counts:{conversations:number;human:number;offerings:number;appointments:number};
 setup:{hours:boolean;whatsapp:{connected:boolean;configured:boolean;mode:string};ai:{mode:string;configured:boolean;ready:boolean;verified:boolean}};
};
export type Run=(action:()=>Promise<void>,success?:string)=>Promise<void>;
export type PageProps={overview:Overview;refresh:()=>Promise<void>;run:Run;busy:boolean};
export type Message={id:string;body:string;direction:string;status:string;sequence:number;created_at:number};
export type Conversation={id:string;name:string;mode:string;updated_at:number};
export type Offering={id:string;name:string;kind:string;price_cents:number;duration_minutes:number;active:number};
export type Day={weekday:number;start_minute:number;end_minute:number};
