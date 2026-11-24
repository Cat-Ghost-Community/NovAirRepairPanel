import {createPostgresDatabase,type PostgresDatabase} from './postgres';
import {postgresIntegration} from './pg-integration-config';
import {verifyPostgresMigrations} from './pg-migrations';
import {assertPostgresRuntimeActivation,verifyPostgresRuntimeRole} from './pg-runtime-activation';
const state=globalThis as typeof globalThis&{repaidPgApp?:{identity:string;database:PostgresDatabase;schema:string;ready?:Promise<unknown>};repaidPgSignals?:boolean};
/** One bounded pool per application process. No schema creation or fallback. */
export function applicationPostgres(){
 const selected=postgresIntegration();if(!selected)throw Error('Explicit PostgreSQL runtime required');
 const identity=JSON.stringify(selected);
 if(state.repaidPgApp&&state.repaidPgApp.identity!==identity)throw Error('PostgreSQL application configuration changed; restart required');
 if(!state.repaidPgApp)state.repaidPgApp={identity,schema:selected.schema,database:createPostgresDatabase({connectionString:selected.connectionString,allowLocalPlaintext:selected.allowLocalPlaintext,caFile:selected.caFile,maxConnections:10,onError:event=>console.error(JSON.stringify(event))})};
 if(!state.repaidPgSignals){state.repaidPgSignals=true;for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{void closeApplicationPostgres().catch(()=>console.error('{"component":"postgres","code":"POOL_CLOSE"}'));});}
 return state.repaidPgApp;
}
export async function closeApplicationPostgres(){await state.repaidPgApp?.database.close();}
export async function readyApplicationPostgres(){
 const application=applicationPostgres(),selected=postgresIntegration()!,ready=application.ready??=(async()=>{await verifyPostgresMigrations(application.database,application.schema);if(!selected.integrationOnly)await verifyPostgresRuntimeRole(application.database,application.schema);})();
 try{await ready;}
 catch(error){if(application.ready===ready)application.ready=undefined;throw error;}
 if(!selected.integrationOnly)await assertPostgresRuntimeActivation(application.database,application.schema);
 return application;
}
