import {spawnSync} from 'node:child_process';
import {parseEnv} from 'node:util';
﻿import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import {createPostgresDatabase,type PostgresDatabase} from '../../src/lib/db/postgres';
import {bootstrapPostgresOwner} from '../../src/lib/db/pg-bootstrap';
import {authenticatePostgres} from '../../src/lib/db/pg-app-auth';
import {PostgresCustomersRepository} from '../../src/lib/db/pg-customers';
import {PostgresRecoveryJobs} from '../../src/lib/db/pg-recovery-jobs';
import {verifyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {verifyPostgresRuntimeRole,assertPostgresRuntimeActivation} from '../../src/lib/db/pg-runtime-activation';
import {postgresReadiness} from '../../src/lib/db/pg-database-health';
import {readyApplicationPostgres,closeApplicationPostgres} from '../../src/lib/db/pg-application';
import {verifyPostgresFreshTarget,postgresSourceConnectionFenceStatements} from '../../src/lib/db/pg-promotion';
import {randomBytes} from 'node:crypto';
type Role={name:string;password:string};type Plan={format:1;id:string;database:string;cluster:string;restore_cluster:string;roles:Record<'migrator'|'web'|'backup'|'queue'|'restore',Role>;port:number;restore_port:number;data:string;backups:string;origin:string;major:number;encryption_key:string;restic_password:string};
const require=createRequire(path.resolve('package.json')),state=require('./deploy/wizard/postgres-state.cjs') as {create:(input:Record<string,unknown>)=>Plan;marker:(p:Plan)=>string;roleStatements:(p:Plan,restore?:boolean)=>string[];databaseCheck:(p:Plan)=>string;databaseCreate:(p:Plan)=>string;databaseMarker:(p:Plan)=>string;databaseScript:(p:Plan)=>string;environments:(p:Plan)=>Record<string,string[]>;grants:(p:Plan,target?:string)=>string[];summary:(p:Plan)=>Record<string,unknown>};
const url=process.env.REPAID_PG_TEST_URL??'',testName=process.env.REPAID_PG_TEST_DATABASE??'';if(!/^repaid_test_[a-f0-9]{24}$/.test(testName)||new URL(url).pathname!=='/'+testName)throw Error('Disposable installation-role runner required');
const rootUrl=new URL(url);rootUrl.pathname='/postgres';const admin=createPostgresDatabase({connectionString:rootUrl.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000}),plan=state.create({port:55433,restore_port:55434,data:'/var/lib/repaid',backups:'/var/backups/repaid',origin:'https://installation.invalid'}),pools:PostgresDatabase[]=[];let created=false,rolesCreated=false,migration:PostgresDatabase,web:PostgresDatabase,backup:PostgresDatabase,queue:PostgresDatabase,token='';
function connection(role:keyof Plan['roles']){const target=new URL(url);target.pathname='/'+plan.database;target.username=plan.roles[role].name;target.password=plan.roles[role].password;const db=createPostgresDatabase({connectionString:target.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000});pools.push(db);return db;}
async function safeStatements(db:PostgresDatabase,statements:string[]){try{await db.transaction(async()=>{if(db===admin)await db.query("SELECT set_config('log_statement','none',true),set_config('log_min_error_statement','panic',true),set_config('log_parameter_max_length_on_error','0',true)");for(const sql of statements)await db.query(sql);});}catch(error){throw Error('Owned installation SQL rejected: '+String((error as {code?:string}).code??'UNKNOWN'));}}
before(async()=>{
 assert(/^repaid_live_[a-f0-9]{24}$/.test(plan.database));await safeStatements(admin,state.roleStatements(plan));rolesCreated=true;await admin.query(state.databaseCheck(plan));const psql=process.env.REPAID_PG_PSQL_BIN??(process.env.REPAID_PG_DUMP_BIN?path.join(path.dirname(process.env.REPAID_PG_DUMP_BIN),process.platform==='win32'?'psql.exe':'psql'):'psql'),provisioned=spawnSync(psql,['-X','-w','-q','-v','ON_ERROR_STOP=1'],{input:state.databaseScript(plan),encoding:'utf8',windowsHide:true,timeout:90000,env:{...process.env,PGHOST:rootUrl.hostname,PGPORT:rootUrl.port||'5432',PGUSER:decodeURIComponent(rootUrl.username),PGPASSWORD:decodeURIComponent(rootUrl.password),PGDATABASE:'postgres',PGSSLMODE:'disable'}});assert.equal(provisioned.status,0,'Owned native psql database provisioning failed');created=true;migration=connection('migrator');await bootstrapPostgresOwner(migration,'repaid',{email:'owned@installation.invalid',password:'Actual first owner installation password',name:'Installation owner'});await safeStatements(migration,state.grants(plan));web=connection('web');backup=connection('backup');queue=connection('queue');token=await authenticatePostgres(web,'repaid','owned@installation.invalid','Actual first owner installation password');
});
after(async()=>{try{for(const db of pools)await db.close();if(created){const owned=(await admin.query('SELECT shobj_description(oid,\'pg_database\') marker FROM pg_database WHERE datname=$1',[plan.database])).rows[0];assert.equal(owned?.marker,state.marker(plan));await admin.query('DROP DATABASE "'+plan.database+'" WITH (FORCE)');}if(rolesCreated)for(const name of ['migrator','web','backup','queue'] as const){assert(/^repaid_(migrator|web|backup|queue)_[a-f0-9]{24}$/.test(plan.roles[name].name));await admin.query('DROP ROLE "'+plan.roles[name].name+'"');}}finally{await admin.close();}});
it('runs genuine application login and durable customer creation with a non-owner web role and replays without extra records',async()=>{
 const repository=new PostgresCustomersRepository(web,'repaid'),body={last_name:'Actual least-privilege installation customer'},created=await repository.create(token,1,body,'installation-owned-customer');assert.deepEqual(await repository.create(token,1,body,'installation-owned-customer'),created);assert.equal((await web.query('SELECT current_user name')).rows[0].name,plan.roles.web.name);assert.equal((await web.query('SELECT count(*) n FROM repaid.customers')).rows[0].n,'1');await verifyPostgresMigrations(web,'repaid');
});
it('keeps migration ownership, queue execution and backup read privileges out of the web role',async()=>{
 const privilege=(code:string)=>(error:unknown)=>(error as {code?:string}).code===code;
 await assert.rejects(()=>web.query('ALTER TABLE repaid.customers ADD COLUMN forged text'),privilege('42501'));await assert.rejects(()=>web.query('UPDATE repaid._repaid_migrations SET name=name'),privilege('42501'));await assert.rejects(()=>web.query('UPDATE repaid.audit_logs SET action=action'),privilege('42501'));await assert.rejects(()=>web.query('UPDATE repaid.pg_recovery_jobs SET state=state'),privilege('42501'));await assert.rejects(()=>backup.query("INSERT INTO repaid.customers(last_name) VALUES('Forbidden backup write')"),privilege('42501'));await assert.rejects(()=>queue.query('UPDATE repaid.users SET name=name'),privilege('42501'));assert.equal((await backup.query('SELECT count(*) n FROM repaid.customers')).rows[0].n,'1');await verifyPostgresMigrations(backup,'repaid');
});
it('queues a real recovery request using the web role while retaining a separate worker identity',async()=>{
 const result=await new PostgresRecoveryJobs(web,'repaid').request(token,{action:'create'},'installation-recovery-job');assert.equal(result.state,'queued');assert.equal((await queue.query('SELECT count(*) n FROM repaid.pg_recovery_jobs')).rows[0].n,'1');
});
it('activates the real production application only as its non-owner web role with current-database deployment provenance',async()=>{
 const values=Object.fromEntries(state.environments(plan)['repaid.env'].map(line=>{const n=line.indexOf('=');return [line.slice(0,n),line.slice(n+1)];}));
 const selected=new URL(url);selected.pathname='/'+plan.database;selected.username=plan.roles.web.name;selected.password=plan.roles.web.password;values.REPAID_PG_URL=selected.toString();values.REPAID_PG_INTEGRATION='0';
 const prior=new Map(Object.keys(values).map(key=>[key,process.env[key]]));
 try{
  Object.assign(process.env,values);assert.deepEqual(await verifyPostgresRuntimeRole(web,'repaid'),{verified:true});assert.deepEqual(await assertPostgresRuntimeActivation(web,'repaid'),{active:true});
  const app=await readyApplicationPostgres();assert.equal(app.schema,'repaid');assert.equal((await app.database.query('SELECT current_user actor')).rows[0].actor,plan.roles.web.name);assert.equal((await postgresReadiness(app.database,'repaid')).ready,true);
  await authenticatePostgres(app.database,'repaid','owned@installation.invalid','Actual first owner installation password');
  await assert.rejects(()=>verifyPostgresRuntimeRole(migration,'repaid'),/dedicated non-owner/);await assert.rejects(()=>verifyPostgresRuntimeRole(backup,'repaid'),/dedicated non-owner/);
  await admin.query('GRANT "'+plan.roles.migrator.name+'" TO "'+plan.roles.web.name+'" WITH INHERIT FALSE');
  try{await assert.rejects(()=>verifyPostgresRuntimeRole(web,'repaid'),/dedicated non-owner/);}finally{await admin.query('REVOKE "'+plan.roles.migrator.name+'" FROM "'+plan.roles.web.name+'"');}
  await assert.rejects(()=>web.query("INSERT INTO repaid.pg_deployment_states(mode,reason) VALUES('active','Forged web activation')"),error=>(error as {code?:string}).code==='42501');
 }finally{await closeApplicationPostgres();for(const [key,value]of prior)if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
it('bootstraps a genuinely empty replacement in a separate database while preserving the original owner, source records and sessions',async()=>{
 const generation=randomBytes(12).toString('hex'),fresh='repaid_live_'+generation,target=new URL(url);target.pathname='/'+fresh;target.username=plan.roles.migrator.name;target.password=plan.roles.migrator.password;let made=false,replacement:PostgresDatabase|undefined;
 const original=(await migration.query('SELECT row_to_json(c)::text evidence FROM repaid.customers c ORDER BY id')).rows;
 try{
  await admin.query('CREATE DATABASE "'+fresh+'" OWNER "'+plan.roles.migrator.name+'" TEMPLATE template0');made=true;await admin.query('COMMENT ON DATABASE "'+fresh+'" IS \''+state.marker(plan)+':fresh:'+generation+'\'');replacement=createPostgresDatabase({connectionString:target.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000});
  await bootstrapPostgresOwner(replacement,'repaid',{email:'replacement@fixture.invalid',password:'Actual new replacement owner password',name:'Replacement owner'});await verifyPostgresFreshTarget(replacement,{database:fresh,schema:'repaid'},plan.roles.migrator.name);
  for(const sql of state.grants(plan,fresh))await replacement.query(sql);
  const replacementToken=await authenticatePostgres(replacement,'repaid','replacement@fixture.invalid','Actual new replacement owner password');assert(replacementToken);await assert.rejects(()=>verifyPostgresFreshTarget(replacement!,{database:fresh,schema:'repaid'},plan.roles.migrator.name),/business records or sessions/);
  await assert.rejects(()=>authenticatePostgres(replacement!,'repaid','owned@installation.invalid','Actual first owner installation password'));await authenticatePostgres(web,'repaid','owned@installation.invalid','Actual first owner installation password');assert.deepEqual((await migration.query('SELECT row_to_json(c)::text evidence FROM repaid.customers c ORDER BY id')).rows,original);
 }finally{await replacement?.close();if(made){assert.equal((await admin.query("SELECT shobj_description(oid,'pg_database') marker FROM pg_database WHERE datname=$1",[fresh])).rows[0].marker,state.marker(plan)+':fresh:'+generation);await admin.query('DROP DATABASE "'+fresh+'" WITH (FORCE)');}}
});
it('replays only owned provisioning identities without rotating passwords and rejects altered private plans',async()=>{
 await safeStatements(admin,state.roleStatements(plan));await admin.query(state.databaseCheck(plan));const changed:Plan={...plan,roles:{...plan.roles,web:{...plan.roles.web,password:'a'.repeat(64)}}};await assert.rejects(()=>safeStatements(admin,state.roleStatements(changed)),/Owned installation SQL rejected/);await authenticatePostgres(web,'repaid','owned@installation.invalid','Actual first owner installation password');const summary=JSON.stringify(state.summary(plan));for(const role of Object.values(plan.roles))assert(!summary.includes(role.password));assert(!summary.includes(plan.encryption_key)&&!summary.includes(plan.restic_password));const roles=(await admin.query('SELECT rolname,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[])',[Object.values(plan.roles).map(role=>role.name)])).rows;assert.equal(roles.length,4);assert(roles.every(role=>!role.rolsuper&&!role.rolcreaterole&&!role.rolcreatedb&&!role.rolreplication&&!role.rolbypassrls));
});

it('separates web, migrator, readonly backup and recovery credentials in the actual installer environments',()=>{
 const files=state.environments(plan),app=parseEnv(files['repaid.env'].join('\n')),migration=parseEnv(files['postgres-migration.env'].join('\n')),backup=parseEnv(files['postgres-backup.env'].join('\n')),restored=parseEnv(files['postgres-restore.env'].join('\n'));assert.equal(app.REPAID_DATABASE_ENGINE,'postgres');assert(app.REPAID_PG_URL&&migration.REPAID_PG_URL&&backup.REPAID_PG_URL&&restored.REPAID_PG_RESTORE_ADMIN_URL);assert.equal(new URL(app.REPAID_PG_URL).username,plan.roles.web.name);assert.equal(new URL(migration.REPAID_PG_URL).username,plan.roles.migrator.name);assert.equal(new URL(backup.REPAID_PG_URL).username,plan.roles.backup.name);assert.equal(new URL(restored.REPAID_PG_RESTORE_ADMIN_URL).port,String(plan.restore_port));assert.equal(app.REPAID_ENCRYPTION_KEY,plan.encryption_key);for(const key of ['migrator','backup','queue','restore'] as const)assert(!files['repaid.env'].join('\n').includes(plan.roles[key].password));assert(!files['repaid.env'].join('\n').includes(plan.restic_password));
});

it('fences the retained source against every new connection and restores only its original scoped access before publication',async()=>{
 const roles={migrator:plan.roles.migrator.name,web:plan.roles.web.name,queue:plan.roles.queue.name},original=(await migration.query('SELECT row_to_json(c)::text evidence FROM repaid.customers c ORDER BY id')).rows;
 assert.throws(()=>postgresSourceConnectionFenceStatements('another_project',roles,true),/Exact owned source/);
 try{
  for(const sql of postgresSourceConnectionFenceStatements(plan.database,roles,true))await admin.query(sql);
  assert.equal((await admin.query('SELECT datallowconn FROM pg_database WHERE datname=$1',[plan.database])).rows[0].datallowconn,false);
  const probe=connection('web');await assert.rejects(()=>probe.query('SELECT 1'),error=>(error as {code?:string}).code==='55000');
 }finally{for(const sql of postgresSourceConnectionFenceStatements(plan.database,roles,false))await admin.query(sql);}
 const restored=connection('migrator');assert.deepEqual((await restored.query('SELECT row_to_json(c)::text evidence FROM repaid.customers c ORDER BY id')).rows,original);await authenticatePostgres(connection('web'),'repaid','owned@installation.invalid','Actual first owner installation password');
});
