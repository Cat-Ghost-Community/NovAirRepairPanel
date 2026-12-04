import {createPostgresDatabase,safePostgresInteger,type PostgresDatabase} from '../src/lib/db/postgres';
import {applyPostgresMigrations,inspectPostgresMigrationStatus,verifyPostgresMigrations,postgresSchemaEvidence} from '../src/lib/db/pg-migrations';
import {verifyPostgresLedgerEvidence} from '../src/lib/db/postgres-ledger-proof';
import {productionNamespace} from '../src/lib/db/pg-production-schema';
import {postgresRelation} from '../src/lib/db/postgres-auth';

/** Administrative deployment path. Never opens historical local storage or runs startup DDL. */
export async function postgresDeploymentOperation(action:string,args:string[],environment:NodeJS.ProcessEnv=process.env){
 const connectionString=environment.REPAID_PG_URL,schema=environment.REPAID_PG_SCHEMA;
 if(!connectionString||!schema||environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT!=null&&!['0','1'].includes(environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT))throw Error('Explicit PostgreSQL deployment configuration required');productionNamespace(schema);
 let db:PostgresDatabase|undefined;
 try{
  db=createPostgresDatabase({connectionString,allowLocalPlaintext:environment.REPAID_PG_ALLOW_LOCAL_PLAINTEXT==='1',caFile:environment.REPAID_PG_CA_FILE,statementTimeoutMs:300000});const connection=db,q=(name:string)=>postgresRelation(schema,name);
  const exists=async()=>(await connection.query('SELECT 1 FROM pg_namespace WHERE nspname=$1',[schema])).rows.length>0;
  if(action==='schema-status'){
   if(args.length||!await exists())throw Error('Existing PostgreSQL installation required for schema status');
   return await connection.transaction(()=>inspectPostgresMigrationStatus(connection,schema),{isolation:'repeatable read',readOnly:true});
  }
  if(action==='inspect'){
   if(args.some(arg=>!['--integrity','--require-existing'].includes(arg))||new Set(args).size!==args.length)throw Error('Invalid PostgreSQL inspection option');
   if(!await exists()){if(args.length)throw Error('Missing PostgreSQL schema cannot pass verification');return {exists:false,engine:'postgres',users:0,schema_sha256:null};}
   return await connection.transaction(async()=>{
    await verifyPostgresMigrations(connection,schema);const row=(await connection.query(`SELECT count(*)::text users,count(*) FILTER(WHERE role='owner' AND is_active=1)::text owners FROM ${q('users')}`)).rows[0];if(args.includes('--require-existing')&&BigInt(row.owners)<BigInt(1))throw Error('Initialized PostgreSQL owner required');
    let integrity:Record<string,unknown>={};if(args.includes('--integrity')){const invalid=(await connection.query(`SELECT count(*)::text n FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname=$1 AND NOT c.convalidated`,[schema])).rows[0],ledger=await verifyPostgresLedgerEvidence(connection,schema);if(BigInt(invalid.n)!==BigInt(0)||!ledger.valid)throw Error('PostgreSQL constraint or ledger evidence verification failed');integrity={integrity:'validated_constraints_and_ledger',unvalidated_constraints:0,ledger_valid:true};}
    return {exists:true,engine:'postgres',users:safePostgresInteger(row.users),active_owners:safePostgresInteger(row.owners),schema_sha256:(await postgresSchemaEvidence(connection,schema)).digest,...integrity};
   },{isolation:'repeatable read',readOnly:true});
  }
  if(action==='migrate'){
   if(args.length!==1||args[0]!=='--apply'||!await exists())throw Error('Explicit migration of an existing PostgreSQL installation required');
   // Schema changes stay atomic. Owner presence is checked before applying;
   // normal fresh initialization uses bootstrap instead of partial setup.
   const owners=(await connection.query(`SELECT id FROM ${q('users')} WHERE role='owner' AND is_active=1 LIMIT 1`)).rows;
   if(!owners.length)throw Error('Existing active owner required before update migration');
   const migration=await applyPostgresMigrations(connection,schema);
   return {migrated:true,engine:'postgres',schema_version:migration.version,applied_migrations:migration.applied,schema_sha256:(await postgresSchemaEvidence(connection,schema)).digest};
  }
  throw Error('Unsupported PostgreSQL deployment operation; use the dedicated verified native recovery workflow');
 }finally{await db?.close();}
}
