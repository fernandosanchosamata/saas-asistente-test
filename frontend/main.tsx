import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, ApiError } from './api';
import { Auth, Landing } from './auth';
import { Badge, Brand, Icon } from './components';
import { Dashboard } from './dashboard';
import { Assistant, Catalog, Schedule } from './settings';
import { Inbox, Simulator } from './conversations';
import { Account, Integrations, Usage } from './account';
import { Business, Capabilities } from './business';
import { Consents } from './consents';
import { Access } from './access';
import { Operations, Quotes } from './operations';
import { Guide } from './guide';
import type { Overview, Run } from './types';
import './styles.css';

const nav=[{"path":"dashboard","label":"Resumen","icon":"home"},{"path":"inbox","label":"Bandeja","icon":"inbox"},{"path":"simulator","label":"Simulador","icon":"play"},{"path":"business","label":"Datos de empresa","icon":"home"},{"path":"assistant","label":"Asistente","icon":"bot"},{"path":"capabilities","label":"Capacidades","icon":"shield"},{"path":"catalog","label":"Servicios y productos","icon":"grid"},{"path":"schedule","label":"Agenda y horarios","icon":"calendar"},{"path":"quotes","label":"Cotizaciones","icon":"grid"},{"path":"consents","label":"Consentimientos","icon":"shield"},{"path":"integrations","label":"Integraciones","icon":"link"},{"path":"usage","label":"Consumo y plan","icon":"chart"},{"path":"operations","label":"Operación y datos","icon":"chart"},{"path":"account","label":"Cuenta y equipo","icon":"user"}];
function path(){return location.hash.replace(/^#\//,'').split('?')[0]||'';}
function App(){
 const demo=document.getElementById('root')?.dataset.demo==='true';
 const [route,setRoute]=useState(path),[overview,setOverview]=useState<Overview|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[notice,setNotice]=useState<{text:string;error:boolean}|null>(null),[welcome,setWelcome]=useState(''),[menu,setMenu]=useState(false);
 const sessionGeneration=useRef(0),mutating=useRef(false),pending=useRef(0);
 const refresh=useCallback(async()=>{const generation=sessionGeneration.current;const data=await api<Overview>('/api/overview');if(generation===sessionGeneration.current)setOverview(data);},[]);
 const reset=useCallback(()=>{sessionGeneration.current++;setOverview(null);setWelcome('');location.hash='/login';},[]);
 const run:Run=useCallback(async(action,success)=>{pending.current++;setBusy(true);setNotice(null);try{await action();if(success)setNotice({text:success,error:false});}catch(e){setNotice({text:e instanceof Error?e.message:'No se pudo completar la operación.',error:true});}finally{pending.current--;setBusy(pending.current>0);}},[]);
 // Serialize user writes; page reads can finish independently without blocking navigation.
 const guardedRun:Run=useCallback(async(action,success)=>{if(mutating.current)return;mutating.current=true;try{await run(action,success);}finally{mutating.current=false;}},[run]);
 useEffect(()=>{const change=()=>{setRoute(path());setMenu(false);setNotice(null);window.scrollTo(0,0);};window.addEventListener('hashchange',change);window.addEventListener('session-expired',reset);void refresh().catch(e=>{if(!(e instanceof ApiError&&e.status===401))setNotice({text:e.message,error:true});}).finally(()=>setLoading(false));return()=>{window.removeEventListener('hashchange',change);window.removeEventListener('session-expired',reset);};},[refresh,reset]);
 useEffect(()=>{document.title=(nav.find(n=>n.path===route)?.label??'Tu asistente de negocio')+' · Gradia';},[route]);
 const onLogin=async(created?:string)=>{await refresh();setWelcome(created??'');location.hash='/dashboard';};
 const props=overview?{overview,refresh,run,busy}:null;
 let content;
 if(loading)content=<div className="boot"><Brand/><p>Preparando tu espacio…</p></div>;
 else if(['recover','reset','activate','mailbox'].includes(route)){content=<Access route={route} demo={demo} run={guardedRun} busy={busy} onReset={reset}/>;}
 else if(!overview){content=route==='signup'||route==='login'?<Auth key={route} signup={route==='signup'} demo={demo} busy={busy} run={guardedRun} onLogin={onLogin}/>:route==='guide'?<div className="public-guide"><Brand/><Guide/><a href="#/signup" className="button">Crear mi negocio</a></div>:<Landing demo={demo}/>;}
 else if(props){
  const page=route==='business'?<Business {...props}/>:route==='capabilities'?<Capabilities {...props}/>:route==='consents'?<Consents {...props}/>:route==='operations'?<Operations {...props} onErased={reset}/>:route==='quotes'?<Quotes {...props}/>:route==='inbox'?<Inbox {...props}/>:route==='simulator'?<Simulator {...props}/>:route==='assistant'?<Assistant {...props}/>:route==='catalog'?<Catalog {...props}/>:route==='schedule'?<Schedule {...props}/>:route==='integrations'?<Integrations {...props}/>:route==='usage'?<Usage {...props}/>:route==='account'?<Account {...props} onLogout={reset}/>:route==='guide'?<Guide/>:<Dashboard overview={overview}/>;
  content=<div className="app-shell"><aside className={'sidebar '+(menu?'open':'')}><Brand/><div className="workspace-name"><span className="avatar">{overview.business.name.slice(0,1)}</span><div><strong>{overview.business.name}</strong><small>Mi espacio de trabajo</small></div></div><p className="nav-caption">MI NEGOCIO</p><nav aria-label="Navegación principal">{nav.map(n=><a href={'#/'+n.path} className={(route===n.path||n.path==='dashboard'&&!nav.some(i=>i.path===route))?'active':''} aria-current={route===n.path?'page':undefined} key={n.path}><Icon name={n.icon}/><span>{n.label}</span>{n.path==='inbox'&&overview.counts.human>0&&<span className="nav-count">{overview.counts.human}</span>}</a>)}</nav><div className="sidebar-bottom"><a href="#/guide"><Icon name="help"/>Guía del producto</a><a className="sidebar-profile" href="#/account"><span className="avatar small-avatar"><Icon name="user" size={17}/></span><div><strong>{overview.principal.role==='owner'?'Propietario':'Mi cuenta'}</strong><small>Gestionar mi espacio</small></div></a></div></aside><div className="app-main"><header className="topbar"><button className="menu-button secondary compact" aria-label="Abrir menú" aria-expanded={menu} onClick={()=>setMenu(!menu)}>☰</button><div className="breadcrumb">Mi negocio <span>/</span> <strong>{nav.find(n=>n.path===route)?.label??(route==='guide'?'Guía del producto':'Resumen')}</strong></div><div className="top-actions"><Badge tone={overview.setup.ai.mode==='mock'?'good':'warn'}>{overview.setup.ai.mode==='mock'?'Modo de prueba':'IA real'}</Badge><button aria-label="Cerrar sesión" className="logout-button" disabled={busy} onClick={()=>void guardedRun(async()=>{await api('/auth/logout','POST',{});reset();})}><Icon name="logout" size={17}/><span>Cerrar sesión</span></button></div></header><main className="content" id="identity">{welcome&&<div className="notice welcome"><Icon name="check"/><div><strong>Tu negocio ya tiene su propio espacio.</strong><p>Tu ID es <code>{welcome}</code>. Ya puedes configurar y probar tu asistente.</p></div><button className="link-button" aria-label="Cerrar bienvenida" onClick={()=>setWelcome('')}>×</button></div>}{overview.subscription.status==='suspended'&&<div className="notice"><strong>Tu suscripción está suspendida.</strong><p>Revisa tu plan para recuperar el acceso. Puedes consultar tu cuenta y exportar tus datos.</p><a href="#/usage">Ver plan →</a></div>}{page}</main><footer className="app-footer"><span>Tu negocio, conectado.</span><span>Gradia · {overview.demo?'Entorno local':'Espacio privado'}</span></footer></div></div>;
 }
 return <>{content}{notice&&<div className={'toast '+(notice.error?'error':'success')} role={notice.error?'alert':'status'}><span>{notice.text}</span><button className="link-button" aria-label="Cerrar aviso" onClick={()=>setNotice(null)}>×</button></div>}{busy&&<div className="busy-indicator" role="status">Procesando…</div>}</>;
}
createRoot(document.getElementById('root')!).render(<App/>);
