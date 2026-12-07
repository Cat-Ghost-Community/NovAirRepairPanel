import {setTimeout as sleep} from 'node:timers/promises';
import {postgresIntegration} from '../src/lib/db/pg-integration-config';
import {createPostgresDatabase} from '../src/lib/db/postgres';
import {verifyPostgresMigrations} from '../src/lib/db/pg-migrations';
import {verifyPostgresRuntimeRole,assertPostgresRuntimeActivation} from '../src/lib/db/pg-runtime-activation';
import {PostgresSms} from '../src/lib/db/pg-sms';
import {PostgresTracking} from '../src/lib/db/pg-tracking';
import {dispatchPostgresWebPush} from '../src/lib/db/pg-notification-push';
import {externalWebPushEnabled} from '../src/lib/network-policy';

async function main(){
 const config=postgresIntegration(),{schema}=config;
 const database=createPostgresDatabase({...config,maxConnections:4});
 const done=new AbortController();
 for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>done.abort());
 try{
  await verifyPostgresMigrations(database,schema);
  if(!config.integrationOnly)await verifyPostgresRuntimeRole(database,schema);
  const sms=new PostgresSms(database,schema),tracking=new PostgresTracking(database,schema);
  let cleanedAt=0;
  while(!done.signal.aborted){
   if(!config.integrationOnly)await assertPostgresRuntimeActivation(database,schema);
   const work:Promise<unknown>[]=[sms.worker()];
   if(externalWebPushEnabled())work.push(dispatchPostgresWebPush(database,schema));
   if(Date.now()-cleanedAt>=60000){cleanedAt=Date.now();work.push(tracking.cleanup());}
   for(const result of await Promise.allSettled(work)){
    if(result.status==='rejected')console.error(JSON.stringify({event:'delivery_worker_operation_failed',code:failureCode(result.reason)}));
   }
   if(!done.signal.aborted)await sleep(5000,undefined,{signal:done.signal}).catch(error=>{if(!done.signal.aborted)throw error;});
  }
 }finally{await database.close();}
}

function failureCode(error:unknown){
 const code=(error as {code?:string})?.code;
 return code&&/^[A-Z0-9]{5}$/.test(code)?code:'WORKER_FAILURE';
}
main().catch(error=>{
 console.error(JSON.stringify({event:'delivery_worker_failed',code:failureCode(error)}));
 process.exitCode=1;
});
