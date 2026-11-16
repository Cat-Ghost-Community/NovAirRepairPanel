export async function register(){
 if(process.env.NEXT_RUNTIME!=='nodejs'||process.env.NEXT_PHASE==='phase-production-build')return;
 const state=globalThis as typeof globalThis&{smsWorker?:ReturnType<typeof setInterval>};if(state.smsWorker)return;
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{const {postgresIntegration}=await import('./lib/db/pg-integration-config');if(postgresIntegration())return;const {getDb}=await import('./lib/db/schema'),{runSmsWorker}=await import('./lib/sms-delivery');await runSmsWorker(getDb());}catch{console.error(JSON.stringify({event:'sms_worker_failed'}));}finally{running=false;}};
 state.smsWorker=setInterval(()=>{void tick();},15000);state.smsWorker.unref();
}
