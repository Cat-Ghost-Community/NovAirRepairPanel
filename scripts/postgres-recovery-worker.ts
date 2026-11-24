import fs from 'node:fs';
import path from 'node:path';
import {createPostgresDatabase} from '../src/lib/db/postgres';
import {productionNamespace} from '../src/lib/db/pg-production-schema';
import {verifyPostgresMigrations} from '../src/lib/db/pg-migrations';
import {runNextPostgresRecoveryJob,reviewInterruptedPostgresRecoveryJob} from '../src/lib/db/pg-recovery-jobs';

async function main(){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--help'){console.log('Linux recovery queue worker: --once | --resolve ID --reason REFERENCE --confirm-worker-stopped yes\nRequires the existing private Linux recovery configuration plus REPAID_PG_RECOVERY_QUEUE_URL, pointing to the same source database with queue/audit write permissions. Repository passwords remain private worker files.\nRun --once from the provided systemd timer. A killed or uncertain job is never automatically repeated. Before --resolve, stop the worker and verify no recovery process remains; review any .lock using the existing recovery procedure. Resolution records operator review, never backup success. Restore jobs create isolated databases only; production is never activated.');return;}
 const resolve=args.length===6&&args[0]==='--resolve'&&args[2]==='--reason'&&args[4]==='--confirm-worker-stopped'&&args[5]==='yes';
 if(!(args.length===1&&args[0]==='--once')&&!resolve)throw Error('Invalid recovery worker command; use --help');
 if(process.platform!=='linux')throw Error('Recovery worker requires the Linux server');
 const source=new URL(process.env.REPAID_PG_URL??''),queue=new URL(process.env.REPAID_PG_RECOVERY_QUEUE_URL??''),schema=process.env.REPAID_PG_SCHEMA??'repaid';productionNamespace(schema);
 if(!['postgres:','postgresql:'].includes(queue.protocol)||queue.search||source.hostname!==queue.hostname||(source.port||'5432')!==(queue.port||'5432')||source.pathname!==queue.pathname)throw Error('Queue worker must use the exact configured source database');
 const db=createPostgresDatabase({connectionString:queue.toString(),allowLocalPlaintext:process.env.REPAID_PG_ALLOW_LOCAL_PLAINTEXT==='1',caFile:process.env.REPAID_PG_CA_FILE});
 try{
  await verifyPostgresMigrations(db,schema);
  if(resolve){const root=process.env.REPAID_PG_RECOVERY_STATE;if(!root||!path.isAbsolute(root)||fs.existsSync(path.join(root,'.lock')))throw Error('Recovery state or lock still requires operator review');const id=Number(args[1]);if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid recovery job identity');console.log(JSON.stringify(await reviewInterruptedPostgresRecoveryJob(db,schema,id,args[3])));}
  else console.log(JSON.stringify(await runNextPostgresRecoveryJob(db,schema)));
 }finally{await db.close();}
}
main().catch(error=>{const code=(error as {code?:unknown})?.code;console.error(JSON.stringify({event:'postgres_recovery_worker_failed',code:typeof code==='string'&&/^[A-Z0-9]{5}$/.test(code)?code:'WORKER_FAILURE',reason:'Inspect private worker configuration, recovery state and job history; uncertain work is never automatically repeated',production_activated:false}));process.exitCode=1;});
