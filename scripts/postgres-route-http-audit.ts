import {inventoryPostgresRoutes} from './audit-postgres-routes';

function fixtureRoute(route:string){
 return route.replace(/\[([^\]]+)\]/g,(_,name:string)=>/token/i.test(name)?'0'.repeat(64):'922337');
}

/** Exercise each declared method on the isolated acceptance instance. The
 * feature scenarios separately assert successful writes with real fixtures. */
export async function auditPostgresHttpRoutes(origin:string,owner:string){
 const {handlers,pages}=inventoryPostgresRoutes();
 const sessions={anonymous:'',forged:'repaid_session='+'0'.repeat(48),owner};
 const probes:{kind:'api'|'page';route:string;method:string;session:keyof typeof sessions;expected:string;status:number|null}[]=[];
 const failures:string[]=[];
 async function probe(kind: 'api'|'page',route:string,method:string,session:keyof typeof sessions,expected:string,accept:(status:number)=>boolean){
  const write=!['GET','HEAD','OPTIONS'].includes(method),cookie=sessions[session];
  const headers={Origin:origin,...(cookie?{Cookie:cookie}:{}),...(write?{'Content-Type':'application/json'}:{})};
  let status:number|null=null;
  try{
   const response=await fetch(origin+fixtureRoute(route),{method,headers,body:write?'{}':undefined,redirect:'manual',signal:AbortSignal.timeout(30_000)});
   status=response.status;
   if(response.headers.get('content-type')?.includes('text/event-stream')){
    await response.body?.cancel();
   }else if(kind==='page'){
    const html=await response.text();
    if(/(?:data-dgst="|\$RX\("B:[^"]+",")\d+"/.test(html))failures.push(`${method} ${route}: server rendering failed after sending headers`);
   }else{
    await response.arrayBuffer();
   }
  }catch{
   failures.push(`${method} ${route} (${session}): response unavailable`);
  }
  probes.push({kind,route,method,session,expected,status});
  if(status!==null&&!accept(status))failures.push(`${method} ${route} (${session}): expected ${expected}, received ${status}`);
 }
 for(const {route,method} of handlers){
  const publicApi=/^\/api\/(auth|track|health)(\/|$)/.test(route);
  if(publicApi){
   await probe('api',route,method,'anonymous','handled response',status=>status<500&&status!==405);
  }else{
   await probe('api',route,method,'anonymous','401',status=>status===401);
   await probe('api',route,method,'forged','401',status=>status===401);
  }
  if(!publicApi&&method==='GET')await probe('api',route,method,'owner','success or domain response',status=>status<500&&![401,405].includes(status));
 }
 for(const {route} of pages)await probe('page',route,'GET','owner','success, redirect or missing fixture',status=>status<400||status===404);
 return {handlers:handlers.length,pages:pages.length,probes,failures};
}

export function trackPostgresHttpScenarios(){
 const {handlers}=inventoryPostgresRoutes();
 const entries=handlers.map(({route,method})=>({
  route,method,parts:route.split('/'),statuses:new Set<number>(),
 })).sort((a,b)=>a.parts.filter(part=>part.startsWith('[')).length-b.parts.filter(part=>part.startsWith('[')).length);
 return {
  record(path:string,method:string,status:number){
   const segments=path.split('?')[0].split('/');
   entries.find(entry=>entry.method===method&&entry.parts.length===segments.length&&entry.parts.every((part,i)=>part.startsWith('[')||part===segments[i]))?.statuses.add(status);
  },
  results(){
   return entries.map(({route,method,statuses})=>({route,method,statuses:[...statuses].sort((a,b)=>a-b)}));
  },
 };
}
