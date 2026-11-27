export function registerNodeWorkers(){
 if(process.env.REPAID_EXTERNAL_SMS_WORKER==='1')return;
 const state=globalThis as typeof globalThis&{smsWorker?:ReturnType<typeof setInterval>};if(state.smsWorker)return;
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{const {readyApplicationPostgres}=await import('./lib/db/pg-application'),{PostgresSms}=await import('./lib/db/pg-sms'),{PostgresTracking}=await import('./lib/db/pg-tracking'),{dispatchPostgresWebPush}=await import('./lib/db/pg-notification-push'),app=await readyApplicationPostgres();const results=await Promise.allSettled([new PostgresTracking(app.database,app.schema).cleanup(),new PostgresSms(app.database,app.schema).worker(),dispatchPostgresWebPush(app.database,app.schema)]);if(results.some(result=>result.status==='rejected'))throw Error('Delivery worker failure');}catch{console.error(JSON.stringify({event:'delivery_worker_failed'}));}finally{running=false;}};
 state.smsWorker=setInterval(()=>{void tick();},15000);state.smsWorker.unref();
}
