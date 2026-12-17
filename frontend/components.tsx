import type { ReactNode } from 'react';
import type { Message } from './types';

export function Icon({name,size=20}:{name:string;size?:number}) {
 const paths:Record<string,ReactNode>={
  home:<><path d="m3 10 9-7 9 7v10H3Z"/><path d="M9 20v-7h6v7"/></>,
  inbox:<><rect x="3" y="4" width="18" height="15" rx="3"/><path d="M3 13h5l2 3h4l2-3h5"/></>,
  bot:<><rect x="4" y="7" width="16" height="14" rx="4"/><path d="M12 3v4M8 12v2m8-2v2M9 17h6"/></>,
  grid:<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  calendar:<><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18m-13 5h3"/></>,
  link:<><path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 2 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0)"/></>,
  chart:<><path d="M4 3v18h17M9 17v-5m5 5V7m5 10V4"/></>,
  user:<><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
  play:<><path d="m9 5 11 7-11 7Z"/></>,
  check:<path d="m5 12 4 4L19 6"/>,
  arrow:<path d="M5 12h14m-5-5 5 5-5 5"/>,
  logout:<><path d="M9 4H4v16h5m0-8h12m-4-4 4 4-4 4"/></>,
  shield:<><path d="m12 3 8 4v6c0 5-8 9-8 9s-8-4-8-9V7Z"/><path d="m8 12 3 3 5-6"/></>,
  help:<><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01"/></>,
 };
 return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]??paths.grid}</svg>;
}
export function Brand(){return <a className="brand" href="#/"><span className="brand-mark"><Icon name="bot" size={23}/></span>gradia<span className="brand-dot">.</span></a>}
export function Badge({children,tone='neutral'}:{children:ReactNode;tone?:'good'|'warn'|'neutral'}){return <span className={'badge '+tone}><span className="dot"/>{children}</span>}
export function Empty({title,children,icon='inbox'}:{title:string;children?:ReactNode;icon?:string}){return <div className="empty"><span className="empty-icon"><Icon name={icon} size={28}/></span><h3>{title}</h3><p>{children}</p></div>}
export function Messages({messages,id}:{messages:Message[];id?:string}){return <div className="messages" id={id} role="log" aria-label="Historial de mensajes">{messages.filter(m=>m.direction!=='internal').map(m=><div className={'bubble '+(m.direction==='inbound'?'incoming':'outgoing')} key={m.id}><small>{m.direction==='inbound'?'Cliente':'Asistente / equipo'}</small><p>{m.body}</p><time>{new Date(m.created_at).toLocaleTimeString('es',{hour:'2-digit',minute:'2-digit'})}{m.direction==='outbound'?' · '+({sent:'Enviado',queued:'En cola',uncertain:'Por verificar',failed:'Fallido'}[m.status]??m.status):''}</time></div>)}</div>}
export function PageHeading({eyebrow,title,description,children}:{eyebrow:string;title:string;description:string;children?:ReactNode}){return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="muted">{description}</p></div>{children}</div>}
