export class ApiError extends Error {
 constructor(public status:number, message:string) { super(message); }
}
export async function api<T>(path:string, method='GET', body?:unknown,headers:Record<string,string>={}):Promise<T> {
 const response=await fetch(path,{method,credentials:'same-origin',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await response.json().catch(()=>({error:'No se pudo leer la respuesta del servidor.'}));
 if(!response.ok) {
  if(response.status===401&&path.startsWith('/api/')&&path!=='/api/overview'&&!path.startsWith('/api/admin/')&&path!=='/api/password') window.dispatchEvent(new Event('session-expired'));
  const friendly:Record<string,string>={401:'Revisa tus credenciales o vuelve a iniciar sesión.',402:'El presupuesto de IA está agotado. Revisa Consumo e integraciones.',403:'Tu rol o el estado de la suscripción no permite esta acción.',429:'Hay demasiadas solicitudes. Espera un minuto e inténtalo nuevamente.'};
  const error=(data as {error?:string})?.error;
  throw new ApiError(response.status, friendly[response.status]??(error==='Invalid request'?'Revisa los campos del formulario.':error??'No se pudo completar la operación.'));
 }
 return data as T;
}
