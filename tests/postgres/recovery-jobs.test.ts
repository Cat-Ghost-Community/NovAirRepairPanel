import {before,after,it} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {createPostgresDatabase} from '../../src/lib/db/postgres';
import {applyPostgresMigrations} from '../../src/lib/db/pg-migrations';
import {postgresSessionDigest} from '../../src/lib/db/pg-app-auth';
import {postgresRelation} from '../../src/lib/db/postgres-auth';
import {PostgresRecoveryJobs,runNextPostgresRecoveryJob,reviewInterruptedPostgresRecoveryJob} from '../../src/lib/db/pg-recovery-jobs';
import {verifyPostgresRecoveryJobGuards} from '../../src/lib/db/pg-recovery-jobs-guards';
import {rehearsePostgresOpeningBackup} from '../../src/lib/db/postgres-opening-backup';
import {quarantineRestore} from '../../src/lib/db/postgres-linux-recovery';

const url=process.env.REPAID_PG_TEST_URL??'',name=process.env.REPAID_PG_TEST_DATABASE??'';
if(!/^repaid_test_[a-f0-9]{24}$/.test(name)||new URL(url).pathname!=='/'+name)throw Error('Disposable recovery-job PostgreSQL database required');
const db=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),peer=createPostgresDatabase({connectionString:url,allowLocalPlaintext:true}),schema='repaid_integration_'+randomBytes(12).toString('hex'),q=(name:string)=>postgresRelation(schema,name),tokens=Array.from({length:4},()=>randomBytes(24).toString('hex')),repo=new PostgresRecoveryJobs(db,schema),other=new PostgresRecoveryJobs(peer,schema),status=(expected:number)=>(error:unknown)=>(error as {status?:number}).status===expected;
const executorFixture={archived:true,archive_bytes_verified:true,snapshot:'a'.repeat(64),tables:135,objects:0,database_restore_verified:false,physical_offhost_verified:false,production_activated:false,private_path:'must-not-be-exposed',private_key:'must-not-be-exposed'};
before(async()=>{
 await applyPostgresMigrations(db,schema);await db.query(`INSERT INTO ${q('branches')}(id,name,code) VALUES(1,'Recovery source','RJ1')`);
 for(const [id,role]of [[1,'owner'],[2,'manager'],[3,'admin']]){await db.query(`INSERT INTO ${q('users')}(id,name,email,password_hash,role,branch_id) VALUES($1,$2,$3,'unused',$4,1)`,[id,'Recovery '+id,'recovery-job'+id+'@fixture.invalid',role]);await db.query(`INSERT INTO ${q('sessions')}(token,user_id,expires_at) VALUES($1,$2,$3)`,[postgresSessionDigest(tokens[Number(id)]),id,new Date(Date.now()+3600000).toISOString()]);}
});
after(async()=>{try{await db.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await peer.close();await db.close();}});
it('records one real queued request across pools without claiming a backup and leases the external executor boundary exactly once',async()=>{
 const body={action:'create'},key='recovery-create-once',requests=await Promise.all([repo.request(tokens[1],body,key),other.request(tokens[1],body,key)]);assert.deepEqual(requests[0],requests[1]);assert.equal(requests[0].state,'queued');
 let history=await repo.list(tokens[1]);assert.equal(history.jobs[0].result,null);assert.equal(history.active_job?.state,'queued');assert(!JSON.stringify(history).includes('lease_hash'));
 let calls=0;const execute=async()=>{calls++;return executorFixture;};const results=await Promise.all([runNextPostgresRecoveryJob(db,schema,execute),runNextPostgresRecoveryJob(peer,schema,execute)]);assert.equal(calls,1);assert.equal(results.filter(result=>result.worked).length,1);
 history=await repo.list(tokens[1]);assert.equal(history.active_job,null);assert.equal(history.jobs[0].state,'completed');assert.equal(history.jobs[0].result?.database_restore_verified,false);assert(!JSON.stringify(history).includes('must-not-be-exposed'));assert(!JSON.stringify(history).includes('lease_hash'));
 assert.deepEqual(await other.request(tokens[1],body,key),requests[0]);assert.equal(calls,1);
});
it('keeps failed or incomplete external outcomes uncertain, prevents blind retries and preserves operator review without fabricated success',async()=>{
 const requested=await repo.request(tokens[1],{action:'scrub'},'recovery-uncertain-scrub');let calls=0;
 await assert.rejects(()=>runNextPostgresRecoveryJob(db,schema,async()=>{calls++;throw Error('Synthetic external boundary failure with private details');}),/operator review/);
 let history=await repo.list(tokens[1]);assert.equal(history.jobs[0].state,'needs_review');assert(!JSON.stringify(history).includes('private details'));
 assert.equal((await runNextPostgresRecoveryJob(peer,schema,async()=>{calls++;return executorFixture;})).worked,false);assert.equal(calls,1);
 await assert.rejects(()=>repo.request(tokens[1],{action:'create'},'recovery-no-blind-retry'),status(409));
 await reviewInterruptedPostgresRecoveryJob(db,schema,requested.job_id,'Actual local operator review reference; executor stopped');history=await repo.list(tokens[1]);assert.equal(history.jobs[0].state,'reviewed');assert.equal(history.jobs[0].result?.code,'RECOVERY_EXECUTION_UNCERTAIN');
 await repo.request(tokens[1],{action:'create'},'recovery-invalid-success');await assert.rejects(()=>runNextPostgresRecoveryJob(db,schema,async()=>({production_activated:false})),/operator review/);const uncertain=await repo.list(tokens[1]);await reviewInterruptedPostgresRecoveryJob(db,schema,uncertain.jobs[0].id,'Reviewed incomplete external evidence; no successful archive claimed');
});
it('rechecks current senior authority on replay and before external execution and never sends repository secrets to the web',async()=>{
 await assert.rejects(()=>repo.request(tokens[2],{action:'create'},'recovery-manager-denied'),status(403));await assert.rejects(()=>repo.list(tokens[2]),status(403));
 const queued=await repo.request(tokens[3],{action:'check'},'recovery-revoked-request');await db.query(`INSERT INTO ${q('user_permissions')}(user_id,perm,effect) VALUES(3,'settings.edit','deny')`);
 try{await assert.rejects(()=>repo.request(tokens[3],{action:'check'},'recovery-revoked-request'),status(403));let calls=0;const result=await runNextPostgresRecoveryJob(db,schema,async()=>{calls++;return {fresh:true,snapshot:'b'.repeat(64),production_activated:false};});assert.equal(result.state,'cancelled');assert.equal(calls,0);assert.equal(result.job_id,queued.job_id);}finally{await db.query(`DELETE FROM ${q('user_permissions')} WHERE user_id=3 AND perm='settings.edit'`);}
});
it('rejects direct completion without a lease, malformed requests, immutable history edits and guard tampering',async()=>{
 await assert.rejects(()=>repo.request(tokens[1],{action:'create',url:'https://untrusted.invalid'},'recovery-extra-input'),status(400));
 const request=await repo.request(tokens[1],{action:'create'},'recovery-raw-state');await assert.rejects(()=>db.query(`UPDATE ${q('pg_recovery_jobs')} SET state='completed' WHERE id=$1`,[request.job_id]));await assert.rejects(()=>db.query(`DELETE FROM ${q('pg_recovery_jobs')} WHERE id=$1`,[request.job_id]));
 await verifyPostgresRecoveryJobGuards(db,schema);await assert.rejects(()=>db.transaction(async()=>{await db.query(`ALTER TABLE ${q('pg_recovery_jobs')} DISABLE TRIGGER pg_recovery_job_guard`);await verifyPostgresRecoveryJobGuards(db,schema);}));await verifyPostgresRecoveryJobGuards(db,schema);
 await runNextPostgresRecoveryJob(db,schema,async()=>executorFixture);
});
it('runs the worker with queue-only write grants and no user or business-record update privileges',async()=>{
 const role='repaid_queue_test_'+randomBytes(12).toString('hex'),password=randomBytes(32).toString('hex');
 if(!/^repaid_queue_test_[a-f0-9]{24}$/.test(role))throw Error('Owned test role required');
 await db.query('CREATE ROLE "'+role+'" LOGIN PASSWORD \''+password+'\'');
 let worker:typeof db|undefined;
 try{
  await db.query('GRANT USAGE ON SCHEMA "'+schema+'" TO "'+role+'"');await db.query('GRANT SELECT ON ALL TABLES IN SCHEMA "'+schema+'" TO "'+role+'"');await db.query(`GRANT UPDATE ON ${q('pg_recovery_jobs')} TO "${role}"`);await db.query(`GRANT INSERT ON ${q('audit_logs')} TO "${role}"`);
  const sequence=String((await db.query(`SELECT pg_get_serial_sequence($1,'id') name`,[schema+'.audit_logs'])).rows[0].name);
  if(sequence!==schema+'.audit_logs_id_seq')throw Error('Unexpected owned audit sequence');await db.query(`GRANT USAGE ON SEQUENCE ${q('audit_logs_id_seq')} TO "${role}"`);
  const workerUrl=new URL(url);workerUrl.username=role;workerUrl.password=password;worker=createPostgresDatabase({connectionString:workerUrl.toString(),allowLocalPlaintext:true});
  await repo.request(tokens[1],{action:'check'},'recovery-least-privilege-check');const result=await runNextPostgresRecoveryJob(worker,schema,async()=>({fresh:true,snapshot:'d'.repeat(64),production_activated:false,database_restore_verified:false}));assert.equal(result.state,'completed');
  const connection=worker;await assert.rejects(()=>connection.query(`UPDATE ${q('users')} SET name='Forbidden write' WHERE id=1`));
 }finally{await worker?.close();await db.query('DROP OWNED BY "'+role+'"');await db.query('DROP ROLE "'+role+'"');}
});
it('quarantines restored pending worker requests during a real native dump/restore while preserving the original queue',async()=>{
 const requested=await repo.request(tokens[1],{action:'create'},'recovery-for-archive'),original=(await db.query(`SELECT * FROM ${q('pg_recovery_jobs')} ORDER BY id`)).rows;
 const archive=await rehearsePostgresOpeningBackup(db,schema,{openingId:1,sourceHash:createHash('sha256').update(JSON.stringify(original)).digest('hex'),verifySource:async restored=>{assert.deepEqual((await restored.query(`SELECT * FROM ${q('pg_recovery_jobs')} ORDER BY id`)).rows,original);},applyOnRestored:async restored=>{
  const name=String((await restored.query('SELECT current_database() name')).rows[0].name),result=await quarantineRestore(restored,schema,name,'c'.repeat(64));assert.equal(result.recovery_jobs_quarantined,1);assert.equal((await restored.query(`SELECT state FROM ${q('pg_recovery_jobs')} WHERE id=$1`,[requested.job_id])).rows[0].state,'reviewed');await verifyPostgresRecoveryJobGuards(restored,schema);return result;
 }});assert.equal(archive.rehearsal.restored,true);assert.deepEqual((await db.query(`SELECT * FROM ${q('pg_recovery_jobs')} ORDER BY id`)).rows,original);
});
