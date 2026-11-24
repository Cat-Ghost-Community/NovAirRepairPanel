import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresDatabaseHealth,postgresReadiness} from '../../src/lib/db/pg-database-health';

const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native health database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>'"'+schema+'"."'+name+'"';
const token=randomBytes(24).toString('hex'),staff=randomBytes(24).toString('hex'),production={NODE_ENV:'production',REPAID_ENCRYPTION_KEY:'a'.repeat(64),APP_ORIGIN:'https://panel.fixture.invalid'};
const status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
before(async()=>{
 await applyPostgresMigrations(db,schema);
 await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Health branch','HEALTH')`);
 await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES(1,'Owner','owner@health.invalid','unused','owner',1),(2,'Manager','manager@health.invalid','unused','manager',1)`);
 for(const [value,id]of [[token,1],[staff,2]] as const)await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(value),id,new Date(Date.now()+3600000).toISOString()]);
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});

it('requires a writable primary, active owner/branch and valid production origin/encryption configuration without exposing secrets',async()=>{
 assert.equal((await postgresReadiness(db,schema,production)).ready,true);
 for(const bad of [{REPAID_ENCRYPTION_KEY:''},{APP_ORIGIN:'https://panel.fixture.invalid/path'},{APP_ORIGIN:'http://public.fixture.invalid',REPAID_COOKIE_SECURE:'0'},{APP_ORIGIN:'invalid'}])assert.equal((await postgresReadiness(db,schema,{...production,...bad})).ready,false);
 assert.equal((await postgresReadiness(db,schema,{...production,APP_ORIGIN:'http://127.0.0.1:3100',REPAID_COOKIE_SECURE:'0'})).ready,true);
 await db.query(`UPDATE ${q('users')} SET is_active=0 WHERE id=1`);
 try{assert.equal((await postgresReadiness(db,schema,production)).ready,false);}finally{await db.query(`UPDATE ${q('users')} SET is_active=1 WHERE id=1`);}
 await db.query(`UPDATE ${q('branches')} SET is_active=0 WHERE id=1`);
 try{assert.equal((await postgresReadiness(db,schema,production)).ready,false);}finally{await db.query(`UPDATE ${q('branches')} SET is_active=1 WHERE id=1`);}
 const unavailable=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true});await unavailable.close();await assert.rejects(()=>postgresReadiness(unavailable,schema,production),/pool is closing/);
});
it('reports bounded PostgreSQL maintenance statistics and actual idle transactions without row counts or activity SQL',async()=>{
 let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;}),finish=new Promise<void>(resolve=>{release=resolve;});
 const held=peer.transaction(async()=>{await peer.query('SELECT pg_backend_pid()');entered();await finish;});
 try{
  await ready;const health=await postgresDatabaseHealth(db,schema,token,1);
  assert.equal(health.engine,'postgres');assert.equal(health.application_wide_ready,false);assert.equal(health.integration_only,true);assert(BigInt(health.database_bytes)>BigInt(0));assert(health.pool.total<=health.pool.max);assert(health.tables.length<=20);assert(health.activity.idle_in_transaction>=1);assert.equal(health.settings.autovacuum,true);assert.equal(health.integrity,'not_run_by_this_lightweight_probe');assert.equal(health.backup_and_target_recovery,'require_separate_verified_evidence');
  const serialized=JSON.stringify(health);assert(!serialized.includes(token));assert(!serialized.includes('SELECT pg_backend_pid'));assert(!serialized.includes(url));assert(!serialized.includes('password_hash'));
 }finally{release();await held;}
});
it('requires both current settings permission and an administrator role, including on subsequent reads',async()=>{
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(2,'settings.edit','allow')`);
 await assert.rejects(()=>postgresDatabaseHealth(db,schema,staff,1),status(403));
 await assert.rejects(()=>postgresDatabaseHealth(db,schema,undefined,1),status(401));
 await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(1,'settings.edit','deny')`);
 try{await assert.rejects(()=>postgresDatabaseHealth(db,schema,token,1),status(403));}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=1 AND perm='settings.edit'`);}
});
it('detects disabled table vacuuming even outside the twenty-table statistics preview',async()=>{
 await db.query(`ALTER TABLE ${q('users')} SET (autovacuum_enabled=false)`);
 try{
  const health=await postgresDatabaseHealth(db,schema,token,1);
  assert.equal(health.settings.disabled_table_vacuum_count,1);assert(health.warnings.includes('TABLE_AUTOVACUUM_DISABLED'));
 }finally{await db.query(`ALTER TABLE ${q('users')} RESET (autovacuum_enabled)`);}
});
it('works with a database role that only has SELECT and reports restricted activity visibility truthfully',async()=>{
 const role='repaid_health_'+randomBytes(12).toString('hex'),password=randomBytes(24).toString('hex'),limitedUrl=new URL(url);limitedUrl.username=role;limitedUrl.password=password;
 let created=false,limited:ReturnType<typeof createPostgresDatabase>|undefined;
 try{
  await db.query('CREATE ROLE "'+role+'" LOGIN PASSWORD \''+password+'\'');created=true;
  await db.query('GRANT USAGE ON SCHEMA "'+schema+'" TO "'+role+'"');await db.query('GRANT SELECT ON ALL TABLES IN SCHEMA "'+schema+'" TO "'+role+'"');
  limited=createPostgresDatabase({connectionString:limitedUrl.toString(),allowLocalPlaintext:true});
  const health=await postgresDatabaseHealth(limited,schema,token,1);assert.equal(health.activity.full_visibility,false);assert(health.warnings.includes('ACTIVITY_DETAILS_RESTRICTED'));assert(health.tables.length>0);
  assert.equal((await postgresReadiness(limited,schema,production)).ready,false);
  await assert.rejects(()=>limited!.query(`INSERT INTO ${q('settings')}(key,value) VALUES('forbidden_health_write','1')`),error=>(error as {code?:string}).code==='42501');
 }finally{
  await limited?.close();if(created){await db.query('REVOKE ALL ON ALL TABLES IN SCHEMA "'+schema+'" FROM "'+role+'"');await db.query('REVOKE ALL ON SCHEMA "'+schema+'" FROM "'+role+'"');await db.query('DROP ROLE "'+role+'"');}
 }
});
