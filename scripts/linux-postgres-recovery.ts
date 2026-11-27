import {createLinuxPostgresRecovery,checkLinuxPostgresRecovery,rehearseLinuxPostgresRecovery,scrubLinuxPostgresRepository,retainLinuxPostgresSnapshots,LinuxRecoveryError} from '../src/lib/db/postgres-linux-recovery';

async function main(){
 const [action,...args]=process.argv.slice(2);
 if(action==='retention'&&(args.length===0||args.length===1&&['--apply','--scheduled'].includes(args[0]))){
  console.log(JSON.stringify(await retainLinuxPostgresSnapshots(args.length===1,args[0]==='--scheduled')));return;
 }
 if(action==='--help'&&!args.length){console.log('Linux PostgreSQL recovery: create | check | scrub | rehearse [--snapshot <64hex>] | retention [--apply]\nRequires native pg_dump/pg_restore and an initialized encrypted Restic repository. See deploy/postgres-backup-policy.env.example for off-site and retention policy.\nA rehearsal retains its isolated database and private files. Retention defaults to a preview and requires an enabled policy to apply. Escrow the Restic password independently.');return;}
 if(!['create','check','scrub','rehearse'].includes(action)||args.length&&(action!=='rehearse'||args.length!==2||args[0]!=='--snapshot'))throw Error('Invalid recovery command');
 const result=action==='create'?await createLinuxPostgresRecovery():action==='check'?await checkLinuxPostgresRecovery():action==='scrub'?await scrubLinuxPostgresRepository():await rehearseLinuxPostgresRecovery(args[1]);
 console.log(JSON.stringify(result));
}
main().catch(error=>{const code=(error as {code?:unknown})?.code;console.error(JSON.stringify({event:'linux_postgres_recovery_failed',code:typeof code==='string'&&/^[A-Z0-9]{5}$/.test(code)?code:'CONFIGURATION_OR_TOOL',reason:error instanceof LinuxRecoveryError?error.message:'Recovery command failed; inspect private configuration and retained state',recovery_verified:false,production_activated:false,instruction:'An interrupted job may leave .lock; confirm no job is running before manually removing that lock. Never delete business data.'}));process.exitCode=1;});
