export function registerNodeWorkers(){
 const state=globalThis as typeof globalThis&{smsWorker?:ReturnType<typeof setInterval>};if(state.smsWorker)return;
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{const {readyApplicationPostgres}=await import('./lib/db/pg-application'),{PostgresSms}=await import('./lib/db/pg-sms'),{PostgresTracking}=await import('./lib/db/pg-tracking'),app=await readyApplicationPostgres();await new PostgresTracking(app.database,app.schema).cleanup();await new PostgresSms(app.database,app.schema).worker();}catch{console.error(JSON.stringify({event:'sms_worker_failed'}));}finally{running=false;}};
 state.smsWorker=setInterval(()=>{void tick();},15000);state.smsWorker.unref();
}
