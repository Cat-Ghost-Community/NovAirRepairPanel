import {it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {bootstrapPostgresOwner} from '../../src/lib/db/pg-bootstrap';
import {authenticatePostgres,requirePostgresIdentity} from '../../src/lib/db/pg-app-auth';
import {PostgresCustomersRepository} from '../../src/lib/db/pg-customers';
import {rehearsePostgresOpeningBackup} from '../../src/lib/db/postgres-opening-backup';
import {quarantineRestore} from '../../src/lib/db/postgres-linux-recovery';
import {postgresPromotionOwnershipSql,verifyPostgresPromotionTarget,activatePostgresPromotionTarget} from '../../src/lib/db/pg-promotion';
import {assertPostgresRuntimeActivation,verifyPostgresRuntimeRole} from '../../src/lib/db/pg-runtime-activation';
import {readPostgresDeploymentState} from '../../src/lib/db/pg-deployment-state';

const require=createRequire(path.resolve('package.json')),installation=require('./deploy/wizard/postgres-state.cjs');
it('promotes a real restored copy with transferred non-superuser ownership and web grants while preserving the original database, credentials and audit evidence',async()=>{
 const url=process.env.REPAID_PG_TEST_URL??'',database=process.env.REPAID_PG_TEST_DATABASE??'';if(!/^repaid_test_[a-f0-9]{24}$/.test(database)||new URL(url).pathname!=='/'+database)throw Error('Disposable native promotion runner required');
 const source=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true,statementTimeoutMs:300000}),adminUrl=new URL(url);adminUrl.pathname='/postgres';const admin=createPostgresDatabase({connectionString:adminUrl.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000}),plan=installation.create({port:15432,restore_port:15433,data:'/var/lib/repaid',backups:'/var/backups/repaid',origin:'https://promotion.invalid'}),key=randomBytes(32).toString('hex');let rolesCreated=false;
 try{
  await admin.transaction(async()=>{await admin.query("SELECT set_config('log_statement','none',true),set_config('log_min_error_statement','panic',true),set_config('log_parameter_max_length_on_error','0',true)");for(const sql of [...installation.roleStatements(plan),...installation.roleStatements(plan,true)])await admin.query(sql);});rolesCreated=true;
  await bootstrapPostgresOwner(source,'repaid',{email:'owner@promotion.invalid',password:'Original independently retained owner password',name:'Original owner'});const originalToken=await authenticatePostgres(source,'repaid','owner@promotion.invalid','Original independently retained owner password');await new PostgresCustomersRepository(source,'repaid').create(originalToken,1,{last_name:'Original preserved customer'},'original-promotion-contact');
  const original=(await source.query('SELECT row_to_json(c)::text value FROM repaid.customers c ORDER BY id')).rows,originalAudit=(await source.query('SELECT row_to_json(a)::text value FROM repaid.audit_logs a ORDER BY id')).rows;
  const archive=await rehearsePostgresOpeningBackup(source,'repaid',{openingId:1,sourceHash:'a'.repeat(64),verifySource:async restored=>{await assert.rejects(()=>assertPostgresRuntimeActivation(restored,'repaid'),/explicitly activated/);assert.deepEqual((await restored.query('SELECT row_to_json(c)::text value FROM repaid.customers c ORDER BY id')).rows,original);},applyOnRestored:async(restored,{backupHash})=>{
   const name=String((await restored.query('SELECT current_database() name')).rows[0].name);await quarantineRestore(restored,'repaid',name,backupHash);await assert.rejects(()=>assertPostgresRuntimeActivation(restored,'repaid'),/explicitly activated/);
   const selected={database:name,schema:'repaid',dump_sha256:backupHash,encryption_key_sha256:createHash('sha256').update(key).digest('hex')};await assert.rejects(()=>verifyPostgresPromotionTarget(restored,selected,key),/non-superuser/);
   const endpoint=new URL(url),psql=process.env.REPAID_PG_PSQL_BIN??path.join(path.dirname(process.env.REPAID_PG_DUMP_BIN??''),process.platform==='win32'?'psql.exe':'psql'),result=spawnSync(psql,['-X','-w','-q','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate'],{input:postgresPromotionOwnershipSql(selected,plan.roles.migrator.name).join('\n'),env:{...process.env,PGHOST:endpoint.hostname,PGPORT:endpoint.port||'5432',PGDATABASE:name,PGUSER:decodeURIComponent(endpoint.username),PGPASSWORD:decodeURIComponent(endpoint.password),PGSSLMODE:'disable'},encoding:'utf8',windowsHide:true,timeout:120000});assert.equal(result.status,0,'Actual native ownership SQL rejected: '+result.stderr);
   const targetUrl=new URL(url);targetUrl.pathname='/'+name;targetUrl.username=plan.roles.migrator.name;targetUrl.password=plan.roles.migrator.password;const migration=createPostgresDatabase({connectionString:targetUrl.toString(),allowLocalPlaintext:true,statementTimeoutMs:300000});
   try{
    assert.equal((await verifyPostgresPromotionTarget(migration,selected,key)).verified,true);await assert.rejects(()=>verifyPostgresPromotionTarget(migration,{...selected,dump_sha256:'d'.repeat(64)},key),/provenance/);
    for(const sql of installation.grants(plan,name))await migration.query(sql);
    await activatePostgresPromotionTarget(migration,selected,key,'Actual test-owned verified restore promotion');await activatePostgresPromotionTarget(migration,selected,key,'Idempotent pre-publication promotion retry');assert.equal((await readPostgresDeploymentState(migration,'repaid'))?.mode,'active');
    targetUrl.username=plan.roles.web.name;targetUrl.password=plan.roles.web.password;const web=createPostgresDatabase({connectionString:targetUrl.toString(),allowLocalPlaintext:true});
    try{await assertPostgresRuntimeActivation(web,'repaid');await verifyPostgresRuntimeRole(web,'repaid');await assert.rejects(()=>requirePostgresIdentity(web,'repaid',originalToken,'customers.view',1),error=>(error as {status?:number}).status===401);const token=await authenticatePostgres(web,'repaid','owner@promotion.invalid','Original independently retained owner password');assert.equal((await new PostgresCustomersRepository(web,'repaid').list(token,1)).total,1);await assert.rejects(()=>web.query("INSERT INTO repaid.pg_deployment_states(mode,reason) VALUES('active','Forbidden web activation')"),error=>(error as {code?:string}).code==='42501');}finally{await web.close();}
    await assert.rejects(()=>quarantineRestore(migration,'repaid',name,backupHash),/Active deployment/);return {non_superuser_owner:true,web_login:true,original_sessions_invalidated:true};
   }finally{await migration.close();}
  }});
  assert.equal(archive.rehearsal.restored,true);assert.deepEqual((await source.query('SELECT row_to_json(c)::text value FROM repaid.customers c ORDER BY id')).rows,original);assert.deepEqual((await source.query('SELECT row_to_json(a)::text value FROM repaid.audit_logs a ORDER BY id')).rows,originalAudit);assert.equal((await requirePostgresIdentity(source,'repaid',originalToken,'customers.view',1)).session.user.role,'owner');
 }finally{
  await source.close();try{if(rolesCreated)for(const role of ['migrator','web','backup','queue','restore']){const name=plan.roles[role].name;assert(/^repaid_(migrator|web|backup|queue|restore)_[a-f0-9]{24}$/.test(name));const marker=(await admin.query("SELECT shobj_description(oid,'pg_authid') marker FROM pg_roles WHERE rolname=$1",[name])).rows[0];assert.equal(marker?.marker,installation.marker(plan)+':'+role);await admin.query('DROP ROLE "'+name+'"');}}finally{await admin.close();}
 }
});
